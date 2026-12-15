"""Phase 2C safeguards, matched offline physics, and historical timing arithmetic."""
import asyncio
from contextlib import redirect_stderr
from io import StringIO
from dataclasses import replace
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import time
import unittest

from parallax_relay.protocol import ModelReply, Observation, ReplyValidationError, ROLES, Usage
from parallax_relay.realtime import physics, two_route
from parallax_relay.realtime.__main__ import main
from parallax_relay.realtime.coordination import Coordinator, REDUCED_PHASES
from parallax_relay.realtime.discussion import Discussion, Travel, public_travel, routine_actions
from parallax_relay.realtime.observations import actors
from parallax_relay.realtime.session import Session
from parallax_relay.realtime.settings import Settings
from parallax_relay.realtime.wire import contract_identity, parse
from scripts.compare_discussions import project, simulate
from scripts.compare_regroup_checkpoints import check_checkpoints


TRAVEL = Travel(256, 2, 1)
WAIT = dict(kind='WAIT', direction=None, ticks=1, jump_at=None)


class SafetyTests(unittest.TestCase):
    def test_policy_matrix_and_public_changes(self):
        for policy, vote, skip in [('every', 'continue', False), ('unanimous', 'neutral', False),
                                   ('unanimous', 'continue', True), ('public-state', 'neutral', True),
                                   ('public-state', 'regroup', False)]:
            gate = Discussion(policy)
            self.assertEqual(gate.decide(1, TRAVEL), 'opening')
            gate.votes = dict.fromkeys(ROLES, 'continue')
            gate.votes['PYRA'] = vote
            self.assertEqual(gate.decide(2, TRAVEL) == 'routine', skip)
            if skip:
                self.assertEqual(gate.decide(3, TRAVEL), 'after_routine')
            gate.votes = dict.fromkeys(ROLES, 'continue')
            self.assertEqual(gate.decide(gate.window + 1, replace(TRAVEL, coolant=0)), 'public_change')

    def test_no_private_circuit_or_thermal_cue(self):
        for side in ('left', 'right'):
            world = two_route.initial_world(side)
            world.motor_heat['left'] = 1
            self.assertIsNone(public_travel(actors(world), two_route.START_BANK, None, 2, 1))
        cast = tuple(replace(a, x=physics.EXIT_X, y=physics.BANK_HEIGHT) for a in actors(world))
        self.assertIsNotNone(public_travel(cast, physics.FAR_BANK, physics.EXIT_X, 2, 1))
        for change in (dict(pose='descent'), dict(x=physics.GAP_RIGHT), dict(y=0)):
            unsafe = (replace(cast[0], **change), *cast[1:])
            self.assertIsNone(public_travel(unsafe, physics.FAR_BANK, physics.EXIT_X, 2, 1))

    def test_routine_program_cannot_jump_interact_reverse_or_overshoot(self):
        run = dict(WAIT, kind='RUN', direction=1, ticks=2)
        self.assertTrue(routine_actions([WAIT, run], 0, 32))
        for action in (dict(run, jump_at=0), dict(run, direction=-1), dict(run, ticks=3),
                       dict(kind='VENT'), dict(kind='JUMP'), dict(kind='COLLECT'), dict(kind='REROUTE')):
            self.assertFalse(routine_actions([action], 0, 32))
        self.assertFalse(routine_actions([run, run], 0, 32))

    def test_strict_opt_in_contract(self):
        base = dict(window=1, request_id='id', message='continue')
        for trial, vote in ((True, {}), (True, {'vote': 'yes'}), (False, {'vote': 'continue'})):
            with self.assertRaises(ReplyValidationError):
                parse(json.dumps({**base, **vote}), 'broadcast', 1, 'id', Settings(), experiment=trial)
        self.assertNotIn('vote', contract_identity()['response_schemas']['broadcast']['required'])
        self.assertIn('vote', contract_identity(experiment=True)['response_schemas']['broadcast']['required'])

    def test_unsupported_cli_combinations_do_not_create_output(self):
        with TemporaryDirectory() as temp:
            path = Path(temp) / 'blocked'
            for options in ('--live --profile dev-bridge-live-v1 --discussion every',
                            '--offline test --adaptive --discussion unanimous',
                            '--offline reactive --compact', '--offline two-route --travel-vote continue',
                            '--offline two-route --discussion public-state',
                            '--offline two-route --travel-checkpoints',
                            '--offline two-route --adaptive --discussion unanimous --travel-vote regroup --travel-checkpoints',
                            '--offline reactive --adaptive --discussion unanimous --travel-checkpoints',
                            '--live --profile dev-two-route-hydrogen-v1 --viable-route right --travel-checkpoints'):
                with redirect_stderr(StringIO()), self.assertRaises(SystemExit) as error:
                    main([*options.split(), '--out', str(path)])
                self.assertEqual(error.exception.code, 2)
                self.assertFalse(path.exists())

    def test_experiment_excluded_from_other_modes(self):
        with TemporaryDirectory() as d:
            path = Path(d) / 'no-record'
            for mode in ('live', 'baseline', 'test', 'manual'):
                with self.assertRaises(ValueError):
                    Session(path, mode, Settings.offline(), adaptive=True, discussion='every')
            with self.assertRaises(ValueError):
                Session(path, 'reactive', Settings.offline(), discussion='every')
            self.assertFalse(path.exists())

    def test_project_uses_original_window_even_when_broadcast_skipped(self):
        samples = [dict(window=w, phase=p, elapsed=duration) for w, p, duration in
                   ((1, 'broadcast', 2), (1, 'commit', 6), (2, 'broadcast', 4), (2, 'commit', 9))]
        result = project(samples, [(1, 'broadcast'), (1, 'commit'), (2, 'commit'),
                                   (3, 'broadcast'), (3, 'commit')])
        self.assertEqual(result['pause_seconds'], [8, 9, 8])
        self.assertEqual(result['hypothetical_seconds_by_commit_percent_faster']['20'], 20.8)

    def test_extended_walk_and_control_have_identical_replay_and_inputs(self):
        with TemporaryDirectory() as d:
            trial = two_route.Trial('left', 0, travel_vote='neutral')
            control, _, evidence = simulate(Path(d) / 'A', trial, 'every', False)
            compact, _, other = simulate(Path(d) / 'F', trial, 'public-state', True)
            self.assertEqual(evidence, other)
            self.assertEqual(compact['skipped'], [6, 8, 10])
            self.assertEqual(control['calls'] - compact['calls'], 9)
            self.assertLess(compact['prompt_bytes'], control['prompt_bytes'])


class CheckpointTests(unittest.TestCase):
    def test_private_cue_and_missed_broadcast_force_regroup_on_long_walk(self):
        with TemporaryDirectory() as d:
            trial = two_route.Trial('right', 0, travel_checkpoints=True)
            for policy, skipped, calls in [('every', [], 60), ('unanimous', [6], 57),
                                           ('public-state', [6, 10], 54)]:
                with self.subTest(policy=policy):
                    folder = Path(d) / policy
                    result, _, evidence = simulate(folder, trial, policy, False)
                    if policy == 'every':
                        baseline = evidence
                    self.assertEqual(evidence, baseline)
                    self.assertEqual(result['skipped'], skipped)
                    self.assertEqual(result['calls'], calls)
                    outcomes = check_checkpoints(folder, result, evidence[0])
                    self.assertEqual([row['discussed_next'] for row in outcomes],
                                     [True, True, policy != 'public-state'])

    def test_private_cue_does_not_change_images_or_other_observations(self):
        world = two_route.initial_world('right')
        world.powered_route = 'right'
        world.shard_collected = world.bridge_powered = True
        window = two_route.REGROUP_CUE_WINDOW
        for role in ROLES:
            plain = two_route.observe(world, role, window, settings=Settings())
            trial = two_route.observe(world, role, window, settings=Settings(), travel_checkpoints=True)
            self.assertEqual(plain.image_png, trial.image_png)
            expected = plain.hud
            if role == 'PYRA':
                expected['your_feedback']['thermal_self_check'] = 'review'
            self.assertEqual(trial.hud, expected)


class Agent:
    def __init__(self):
        self.requests = []
        self.fault = None

    async def respond(self, request):
        self.requests.append(request)
        reply = dict(window=request.window, request_id=request.request_id)
        if request.phase == 'broadcast':
            reply.update(message='walk', vote='continue')
            if self.fault == 'late':
                await asyncio.sleep(5)
            if self.fault == 'stale':
                reply['request_id'] = 'old'
        else:
            reply.update(actions=[WAIT], notes=request.role + '-secret')
            if self.fault == 'jump':
                reply['actions'] = [dict(WAIT, kind='JUMP', ticks=None)]
            if self.fault == 'invalid':
                reply['actions'] = [dict(WAIT, ticks=0)]
        return ModelReply(json.dumps(reply), Usage(1, 1))


class BarrierTests(unittest.IsolatedAsyncioTestCase):
    def coordinator(self, timeout=20.0):
        self.rows = []
        self.agents = {r: Agent() for r in ROLES}
        settings = Settings(communication_rounds=1, phase_timeout_seconds=timeout, max_estimated_cost_usd=None)
        self.host = Coordinator(self.agents, settings, {}, lambda kind, **data: self.rows.append((kind, data)),
                                phases=REDUCED_PHASES, discussion='public-state', compact=True)
        self.addAsyncCleanup(self.host.close)

    async def window(self, w):
        observations = {r: Observation(r, w, json.dumps(dict(role=r, window=w, sample_tick=w,
                        self=dict(x=0), your_feedback=dict(signal=r + '-secret'), repeated_rules='ABC')),
                        r.encode()) for r in ROLES}
        return await self.host.coordinate(observations, w, time.monotonic() + 10, travel=TRAVEL)

    async def test_no_early_votes_or_shared_private_histories(self):
        self.coordinator()
        await self.window(1)
        _, chat = await self.window(2)
        self.assertEqual(chat, [])
        self.assertEqual(self.host.budget.calls_reserved_total, 9)
        self.assertEqual(self.host.budget.calls_started, 9)
        self.assertEqual(self.host.budget.reserved_calls, 0)
        for r, agent in self.agents.items():
            speech, commit, routine = agent.requests
            self.assertFalse(speech.public_votes)
            self.assertEqual(dict(commit.public_votes), dict.fromkeys(ROLES, 'continue'))
            self.assertEqual(routine.routine_exit, TRAVEL.exit_x)
            self.assertEqual(routine.public_votes, commit.public_votes)
            self.assertEqual(routine.observation.image_png, r.encode())
            payload = json.loads(routine.prompt_text())
            self.assertEqual(payload['observation']['repeated_rules'], 'ABC')
            prior = payload['your_recent_history'][0]
            self.assertNotIn('repeated_rules', prior['observation'])
            self.assertEqual(prior['your_actions'], [WAIT])
            self.assertEqual(len(prior['public_messages']), 3)
            self.assertEqual(prior['observation']['your_feedback']['signal'], r + '-secret')
            self.assertEqual(payload['your_private_notes'], r + '-secret')
            for other in set(ROLES) - {r}:
                self.assertNotIn(other + '-secret', routine.prompt_text())
        await self.window(3)
        self.assertEqual(self.host.budget.calls_started, 15)

    async def test_fallback_forces_regroup_and_keeps_rejection_private(self):
        for fault in ('late', 'stale', 'invalid'):
            self.coordinator(0.15 if fault == 'late' else 20.0)
            self.agents['FLUX'].fault = fault
            await self.window(1)
            self.agents['FLUX'].fault = None
            await self.window(2)
            self.assertEqual([row['reason'] for kind, row in self.rows if kind == 'discussion'],
                             ['opening', 'incomplete_round'])
            if fault == 'invalid':
                for role, agent in self.agents.items():
                    self.assertEqual(agent.requests[-1].previous_commit_rejection is not None, role == 'FLUX')

    async def test_routine_illegal_action_is_neutral_then_regroup(self):
        self.coordinator()
        await self.window(1)
        self.agents['PYRA'].fault = 'jump'
        actions, _ = await self.window(2)
        self.assertEqual(actions['PYRA'], [])
        self.assertEqual(self.host.dispositions['PYRA'], 'invalid_routine_action')
        self.agents['PYRA'].fault = None
        await self.window(3)
        self.assertEqual(self.agents['PYRA'].requests[-2].phase, 'broadcast')
