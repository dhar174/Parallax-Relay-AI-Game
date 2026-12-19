"""Offline rehearsal of the bounded relay profile and its room mechanics."""

from contextlib import redirect_stderr
from hashlib import sha256
from io import StringIO
import json
import sys
from time import monotonic
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import httpx

from parallax_relay.protocol import ROLES
from parallax_relay.realtime import two_route
from parallax_relay.realtime import session as driver
from parallax_relay.realtime import __main__ as cli
from parallax_relay.realtime.discussion import POLICIES
from parallax_relay.realtime.pacing import Policy, Settlement
from parallax_relay.realtime.recovery import save_receipt
from parallax_relay.realtime.settings import RELAY_PROFILE, Settings, load_profile
from scripts.compare_relay_walk import compare, prepare
from scripts.report_latency_comparison import read_arm


class RelayWalkTests(unittest.TestCase):
    def test_preflight_and_scope(self):
        with TemporaryDirectory() as d, patch.dict('os.environ', clear=True):
            out = Path(d) / 'fresh'
            pair = prepare(out)
            matrix = prepare(out, full=True)
            self.assertEqual((len(pair['runs']), pair['max_attempts']), (4, 336))
            self.assertEqual((len(matrix['runs']), matrix['max_attempts']), (6, 504))
            self.assertTrue(all(run['preflight']['calls_started'] == 0 for run in matrix['runs']))
            self.assertFalse(out.exists())
            profile = load_profile(RELAY_PROFILE)
            for kwargs in ({}, {'discussion': 'every', 'comparison_arm': 'adaptive-full'},
                           {'discussion': 'unanimous', 'compact': True}):
                with self.assertRaises(ValueError):
                    driver.Session(out, 'live', profile.settings, profile=profile, viable_route='right', **kwargs)
            self.assertFalse(out.exists())

    def test_supervised_relay_worker_validates_policy_before_running(self):
        route_options = ['left', 'unanimous']
        argv = ['worker', RELAY_PROFILE, str(monotonic() + 60), 'fresh', 'test-run-id']
        with patch.object(sys, 'argv', argv + route_options), patch.object(cli, '_run', return_value=0) as run:
            self.assertEqual(cli._live_child(), 0)
            self.assertEqual(run.call_args.kwargs['discussion'], 'unanimous')
            self.assertEqual(run.call_args.kwargs['viable_route'], 'left')
        for wrong in (['left'], ['left', 'invalid'], ['right', 'fixed-full'], ['left', 'every', 'extra']):
            with (patch.object(sys, 'argv', argv + wrong), patch.object(cli, '_run') as run,
                  redirect_stderr(StringIO())):
                self.assertEqual(cli._live_child(), 2)
                run.assert_not_called()

    def test_circuit_feed_labels_use_physical_columns(self):
        for version in two_route.RELAY_ROOM_VERSIONS:
            with self.subTest(version=version):
                world = two_route.initial_world('right', room_version=version)
                flux_view = two_route.flux_view
                flux_view.render_circuits.cache_clear()
                with patch.object(flux_view, '_draw_status', wraps=flux_view._draw_status) as draw:
                    two_route.observe(world, 'FLUX', 1, settings=Settings())
                self.assertEqual([call.args[2] for call in draw.call_args_list],
                                 [route.motor // two_route.p.TILE for route in world.routes.values()])

    def test_private_heat_controls_real_relay(self):
        for route, hot in [('left', False), ('right', True)]:
            with self.subTest(route=route):
                world = two_route.initial_world(route, room_version=two_route.RELAY_ROOM_VERSION)
                world.bridge_powered = world.shard_collected = True
                world.powered_route = route
                self.assertFalse(world.exit_unlocked)
                waypoint = world.relay_x
                bank = world.routes[route].bank
                direction = world.routes[route].direction
                for robot in world.robots.values():
                    robot.x = waypoint - direction * two_route.p.TILE * 2
                    robot.y = bank.top
                    robot.grounded = True
                self.assertEqual(world.travel_target(), waypoint)
                before = {role: two_route.observe(world, role, 1, settings=Settings()) for role in ROLES}
                heat = world.relay_heat
                world.relay_heat = 2 if hot else 4
                for role, initial in before.items():
                    changed = two_route.observe(world, role, 1, settings=Settings())
                    self.assertEqual('your_relay_heat' in changed.hud, role == 'PYRA')
                    if role == 'PYRA':
                        self.assertNotEqual(changed.image_png, initial.image_png)
                    else:
                        self.assertEqual(changed, initial)
                world.relay_heat = heat
                for robot in world.robots.values():
                    robot.x = waypoint
                self.assertIsNone(world.travel_target())
                if hot:
                    self.assertEqual(world.operate_motor('FLUX', 'REROUTE', world.surfaces())['kind'], 'blocked')
                    self.assertEqual(world.operate_motor('PYRA', 'VENT', world.surfaces())['kind'], 'relay_vented')
                self.assertEqual(world.operate_motor('FLUX', 'REROUTE', world.surfaces())['kind'], 'relay_powered')
                self.assertTrue(world.exit_unlocked)
                self.assertEqual(world.travel_target(), world.routes[route].exit)

    def test_stationary_relay_service_settles_after_six_quiet_ticks(self):
        for route in ('left', 'right'):
            with self.subTest(route=route):
                world = two_route.initial_world(route, room_version=two_route.RELAY_ROOM_VERSION)
                world.bridge_powered = world.shard_collected = True
                world.powered_route = route
                for robot in world.robots.values():
                    robot.x = world.relay_x
                    robot.y = two_route.p.BANK_HEIGHT
                    robot.grounded = True
                wait = {'kind': 'WAIT', 'ticks': 1}
                programs = {'SPECTRA': [wait], 'FLUX': [{'kind': 'REROUTE'}],
                            'PYRA': [{'kind': 'VENT'}] if route == 'right' else [wait]}
                settlement = Settlement(Policy.SHORT, world, programs)
                for offset in range(7):
                    events = two_route.p.step(world, programs, offset)
                    self.assertEqual(settlement.ready(world, events), offset == 6)
                self.assertTrue(world.relay_opened)

    def test_live_relay_report_requires_successful_supervision(self):
        profile = load_profile(RELAY_PROFILE)
        with TemporaryDirectory() as temp:
            out = Path(temp) / 'every'
            session = driver.Session(out, 'relay-test', profile.settings, profile=profile,
                                     viable_route='right', discussion='every', paced=False)
            self.assertTrue(session.start())
            try:
                result = session.wait()
            finally:
                session.close()
            self.assertTrue(result['completed'])
            self.assertTrue(read_arm(out, 'every')[0]['completed'])
            configurations = [row['data'] for row in map(json.loads, (out / 'private.jsonl').read_bytes().splitlines())
                              if row['kind'] == 'configuration']
            self.assertEqual([row['context'] for row in configurations],
                             [cli.check_profile(profile, viable_route='right', discussion='every')['context']])

            # Use the synthetic recording to exercise only the live receipt gate.
            (out / 'result.json').write_text(json.dumps(dict(result, mode='live')), encoding='utf-8')
            summary, _ = read_arm(out, 'every')
            self.assertTrue(summary['replay_verified'] and summary['extracted'])
            self.assertFalse(summary['completed'] or summary['supervision_verified'])
            save_receipt(out, dict(version=1, run_id=result['run_id'], discussion='every',
                                   viable_route='right', supervisor_stop_reason='completed',
                                   exit_code=0, child_exit_code=0, wall_seconds=9.0))
            summary, _ = read_arm(out, 'every')
            self.assertTrue(summary['completed'] and summary['supervision_verified'])
            self.assertEqual(summary['supervised_seconds'], 9.0)

    def test_full_rehearsal_matrix_uses_mock_http_and_recovers_at_relay(self):
        profile = load_profile(RELAY_PROFILE)
        approach_windows = {}
        with (TemporaryDirectory() as temp,
              patch('httpx.AsyncHTTPTransport.handle_async_request', side_effect=AssertionError('network forbidden')) as network,
              patch.object(driver, 'make_live_agents', side_effect=AssertionError('live factory forbidden')) as live):
            root = Path(temp)
            for route in ('left', 'right'):
                baseline = None
                for policy in POLICIES:
                    with self.subTest(route=route, policy=policy):
                        out = root / route / policy
                        session = driver.Session(out, 'relay-test', profile.settings, profile=profile,
                                                 viable_route=route, discussion=policy, paced=False)
                        self.assertTrue(session.start())
                        try:
                            result = session.wait()
                        finally:
                            session.close()
                        self.assertTrue(result['completed'], result)
                        events = [json.loads(l) for l in (out/'events.jsonl').read_bytes().splitlines()]
                        observations = [
                            row['data'] for row in map(json.loads, (out/'private.jsonl').read_bytes().splitlines())
                            if row['kind'] == 'role_observation']
                        for row in observations:
                            png = out / 'feeds' / f"{row['sample_window']}-{row['role']}.png"
                            self.assertEqual(sha256(png.read_bytes()).hexdigest(), row['image_sha256'])
                            if row['role'] != 'PYRA':
                                self.assertNotIn('your_relay_heat', row['hud'])
                        if policy == 'unanimous':
                            decisions = {e['window']: e for e in events if e['kind'] == 'discussion'}
                            checkpoints = {e['window']: e['world'] for e in events if e['kind'] == 'checkpoint'}
                            cue_windows = {r['sample_window'] for r in observations if 'your_relay_heat' in r['hud']}
                            expected = 'requested' if route == 'right' else 'routine'
                            expected_votes = dict.fromkeys(ROLES, 'continue')
                            if route == 'right':
                                expected_votes['PYRA'] = 'regroup'
                            direction = two_route.ROUTES[route].direction
                            for vote in (e for e in events if e['kind'] == 'votes'):
                                window = vote['window']
                                if (window not in cue_windows or vote['votes'] != expected_votes
                                        or decisions.get(window + 1, {}).get('reason') != expected):
                                    continue
                                before, after = checkpoints[window - 1], checkpoints[window]
                                relay = after['two_route']['relay']
                                if relay['opened'] or any(
                                    direction * (relay['x'] - robot['x']) <= two_route.p.HALF_WIDTH
                                    or not robot['grounded'] or robot['pose'] != 'idle'
                                    or robot['y'] != two_route.p.BANK_HEIGHT
                                    for state in (before, after) for robot in state['robots'].values()
                                ):
                                    continue
                                self.assertEqual((before['energy'], before['coolant']),
                                                 (after['energy'], after['coolant']))
                                self.assertEqual(decisions[window + 1]['skipped'], route == 'left')
                                approach_windows.setdefault(route, set()).add(window + 1)
                        starts = [(e['sample_tick'], e['starts'], e['plans']) for e in events if e['kind']=='window_started']
                        if baseline is None:
                            baseline = starts
                        self.assertEqual(starts, baseline)
                        self.assertTrue(any(e['kind']=='dialogue' and e['role']=='PYRA' and
                                            'exit relay' in e['text'] for e in events))
            report = compare(root, full=True)
            network.assert_not_called()
            live.assert_not_called()

        self.assertTrue(approach_windows.get('left', set()) & approach_windows.get('right', set()),
                        'The same eligible approach window must skip on cool and regroup on hot')
        for route, arms in report['runs'].items():
            for policy, run in arms.items():
                self.assertTrue(run['completed'] and run['replay_verified'])
                self.assertFalse(run['relay_service_during_skip'])
                skips = sum(d['skipped'] for d in run['discussion_decisions'])
                self.assertEqual(run['calls_started'], 3 * (2 * run['window_count'] - skips))
                if policy == 'every':
                    self.assertEqual(skips, 0)
                relay_events = [e['kind'] for e in run['milestones'] if e['kind'].startswith('relay_')]
                self.assertEqual(relay_events, ['relay_vented', 'relay_powered'] if route == 'right' else ['relay_powered'])
