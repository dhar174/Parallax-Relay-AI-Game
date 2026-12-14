from collections import Counter
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import call, patch

from parallax_relay.protocol import ROLES
from parallax_relay.realtime import physics, two_route
from parallax_relay.realtime.journal import replay
from parallax_relay.realtime.session import Session
from parallax_relay.realtime.settings import Settings
from parallax_relay.realtime.wire import make_request
from scripts.compare_two_route_fallbacks import CUTOFFS, _paired_cases


class TwoRouteTests(unittest.TestCase):
    def test_circuit_selection_changes_only_fluxs_initial_image(self):
        left, right = (two_route.initial_world(route) for route in ('left', 'right'))
        self.assertEqual(left.snapshot(), right.snapshot())
        for role in ROLES:
            with self.subTest(role=role):
                left_feed = two_route.observe(left, role, 1)
                right_feed = two_route.observe(right, role, 1)
                self.assertEqual(left_feed.hud, right_feed.hud)
                self.assertEqual('shards' in left_feed.hud, role == 'SPECTRA')
                self.assertEqual(left_feed.image_png == right_feed.image_png, role != 'FLUX')

    def test_thermal_and_optical_inputs_remain_private(self):
        world = two_route.initial_world('left')
        before = {role: two_route.observe(world, role, 1) for role in ROLES}
        world.motor_heat['left'] = 1
        for role in ROLES:
            after = two_route.observe(world, role, 1)
            self.assertEqual(before[role].hud, after.hud)
            self.assertEqual(before[role].image_png == after.image_png, role != 'PYRA')

    def test_only_the_viable_motor_can_power_a_bridge_after_venting(self):
        world = two_route.initial_world('right')
        into_motor = {'PYRA': [two_route._command('VENT')],
                      'FLUX': [two_route._command('REROUTE')], 'SPECTRA': []}
        for name in ('left', 'right'):
            with self.subTest(route=name):
                route = two_route.ROUTES[name]
                for role in ('PYRA', 'FLUX'):
                    world.robots[role].x = route.motor
                consequences = physics.step(world, into_motor, 0)
                expected = 'rerouted' if name == 'right' else 'blocked'
                self.assertEqual([row['kind'] for row in consequences], ['vented', expected])
                self.assertEqual(route.deck in world.surfaces(), name == 'right')
        self.assertEqual(world.powered_route, 'right')

    def test_published_callout_guides_the_first_program_and_replay_extracts(self):
        settings = Settings.offline().model_copy(update={'max_windows': 5})
        with TemporaryDirectory() as directory:
            out = Path(directory) / 'recording'
            trial = two_route.Trial(viable_route='right', first_callout_delay=0.0)
            session = Session(out, 'two-route', settings, paced=False, trial=trial)
            self.assertTrue(session.start())
            try:
                result = session.wait()
            finally:
                session.close()
            self.assertTrue(result['completed'], result)
            self.assertEqual(result['window'], 4)
            rows = [json.loads(line) for line in (out / 'events.jsonl').read_text(encoding='utf-8').splitlines()]
            callout = next(row for row in rows if row['kind'] == 'dialogue' and row['role'] == 'FLUX')
            release = next(row for row in rows if row['kind'] == 'window_started')
            self.assertLess(callout['seq'], release['seq'])
            self.assertIn('Take the right route', callout['text'])
            self.assertEqual(set(release['starts'].values()), {1})
            self.assertTrue(all(plan[0]['direction'] == 1 for plan in release['plans'].values()))
            verified = replay(out)
            self.assertEqual(verified['identity_status'], 'bound')
            self.assertEqual(verified['ticks'], result['tick'])
            self.assertTrue(verified['state']['completed'])

    def test_suppressed_callout_preserves_flux_actions_and_has_a_bounded_stop(self):
        settings = Settings.offline().model_copy(update={'max_windows': 5})
        for route, completed in (('left', True), ('right', False)):
            with self.subTest(route=route), TemporaryDirectory() as directory:
                out = Path(directory) / 'recording'
                trial = two_route.Trial(viable_route=route, first_callout_delay=600.0,
                                        missing_callout='hold-one-window', suppress_callout=True)
                session = Session(out, 'two-route', settings, paced=False, trial=trial)
                with patch.object(two_route, 'TrialAgent', wraps=two_route.TrialAgent) as make_agent:
                    try:
                        self.assertTrue(session.start())
                        result = session.wait()
                    finally:
                        session.close()
                self.assertEqual(make_agent.call_args_list, [
                    call(role, first_callout_delay=600.0, missing_callout='hold-one-window',
                         suppress_callout=True, paced=False, follow_flux=False,
                         stop_flux_at_fork=False) for role in ROLES
                ])
                self.assertEqual(result['window'], 5)
                self.assertEqual(result['completed'], completed, result)
                self.assertEqual(result['stop_reason'], 'checkpoint' if completed else 'window_limit')
                rows = [json.loads(line) for line in (out / 'events.jsonl').read_text(encoding='utf-8').splitlines()]
                self.assertFalse(any(row['kind'] == 'dialogue' and row['role'] == 'FLUX' for row in rows))
                first, second, *_ = [row['plans'] for row in rows if row['kind'] == 'window_started']
                for role in ('SPECTRA', 'PYRA'):
                    self.assertEqual(first[role][0]['kind'], 'WAIT')
                    self.assertEqual(second[role][0]['direction'], -1)
                self.assertEqual(first['FLUX'][0]['direction'], two_route.ROUTES[route].direction)
                self.assertEqual(replay(out)['ticks'], result['tick'])

    def test_silent_visual_recovery_extracts_or_waits_for_a_clear_marker(self):
        settings = Settings.offline().model_copy(update={'max_windows': 5})
        for stopped in (False, True):
            with self.subTest(stopped=stopped), TemporaryDirectory() as directory:
                out = Path(directory) / 'recording'
                trial = two_route.Trial(suppress_callout=True, follow_flux=True, stop_flux_at_fork=stopped)
                session = Session(out, 'two-route', settings, paced=False, trial=trial)
                try:
                    self.assertTrue(session.start())
                    result = session.wait()
                finally:
                    session.close()
                self.assertEqual(result['stop_reason'], 'window_limit' if stopped else 'checkpoint')
                self.assertEqual(result['tick'], 600 if stopped else 526)
                rows = [json.loads(line) for line in (out / 'events.jsonl').read_text(encoding='utf-8').splitlines()]
                self.assertFalse(any(row['kind'] == 'dialogue' and row['role'] == 'FLUX' for row in rows))
                releases = [row for row in rows if row['kind'] == 'window_started']
                self.assertEqual(len(releases), 5)
                self.assertTrue(all(row['starts'] == dict.fromkeys(ROLES, row['start_tick']) for row in releases))
                for role in ('SPECTRA', 'PYRA'):
                    self.assertEqual(releases[0]['plans'][role][0]['direction'], -1)
                    second = releases[1]['plans'][role][0]
                    self.assertEqual((second['kind'], second['direction']),
                                     ('WAIT', None) if stopped else ('RUN', 1))
                if stopped:
                    self.assertTrue(all(row['plans']['FLUX'][0]['kind'] == 'WAIT' for row in releases))
                    self.assertFalse(any(row.get('event_kind') in {'vented', 'rerouted'} for row in rows))
                else:
                    self.assertEqual(releases[2]['plans']['PYRA'][0]['kind'], 'VENT')
                    self.assertEqual(releases[2]['plans']['FLUX'][0]['kind'], 'REROUTE')
                self.assertEqual(replay(out)['ticks'], result['tick'])


class TwoRoutePolicyTests(unittest.IsolatedAsyncioTestCase):
    async def test_hold_uses_only_current_published_flux_callouts(self):
        world = two_route.initial_world('right')
        scenarios = (
            (1, None, 'WAIT', None),
            (1, 'PYRA', 'WAIT', None),
            (1, 'FLUX', 'RUN', 1),
            (2, 'FLUX', 'RUN', 1),
            (2, None, 'RUN', -1),
        )
        for role in ('SPECTRA', 'PYRA'):
            agent = two_route.TrialAgent(role, first_callout_delay=0.0, missing_callout='hold-one-window',
                                         suppress_callout=False, paced=False)
            for window, speaker, kind, direction in scenarios:
                with self.subTest(role=role, window=window, speaker=speaker):
                    messages = [] if speaker is None else [dict(role=speaker, window=window, phase='broadcast',
                                                                text=two_route._CALLOUTS['right'])]
                    request = make_request(two_route.observe(world, role, window), 'commit', messages, [], '',
                                           window, 'request', Settings.offline())
                    action = json.loads((await agent.respond(request)).text)['actions'][0]
                    self.assertEqual((action['kind'], action['direction']), (kind, direction))

    async def test_visual_recovery_preserves_opening_and_prefers_a_fresh_callout(self):
        world = two_route.initial_world('right')
        right = two_route.ROUTES['right'].motor
        left = two_route.ROUTES['left'].motor
        scenarios = (
            (1, right, True, None, 'RUN', -1),
            (2, right, False, None, 'RUN', -1),
            (2, right, True, None, 'RUN', 1),
            (2, left, True, None, 'RUN', -1),
            (2, right, True, 'left', 'RUN', -1),
            (2, two_route.CENTER, True, None, 'WAIT', None),
            (2, right - two_route.MOTOR_REACH, True, None, 'WAIT', None),
        )
        for role in ('SPECTRA', 'PYRA'):
            for window, x, follow, callout, kind, direction in scenarios:
                with self.subTest(role=role, window=window, x=x, follow=follow, callout=callout):
                    world.robots['FLUX'].x = x
                    messages = [] if callout is None else [dict(role='FLUX', window=window, phase='broadcast',
                                                                text=two_route._CALLOUTS[callout])]
                    request = make_request(two_route.observe(world, role, window), 'commit', messages, [], '',
                                           window, 'request', Settings.offline())
                    agent = two_route.TrialAgent(role, first_callout_delay=0.0, missing_callout='guess-left',
                                                 suppress_callout=False, paced=False, follow_flux=follow)
                    action = json.loads((await agent.respond(request)).text)['actions'][0]
                    self.assertEqual((action['kind'], action['direction']), (kind, direction))


class TwoRouteScheduleTests(unittest.TestCase):
    def test_both_policies_run_first_equally_often_for_each_route_and_cutoff(self):
        pairs = list(_paired_cases())
        self.assertEqual(len(pairs), 16)
        self.assertEqual(len({pair[:3] for pair in pairs}), 16)
        for route in two_route.ROUTES:
            for cutoff in CUTOFFS:
                with self.subTest(route=route, cutoff=cutoff):
                    first = Counter(policies[0] for _, limit, side, policies in pairs if (limit, side) == (cutoff, route))
                    self.assertEqual(first, dict.fromkeys(two_route.MISSING_CALLOUT_POLICIES, 2))
