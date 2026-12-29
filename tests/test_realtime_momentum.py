"""Momentum gameplay contract, independent of the presentation clock."""
import asyncio
import importlib.util
import json
import time
from pathlib import Path
import tempfile
import unittest

from unittest.mock import patch

from PIL import Image
from pydantic import Field

from parallax_relay.protocol import ROLES
from parallax_relay.realtime import physics as p, settings as settings_module, two_route, wire
from parallax_relay.realtime.__main__ import _offline_settings
from parallax_relay.realtime.discussion import routine_actions
from parallax_relay.realtime.journal import Journal, replay
from parallax_relay.realtime.observations import observe
from parallax_relay.realtime.session import Session
from parallax_relay.realtime.settings import Settings
from parallax_relay.realtime.two_route import Trial


def cmd(kind, ticks=None, direction=None, jump_at=None):
    return dict(kind=kind, ticks=ticks, direction=direction, jump_at=jump_at)


def game():
    world = p.initial_world()
    world.momentum = True
    return world


def drive(world, program, ticks):
    plans = {role: program if role == 'SPECTRA' else [] for role in ROLES}
    return [e for i in range(ticks) for e in p.step(world, plans, i)]


class MomentumTests(unittest.TestCase):
    def test_stopping_traces_and_host_fallback(self):
        for sign in (-1, 1):
            for command, ticks, distance in [('WAIT', 16, 120), ('BRAKE', 4, 24),
                                             ('AUTO_BRAKE', 4, 24), ('EMERGENCY_STOP', 1, 0)]:
                with self.subTest(command=command, sign=sign):
                    w = game()
                    b = w.robots['SPECTRA']
                    start, b.vx = b.x, 16 * sign
                    self.assertEqual(p.movement_hud(b)['brake_distance'], 24)
                    drive(w, [cmd(command, ticks if command in ('BRAKE', 'WAIT') else None)], ticks)
                    self.assertEqual((b.x, b.vx, w.energy), (start + distance * sign, 0, 6))

    def test_gaits_reversal_and_coasting_wall(self):
        w = game()
        b = w.robots['SPECTRA']
        drive(w, [cmd('WALK', 10, 1)], 10)
        self.assertEqual(b.vx, 8)
        drive(w, [cmd('RUN', 4, 1)], 4)
        self.assertEqual(b.vx, 16)
        drive(w, [cmd('BRAKE', 2)], 2)
        self.assertEqual(b.vx, 8)
        drive(w, [cmd('RUN', 4, -1)], 4)
        self.assertEqual(b.vx, 0)
        b.x, b.vx = p.LEFT_EDGE + p.HALF_WIDTH + 2, -8
        self.assertEqual(drive(w, [], 1)[0]['kind'], 'side_contact')
        self.assertEqual((b.x, b.vx), (p.LEFT_EDGE + p.HALF_WIDTH, 0))

    def test_air_control_and_measured_impact(self):
        w = game()
        b = w.robots['SPECTRA']
        b.vx = 10
        drive(w, [cmd('JUMP')], 1)
        self.assertEqual(b.vx, 10)
        self.assertIsNone(p.movement_hud(b)['brake_distance'])
        self.assertEqual(drive(w, [cmd('EMERGENCY_STOP')], 1)[0]['kind'], 'blocked')
        self.assertEqual(b.vx, 10)
        drive(w, [cmd('WALK', 1, -1)], 1)
        self.assertEqual(b.vx, 9)
        events = drive(w, [cmd('AUTO_BRAKE')], 36)
        self.assertEqual([(e['impact'], e['vy']) for e in events if e['kind'] == 'landing'], [(19, 0)])
        self.assertEqual(b.vx, 9)
        drive(w, [cmd('AUTO_BRAKE')], 3)
        self.assertEqual(b.vx, 0)

    def test_airborne_brake_is_rejected_for_its_whole_command(self):
        for sign in (-1, 1):
            for kind, speeds in [('WAIT', (16, 15, 14, 10)), ('BRAKE', (16, 15, 14, 10)),
                                 ('AUTO_BRAKE', (16, 12, 8, 4))]:
                with self.subTest(direction=sign, command=kind):
                    world = game()
                    robot = world.robots['SPECTRA']
                    robot.y, robot.vy, robot.vx, robot.grounded = 1, -1, 16 * sign, False
                    program = [cmd(kind, 3 if kind != 'AUTO_BRAKE' else None), cmd('BRAKE', 1)]
                    plans = {role: program if role == 'SPECTRA' else [] for role in ROLES}
                    events = []
                    trace = []
                    for offset in range(4):
                        events.extend(p.step(world, plans, offset))
                        trace.append(robot.vx * sign)
                    self.assertEqual(trace, list(speeds))
                    self.assertEqual([e['kind'] for e in events],
                                     ['blocked', 'landing'] if kind == 'BRAKE' else ['landing'])

    def test_recording_replays_the_saved_brake_rule(self):
        program = [cmd('RUN', 1, 1, 0), cmd('WAIT', 37), cmd('BRAKE', 3)]
        with tempfile.TemporaryDirectory() as temp:
            for revision in (1, p.MOMENTUM_SIM_REVISION):
                out = Path(temp) / str(revision)
                world = game()
                world.movement_revision = revision
                journal = Journal(out)
                journal.record_initial(world)
                plans = {role: program if role == 'SPECTRA' else [] for role in ROLES}
                for offset in range(41):
                    p.step(world, plans, offset)
                    journal.record_tick(world, plans, offset)
                    if world.tick == 40:
                        self.assertEqual(world.robots['SPECTRA'].vx, 0 if revision == 1 else 1)
                journal.finish('test')
                self.assertEqual(replay(out)['state'], world.snapshot())
                sim = out / 'simulation.jsonl'
                rows = [json.loads(row) for row in sim.read_text('utf8').splitlines()]
                self.assertEqual(rows[0].get('movement_revision'), None if revision == 1 else revision)
                if revision == p.MOMENTUM_SIM_REVISION:
                    rows[0]['movement_revision'] += 1
                    sim.write_text('\n'.join(map(json.dumps, rows)) + '\n', encoding='utf8')
                    self.assertEqual(json.loads(sim.read_text('utf8').splitlines()[0]), rows[0])
                    with self.assertRaisesRegex(ValueError, 'unsupported recorded movement'):
                        replay(out)

    def test_classic_settings_dump_without_conditional_field_support(self):
        # Pydantic before 2.12 accepts unknown Field kwargs as schema extras.
        # Emulate the missing serialization option on the locked environment.
        spec = importlib.util.spec_from_file_location(
            'parallax_relay.realtime._test_legacy_settings', settings_module.__file__)
        module = importlib.util.module_from_spec(spec)

        def legacy_field(*args, **kwargs):
            kwargs.pop('exclude_if', None)
            return Field(*args, **kwargs)

        with patch('pydantic.Field', legacy_field):
            spec.loader.exec_module(module)
        classic = module.Settings.offline()
        self.assertEqual(classic.model_dump(), Settings.offline().model_dump())
        self.assertNotIn('momentum', json.loads(classic.model_dump_json()))
        new = module.Settings(momentum=True, max_commands=8, action_points=12)
        self.assertIs(new.model_dump()['momentum'], True)
        self.assertEqual(module.Settings.model_validate_json(new.model_dump_json()), new)

    def test_speed_gate_same_tick_crossing_and_pickup(self):
        for v in (-9, -8, 0, 8, 9):
            w = game()
            w.robots['PYRA'].x = p.MOTOR_X
            w.robots['PYRA'].vx = w.robots['FLUX'].vx = v
            b = w.robots['SPECTRA']
            b.x, b.vx = p.GAP_LEFT + p.HALF_WIDTH - 1, 16
            events = p.step(w, dict(SPECTRA=[], PYRA=[cmd('VENT')], FLUX=[cmd('REROUTE')]), 0)
            ok = abs(v) <= p.WALK
            self.assertEqual((w.bridge_powered, b.grounded), (ok, ok))
            self.assertEqual((w.coolant, w.energy), (1, 4) if ok else (2, 6))
            self.assertEqual([e['kind'] for e in events[:2]],
                             ['vented', 'rerouted'] if ok else ['blocked', 'blocked'])
        b.x, b.y, b.grounded, b.vx = p.SHARD_X - p.COLLECT_RADIUS - 10, p.BANK_HEIGHT, True, 16
        drive(w, [cmd('COLLECT')], 1)
        self.assertTrue(w.shard_collected)

    def test_exact_budget_and_next_request(self):
        settings = _offline_settings('manual')
        program = [cmd('RUN', 60, 1, 10), cmd('WALK', 30, 1), cmd('VENT'), cmd('COLLECT'),
                   cmd('WALK', 15, -1), cmd('WAIT', 5), cmd('BRAKE', 5), cmd('WAIT', 3)]
        self.assertEqual(wire.validate_actions(program, settings), 12)
        for reason, bad in [
                ('command_count', program[:5] + [cmd('WAIT', 2), cmd('WAIT', 3)] + program[6:]),
                ('action_points', program[:5] + [cmd('RUN', 5, -1)] + program[6:]),
                ('window_ticks', program[:-1] + [cmd('WAIT', 4)]),
                ('jump_offset', [cmd('WALK', 1, 1, 1)]),
                ('unused_parameters', [cmd('EMERGENCY_STOP', 1)]),
                ('unsupported_command', [cmd('AUTO_BRAKE')])]:
            with self.assertRaises(wire.ActionPlanError) as error:
                wire.validate_actions(bad, settings)
            self.assertEqual(error.exception.diagnostic.reason, reason)
        with self.assertRaises(wire.ActionPlanError):
            wire.validate_actions([cmd('WALK', 1, 1)], Settings())
        w = game()
        history = [dict(window=1, observation=observe(w, 'PYRA', 1, settings).hud,
                        your_actions=program, public_messages=[])]
        for compact in (False, True):
            req = wire.make_request(observe(w, 'PYRA', 2, settings), 'commit', [], history, '',
                                    2, 'slot', settings, compact=compact)
            self.assertEqual(json.loads(req.history_json)[0]['your_actions'], program)
            self.assertIn('EMERGENCY_STOP', req.wire_contract()[0])
            self.assertIn('WALK', json.dumps(req.wire_contract()[1]))

    def test_routine_padding_cannot_overshoot(self):
        run = cmd('RUN', 8, 1)
        self.assertFalse(routine_actions([run], 0, 96, momentum=True))
        self.assertTrue(routine_actions([run, cmd('BRAKE', 4)], 0, 96, momentum=True))

    def test_room_solutions_and_verification(self):
        for name in ('reactive', 'test', 'left', 'right', 'relay-left', 'relay-right', 'travel-right'):
            with self.subTest(name=name), tempfile.TemporaryDirectory() as tmp:
                trial = None if name in ('reactive', 'test') else Trial(
                    viable_route=name.split('-')[-1], relay_walk=name.startswith('relay'),
                    travel_vote='continue' if name.startswith('travel') else None)
                mode = 'two-route' if trial else name
                discussion = 'unanimous' if '-' in name else None
                settings = _offline_settings(mode, trial=trial, discussion=discussion)
                out = Path(tmp) / 'match'
                session = Session(out, mode, settings, trial=trial, paced=False,
                                  discussion=discussion, adaptive=bool(discussion))
                try:
                    self.assertEqual(session.status()['max_commands'], 8)
                    self.assertTrue(session.start())
                    result = session.wait()
                finally:
                    session.close()
                self.assertTrue(result['completed'], result)
                self.assertEqual(replay(out)['ticks'], result['tick'])
                rows = [json.loads(line) for line in (out/'events.jsonl').read_text('utf8').splitlines()]
                self.assertEqual(rows[0]['movement'], p.motion_rules())
                self.assertTrue(any(e.get('impact', 0) > 0 for e in rows))
                self.assertFalse(any(e.get('automatic_braking') for e in rows))
                if name == 'reactive':
                    path = out/'simulation.jsonl'
                    path.write_text(path.read_text('utf8').replace('momentum-v1', 'future-v2'), encoding='utf8')
                    with self.assertRaisesRegex(ValueError, 'movement'):
                        replay(out)

    def test_no_plan_is_not_wait_or_a_player_action(self):
        class MissingCommit(Session):
            async def _coordinate(self, coordinator, observations, window, deadline):
                if window == 1:
                    coordinator.dispositions = dict.fromkeys(ROLES, 'ok')
                    return {role: [cmd('RUN', 8, -1)] for role in ROLES}, []
                coordinator.dispositions = dict(PYRA='invalid_action_plan', FLUX='timeout', SPECTRA='ok')
                return dict(PYRA=[], FLUX=[], SPECTRA=[cmd('WAIT', 8)]), []

        with tempfile.TemporaryDirectory() as tmp:
            settings = _offline_settings('reactive', overrides=dict(window_ticks=8, max_windows=2))
            out = Path(tmp)/'fallback'
            session = MissingCommit(out, 'reactive', settings, paced=False)
            try:
                session.start()
                self.assertEqual(session.wait()['tick'], 16)
            finally:
                session.close()
            state = replay(out)['state']['robots']
            self.assertEqual([state[r]['vx'] for r in ROLES], [-8, 0, 0])
            rows = [json.loads(line) for line in (out/'events.jsonl').read_text('utf8').splitlines()]
            release = [r for r in rows if r['kind'] == 'window_started'][-1]
            self.assertCountEqual(release['automatic_braking'], ['FLUX', 'PYRA'])
            self.assertEqual(release['dispositions']['FLUX'], 'timeout')
            self.assertEqual(release['plans']['PYRA'], [])
            self.assertEqual(set(release['starts'].values()), {9})

    def test_mirrored_lip_and_previous_tick(self):
        for name, route in two_route.ROUTES.items():
            for earlier in (0, 1):
                w = two_route.initial_world(name)
                w.momentum = w.bridge_powered = True
                w.powered_route = name
                robot = w.robots['SPECTRA']
                robot.vx = route.direction * p.DRIVE
                robot.x = route.lip - earlier * robot.vx
                events = drive(w, [cmd('RUN', 40, route.direction, 0)], 31)
                self.assertEqual([(e['kind'], e['tick']) for e in events],
                                 [('takeoff', 1), ('side_contact', 1), ('landing', 31)])
                self.assertEqual((robot.y, robot.vx, events[-1]['impact']),
                                 (p.BANK_HEIGHT, route.direction * p.DRIVE, 11))

    def test_neutral_decision_ticks_and_freeze(self):
        class Delayed:
            async def coordinate(self, observations, window, deadline):
                await asyncio.sleep(.08)
                return {}, []

        for mode in ('freeze', 'continue'):
            with tempfile.TemporaryDirectory() as tmp:
                settings = _offline_settings('reactive', overrides={'clock_mode': mode})
                session = Session(Path(tmp)/mode, 'reactive', settings, paced=False)
                try:
                    falling, moving, jumping = (session.world.robots[r] for r in ROLES)
                    falling.x, falling.y, falling.grounded = 6 * p.TILE, p.FALL_LIMIT, False
                    moving.vx = p.DRIVE
                    jumping.vy, jumping.y, jumping.grounded = 10, 100, False
                    before = session.world.snapshot()
                    asyncio.run(session._coordinate(Delayed(), {}, 1, time.monotonic() + 10))
                    if mode == 'freeze':
                        self.assertEqual(session.world.snapshot(), before)
                    else:
                        self.assertGreater(session.world.tick, 0)
                        self.assertEqual((falling.x, falling.vx, falling.y), (falling.checkpoint_x, 0, 0))
                        self.assertEqual(moving.vx, max(0, p.DRIVE - session.world.tick))
                        self.assertLess(jumping.vy, 10)
                finally:
                    session.close()

    def test_partial_motor_failure_and_ledge_fallback(self):
        w = game()
        w.energy = 0
        w.robots['PYRA'].x = p.MOTOR_X
        events = p.step(w, dict(SPECTRA=[], PYRA=[cmd('VENT')], FLUX=[cmd('REROUTE')]), 0)
        self.assertEqual([e['kind'] for e in events], ['vented', 'blocked'])
        self.assertIn('energy', events[-1]['text'])
        self.assertEqual((w.coolant, w.energy, w.bridge_powered), (1, 0, False))
        b = w.robots['SPECTRA']
        b.x, b.vx = p.GAP_LEFT + p.HALF_WIDTH - 1, p.DRIVE
        events = drive(w, [cmd('AUTO_BRAKE')], 50)
        self.assertEqual([e['kind'] for e in events], ['fell', 'respawn'])
        self.assertEqual((b.x, b.vx, b.vy), (b.checkpoint_x, 0, 0))

    def test_motion_art_registration(self):
        base = Path(__file__).resolve().parents[1]/'tools/realtime_spectator/art/animations'
        clips = json.loads((base/'manifest.json').read_text('utf8'))['spectator_motion']
        self.assertEqual({c['role'] for c in clips}, set(ROLES))
        for clip in clips:
            self.assertEqual(clip['nominal_anchor'], [128, 239])
            with Image.open(base/clip['sheet']) as atlas:
                self.assertEqual(atlas.size, (30*256, 256))
                for i, path in enumerate(clip['frames']):
                    with Image.open(base/path) as frame:
                        self.assertEqual(frame.tobytes(), atlas.crop((256*i, 0, 256*(i+1), 256)).tobytes())
                        bounds = frame.getchannel('A').point(lambda x: 255 if x >= 128 else 0).getbbox()
                        self.assertGreater(bounds[0], 0, path)
                        self.assertLess(bounds[2], 256, path)
                        if clip['poses'][i] not in ('rise', 'apex', 'drop'):
                            self.assertLessEqual(abs(bounds[3] - 239), 4, path)
