"""Adaptive two-route pacing uses real physics, synthetic programs and offline agents."""

import asyncio
from copy import deepcopy
from contextlib import redirect_stderr
import hashlib
from io import StringIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import httpx

from parallax_relay.illustration import SENSOR_FORMATS
from parallax_relay.protocol import ROLES
from parallax_relay.realtime.__main__ import main
from parallax_relay.realtime import physics, two_route
from parallax_relay.realtime.journal import replay
from parallax_relay.realtime.pacing import Policy, Settlement
from parallax_relay.realtime.players import _command
from parallax_relay.realtime.session import Session
from parallax_relay.realtime.settings import Settings
from parallax_relay.realtime.wire import validate_actions
from scripts.compare_two_route_windows import compare, verify_padding


def run(ticks, direction=1, jump=None):
    return _command('RUN', direction, ticks, jump)


def wait(ticks):
    return _command('WAIT', ticks=ticks)


def team(**actions):
    return {r: actions.get(r, [wait(1)]) for r in ROLES}


def play_window(world, plans, policy):
    settings = Settings.offline()
    for commands in plans.values():
        validate_actions(commands, settings)
    gate = Settlement(policy, world, plans)
    events = []
    for offset in range(settings.window_ticks):
        step = physics.step(world, plans, offset)
        events.extend((offset + 1, e['kind']) for e in step)
        if world.completed or gate.ready(world, step):
            break
    if not world.completed:
        verify_padding(world, plans, offset + 1, settings.window_ticks)
    return offset + 1, events


class SettlementTests(unittest.TestCase):
    def test_staggered_commands_preserve_intermediate_and_final_waits(self):
        plans = team(SPECTRA=[run(1), wait(18), run(2), wait(6)],
                     PYRA=[run(5)], FLUX=[wait(12), run(1)])
        for policy, expected in zip(Policy, (120, 27, 33, 39)):
            world = two_route.initial_world('right')
            x = world.robots['SPECTRA'].x
            self.assertEqual(play_window(world, plans, policy), (expected, []))
            self.assertEqual(world.robots['SPECTRA'].x, x + 3 * physics.DRIVE)

    def test_recorded_shape_late_landing_and_instant_victory(self):
        approach = team(SPECTRA=[run(27), wait(93)], PYRA=[run(8)], FLUX=[run(12)])
        cross = team(SPECTRA=[run(45, jump=10), run(12), _command('COLLECT')],
                     PYRA=[_command('VENT')], FLUX=[_command('REROUTE'), run(48, jump=35)])
        extract = team(SPECTRA=[run(16), wait(104)], PYRA=[run(90, jump=47)], FLUX=[run(32)])
        for policy, length in zip(Policy, (120, 68, 73, 79)):
            world = two_route.initial_world('right')
            self.assertEqual(play_window(world, approach, policy)[0], 120)
            ticks, events = play_window(world, cross, policy)
            self.assertEqual(ticks, length)
            self.assertEqual(events[:2], [(1, 'vented'), (1, 'rerouted')])
            self.assertIn((58, 'shard_collected'), events)
            self.assertIn((67, 'landing'), events)
            self.assertEqual(world.robots['FLUX'].pose, 'idle')
            self.assertEqual(play_window(world, extract, policy)[0], 84)
            self.assertTrue(world.completed)
            state = world.replay_state()
            state.pop('tick')
            if policy is Policy.FIXED:
                baseline = state
            self.assertEqual(state, baseline)

    def test_delayed_interactions_and_blocked_motor(self):
        for route in ('left', 'right'):
            world = two_route.initial_world(route)
            play_window(world, team(PYRA=[run(16)], FLUX=[run(12)]), Policy.IMMEDIATE)
            plans = team(PYRA=[wait(17), _command('VENT')], FLUX=[wait(17), _command('REROUTE')])
            ticks, events = play_window(world, plans, Policy.IMMEDIATE)
            self.assertEqual(ticks, 18)
            outcome = 'rerouted' if route == 'right' else 'blocked'
            self.assertEqual(events, [(18, 'vented'), (18, outcome)])
            self.assertEqual(world.powered_route, 'right' if route == 'right' else None)

    def test_no_progress_keeps_full_windows(self):
        for policy in Policy:
            world = two_route.initial_world('left')
            for plans in (team(), team(), team(PYRA=[wait(120)]), team(SPECTRA=[_command('COLLECT')]),
                          team(FLUX=[run(3), run(3, -1)]), team(PYRA=[_command('JUMP')])):
                self.assertEqual(play_window(world, plans, policy)[0], 120)
            self.assertEqual(world.tick, 720)

    def test_jump_continues_at_apex_and_across_cap(self):
        world = two_route.initial_world('right')
        plans = team(SPECTRA=[run(2)], FLUX=[wait(110), run(3, jump=0)])
        self.assertEqual(play_window(world, plans, Policy.IMMEDIATE)[0], 120)
        self.assertFalse(world.robots['FLUX'].grounded)
        ticks, events = play_window(world, team(), Policy.IMMEDIATE)
        self.assertEqual(events, [(29, 'landing')])
        self.assertEqual(ticks, 30)

    def test_fall_respawns_and_cancels_until_next_shared_start(self):
        world = two_route.initial_world('right')
        plans = team(FLUX=[run(30), wait(26), run(1, -1)])
        ticks, events = play_window(world, plans, Policy.IMMEDIATE)
        self.assertEqual(events, [(55, 'fell'), (55, 'respawn')])
        self.assertEqual(ticks, 57)
        robot = world.robots['FLUX']
        self.assertTrue(robot.program_cancelled)
        x = robot.checkpoint_x
        self.assertEqual(robot.x, x)
        play_window(world, team(FLUX=[run(1, -1)]), Policy.IMMEDIATE)
        self.assertFalse(robot.program_cancelled)
        self.assertEqual(robot.x, x - physics.DRIVE)

    def test_full_budget_and_insufficient_settling_time(self):
        for policy in Policy:
            world = two_route.initial_world('right')
            # Reverse before the lip each time so a fall cannot cancel the remaining drive.
            plans = team(SPECTRA=[run(15), run(30, -1), run(45), run(30, -1)])
            self.assertEqual(play_window(world, plans, policy), (120, []))
            self.assertFalse(world.robots['SPECTRA'].program_cancelled)
        for policy in (Policy.SHORT, Policy.LONG):
            world = two_route.initial_world('left')
            self.assertEqual(play_window(world, team(PYRA=[wait(116), run(2)]), policy)[0], 120)

    def test_all_run_lengths_match_fixed_events_and_recovery_state(self):
        for route in two_route.ROUTES:
            for direction in (-1, 1):
                for length in range(1, 91):
                    plans = team(SPECTRA=[run(length, direction)], PYRA=[run(length, direction)],
                                 FLUX=[run(length, direction, jump=0)])
                    for policy in Policy:
                        with self.subTest(route=route, direction=direction, length=length, policy=policy):
                            world = two_route.initial_world(route)
                            _, events = play_window(world, plans, policy)
                            state = world.replay_state()
                            state.pop('tick')
                            if policy is Policy.FIXED:
                                baseline = state, events
                            else:
                                self.assertEqual((state, events), baseline)

    def test_independent_verifier_detects_future_events_or_motion(self):
        for command in (_command('COLLECT'), run(2)):
            world = two_route.initial_world('left')
            plans = team(SPECTRA=[wait(20), command])
            physics.step(world, plans, 0)
            before = deepcopy(world)
            with self.assertRaisesRegex(ValueError, 'Unsafe early finish'):
                verify_padding(world, plans, 1, 120)
            self.assertEqual(world, before)


class AdaptiveSessionTests(unittest.TestCase):
    def run_match(self, folder, mode, **kwargs):
        session = Session(folder, mode, Settings.offline(), paced=False, adaptive=True, **kwargs)
        try:
            self.assertEqual(session.status()['window_policy'], 'settle-6')
            self.assertTrue(session.start())
            result = session.wait()
        finally:
            session.close()
        verified = replay(folder)
        self.assertEqual(verified['ticks'], result['tick'])
        self.assertEqual(verified['identity_status'], 'bound')
        self.assertEqual(verified['reason'], result['stop_reason'])
        events = list(map(json.loads, (folder / 'events.jsonl').read_bytes().splitlines()))
        rows = list(map(json.loads, (folder / 'private.jsonl').read_bytes().splitlines()))
        self.assertEqual(events[0]['window_policy'], 'settle-6')
        self.assertEqual(rows[0]['data']['window_policy'], 'settle-6')
        starts = [e for e in events if e['kind'] == 'window_started']
        ends = [e for e in events if e['kind'] == 'checkpoint']
        self.assertEqual(len(starts), len(ends))
        previous = 0
        for i, (start, end) in enumerate(zip(starts, ends), 1):
            self.assertEqual(start['sample_tick'], previous)
            self.assertEqual(start['starts'], dict.fromkeys(ROLES, previous + 1))
            self.assertEqual(end['action_ticks'], end['tick'] - previous)
            images = [r['data'] for r in rows if r['kind'] == 'role_observation'
                      and r['data']['sample_window'] == i]
            self.assertCountEqual([img['role'] for img in images], ROLES)
            for img in images:
                role = img['role']
                self.assertEqual(img['hud']['sample_tick'], previous)
                self.assertEqual(img['hud']['sensor_format'], SENSOR_FORMATS[role])
                self.assertEqual(img['image_sha256'], hashlib.sha256(session.feed(role, i)).hexdigest())
            previous = end['tick']
        self.assertEqual(previous, result['tick'])
        return [(e['action_ticks'], e['finish']) for e in ends]

    def test_both_circuits_share_settled_boundaries_and_illustrated_inputs(self):
        with TemporaryDirectory() as temp:
            for route in ('left', 'right'):
                trial = two_route.Trial(viable_route=route, first_callout_delay=0)
                ends = self.run_match(Path(temp) / route, 'two-route', trial=trial)
                self.assertEqual(ends, [(22, 'settled'), (7, 'settled'), (54, 'settled'), (46, 'victory')])

    def test_raised_span_adapts_and_extracts(self):
        with TemporaryDirectory() as temp:
            ends = self.run_match(Path(temp) / 'span', 'reactive')
            self.assertEqual(ends[-1][1], 'victory')
            self.assertTrue(any(ticks < 120 and reason == 'settled' for ticks, reason in ends))

    def test_rejects_non_physics_live_and_continuing_clock_before_output(self):
        with TemporaryDirectory() as temp:
            out = Path(temp) / 'blocked'
            for args in (['--offline', 'baseline'], ['--offline', 'reactive', '--clock', 'continue'],
                         ['--live', '--profile', 'dev-bridge-live-v1']):
                with redirect_stderr(StringIO()) as err, self.assertRaises(SystemExit) as failure:
                    main([*args, '--adaptive', '--out', str(out)])
                self.assertEqual(failure.exception.code, 2)
                self.assertIn('--adaptive requires', err.getvalue())
            with self.assertRaisesRegex(ValueError, 'Adaptive windows'):
                Session(out, 'live', Settings.offline(), adaptive=True)
            self.assertFalse(out.exists())


class AdaptiveReplayTests(unittest.TestCase):
    def test_left_fixture_all_policies_replay_without_network(self):
        with (TemporaryDirectory() as tmp,
              patch.object(httpx.AsyncHTTPTransport, 'handle_async_request') as network):
            source = Path(tmp) / 'source'
            out = Path(tmp) / 'comparison'
            session = Session(source, 'two-route', Settings.offline(), paced=False,
                              trial=two_route.Trial(viable_route='left', first_callout_delay=0.0))
            try:
                self.assertTrue(session.start())
                self.assertTrue(session.wait()['completed'])
            finally:
                session.close()
            with patch('builtins.print'):
                asyncio.run(compare(source, out, adaptive=True, paced=False))
            network.assert_not_called()
            summary = json.loads((out / 'summary.json').read_text(encoding='utf-8'))
            self.assertFalse(summary['paced'])
            self.assertEqual(len(summary['source_phases']), 8)
            cases = summary['cases']
            self.assertEqual([c['policy'] for c in cases], [p.value for p in Policy])
            fixed, immediate, short, long = cases
            self.assertLess(immediate['ticks'], short['ticks'])
            self.assertLess(short['ticks'], long['ticks'])
            self.assertLess(long['ticks'], fixed['ticks'])
            for case in cases:
                self.assertEqual((case['attempts'], case['decisions']), (24, 4))
                self.assertEqual(case['verified_skipped_ticks'] + case['ticks'], fixed['ticks'])
                self.assertEqual(case['interactions'], {'vented': 1, 'rerouted': 1, 'shard_collected': 1})
                folder = out / case['policy']
                self.assertEqual(replay(folder)['state']['two_route']['powered_route'], 'left')
                attempts = [r['data'] for r in map(json.loads, (folder / 'private.jsonl').read_bytes().splitlines())
                            if r['kind'] == 'attempt']
                for w, window in enumerate(case['windows'], 1):
                    samples = [a['sample_tick'] for a in attempts if a['window'] == w]
                    self.assertEqual(samples, [window['start_tick'] - 1] * 6)
            with self.assertRaises(FileExistsError):
                asyncio.run(compare(source, out, adaptive=True, paced=False))
