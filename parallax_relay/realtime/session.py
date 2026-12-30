"""Run one fresh local match. Only this driver can advance its physics clock."""
from __future__ import annotations

import asyncio
from collections import deque
from contextlib import suppress
import hashlib
import json
import math
from pathlib import Path
from threading import Event, Lock, Thread
import time

from ..illustration import feed_identity
from ..protocol import ROLES
from ..provenance import collect_environment, collect_source
from ..rooms import get_room
from .coordination import Coordinator, CoordinationStop, FULL_PHASES, REDUCED_PHASES
from .fixture_transport import relay_rehearsal_agents
from .journal import Journal
from .manual import ManualAgent, ManualControls
from .observations import actors, observe
from .discussion import POLICIES, public_travel
from .pacing import Policy, Settlement
from .physics import EXIT_X, FAR_BANK, TILE, initial_world, step
from .players import ReactiveAgent
from .settings import RELAY_PROFILE, comparison_options, make_live_agents
from . import two_route
from .wire import contract_identity


PLANNING_SPEECH_SECONDS = 35.0
PLANNING_SPEECH_PLAYBACK_SECONDS = 36.0


class Session:
    def __init__(self, out: Path, mode, settings, *, profile=None, paced=True, latency='demo', run_id=None,
                 outer_deadline=None, trial: two_route.Trial | None = None, viable_route: str | None = None,
                 adaptive: bool = False, discussion=None, compact=False, comparison_arm=None):
        if mode not in {'reactive', 'manual', 'baseline', 'test', 'live', 'two-route', 'relay-test'}:
            raise ValueError('Unknown source')
        relay_profile = mode in ('live', 'relay-test') and profile is not None and profile.name == RELAY_PROFILE
        if mode == 'relay-test' and not relay_profile:
            raise ValueError('The rehearsal requires the bounded relay profile')
        if relay_profile:
            if comparison_arm is not None or compact or trial is not None or discussion not in POLICIES:
                raise ValueError('The relay profile requires one discussion policy and full history')
            adaptive = True
        elif comparison_arm is not None:
            if mode != 'live' or profile is None or adaptive or compact or discussion or trial is not None:
                raise ValueError('A live comparison arm owns its scheduling and context options')
            adaptive, compact = comparison_options(profile.name, comparison_arm)
        elif adaptive and (mode in ('live', 'baseline') or settings.clock_mode != 'freeze'):
            raise ValueError('Adaptive windows require offline physics with a frozen discussion clock')
        points, slots = (12, 8) if settings.momentum else (8, 4)
        if discussion is not None:
            if (discussion not in POLICIES or not adaptive or (not relay_profile and mode not in ('reactive', 'two-route'))
                    or settings.communication_rounds != 1 or settings.window_ticks != 120
                    or settings.max_attempts != 1 or settings.action_points != points or settings.max_commands != slots):
                raise ValueError('Discussion policies require offline adaptive single-broadcast physics')
        elif comparison_arm is None and (compact or (trial and (trial.extended_walk or trial.relay_walk))):
            raise ValueError('Compact context and travel fixtures require a discussion policy')
        self.comparison_arm = comparison_arm
        self.discussion = discussion
        self.compact = compact
        context = 'full' if relay_profile else ('compact' if compact else 'current')
        experiment = {} if not discussion else dict(discussion=discussion, context=context)
        self.window_policy = Policy.SHORT if adaptive else Policy.FIXED
        if (mode == 'two-route') != (trial is not None):
            raise ValueError('Two-route configuration requires the offline two-route mode')
        if trial and (settings.clock_mode != 'freeze' or settings.communication_rounds != 1
                      or settings.window_ticks != 120 or settings.action_points != points
                      or settings.max_commands != slots or settings.max_attempts != 1):
            raise ValueError('The two-route fixture requires the fixed broadcast and action settings')
        if (mode in ('live', 'relay-test')) != (profile is not None):
            raise ValueError('Live execution requires the named live profile')
        if profile is not None and settings != profile.settings:
            raise ValueError('Live settings must match the named profile')
        if profile is not None:
            profile.validate_route(viable_route)
        elif viable_route is not None:
            raise ValueError('Offline circuit selection requires a two-route trial')
        if outer_deadline is not None and (mode != 'live' or not math.isfinite(outer_deadline)):
            raise ValueError('Expected a finite live supervisor deadline')
        self.mode = mode
        self.settings = settings
        self.profile = profile
        self._outer_deadline = outer_deadline
        if latency not in ('demo', 'historical') or (latency == 'historical' and mode != 'test'):
            raise ValueError('Measured latency replay requires the offline transport fixture')
        self.latency = latency
        self.paced = paced
        self.journal = Journal(out, run_id=run_id)
        self.trial = trial
        route = trial.viable_route if trial else viable_route
        self.two_route = route is not None
        relay_walk = relay_profile or (trial is not None and trial.relay_walk)
        if self.two_route:
            version = two_route.RELAY_ROOM_VERSION if relay_walk else two_route.ROOM_VERSION
            self.world = two_route.initial_world(route, room_version=version)
        else:
            self.world = initial_world()
        self.world.momentum = settings.momentum
        self.motion_limits = {}
        if settings.momentum:
            from .physics import motion_rules
            self.motion_limits = dict(movement=motion_rules(), max_commands=settings.max_commands)
        self._durable_view = self.world.snapshot() if mode != 'baseline' else None
        self._start_lock = Lock()
        self._speech_lock = Lock()
        self._speech_viewer = None
        self._speech_pending: set[int] = set()
        self._speech_deadline = None
        self._speech_playback: tuple[int, float] | None = None
        self._speech_move_by = 0.0
        self._speech_played = self._speech_skipped = 0
        self._done = Event()
        self._closing = Event()
        self._thread = None
        self._loop = None
        self._task = None
        self.result = None
        self.window = 0
        self._started_at = None
        self._budget = None
        self._controls = ManualControls(settings, self.emit)
        self._sample_descriptions = {}
        self._latest_view = None
        self._feedback = {role: deque(maxlen=6) for role in ROLES}
        initial_config = {'version': self.world.room_version, 'viable_route': route} if self.two_route else None
        if mode != 'baseline':
            self.journal.record_initial(self.world, room=initial_config)
        if self.two_route:
            room_name, room_version = self.world.room_name, self.world.room_version
        elif mode == 'baseline':
            room_name, room_version = 'Split Span', 'split-span-turn-v1'
        else:
            room_name, room_version = 'Raised Span', 'raised-span-physics-v1'
        self.room_version = room_version
        self.emit('match', mode=mode, room=room_name, room_version=room_version,
                  window_policy=self.window_policy.value,
                  window_ticks=1 if mode == 'baseline' else settings.window_ticks,
                  action_points=0 if mode == 'baseline' else settings.action_points,
                  max_windows=12 if mode == 'baseline' else settings.max_windows,
                  sources={r: self._source(r) for r in ROLES},
                  tick_rate=settings.tick_rate, clock_mode=settings.clock_mode, **self.motion_limits, **experiment)
        if mode != 'baseline':
            self.emit('state', world=self._durable_view)
        room_details = {}
        if trial:
            room_details['two_route'] = {
                **initial_config, 'first_callout_delay': trial.first_callout_delay,
                'missing_callout': trial.missing_callout, 'suppress_callout': trial.suppress_callout,
                'follow_flux': trial.follow_flux, 'stop_flux_at_fork': trial.stop_flux_at_fork,
                **({'travel_vote': trial.travel_vote} if trial.travel_vote else {}),
                **({'travel_checkpoints': True} if trial.travel_checkpoints else {}),
            }
        elif self.two_route:
            room_details = {'two_route': initial_config, 'profile': profile.name}
        comparison = {} if comparison_arm is None else {
            'comparison_arm': comparison_arm, 'context': 'compact' if compact else 'full'}
        self.journal.private('configuration', version=1, settings=settings.model_dump(), latency=latency,
                             window_policy=self.window_policy.value,
                             room_version=room_version,
                             player_feed=feed_identity(),
                             contract=None if mode == 'baseline' else contract_identity(
                                 two_route=bool(viable_route or ((discussion or settings.momentum) and trial)),
                                 experiment=bool(discussion), momentum=settings.momentum,
                                 relay_walk=relay_walk),
                             source=collect_source(Path(__file__).resolve().parents[2]),
                             environment=collect_environment(),
                             players={r: self._source(r) for r in ROLES},
                             rates={r: v.model_dump() for r, v in profile.rates.items()} if profile else {},
                             **experiment, **comparison, **room_details)

    def _source(self, role):
        if self.profile:
            player = self.profile.players[role]
            source = {'source': 'offline_test_transport' if self.mode == 'relay-test' else 'live_model',
                      'provider': player.provider, 'model': player.model}
            if player.thinking_level is not None:
                source['thinking_level'] = player.thinking_level
            return source
        if self.mode == 'test':
            from .fixture_transport import FIXTURE_ROSTER
            provider, model = FIXTURE_ROSTER[role]
            return {'source': 'offline_test_transport', 'provider': provider, 'model': model}
        return {'source': {'baseline': 'scripted_fixture', 'manual': 'manual',
                           'reactive': 'reactive_local', 'two-route': 'reactive_local'}[self.mode]}

    def emit(self, kind, **data):
        if self._started_at is not None:
            data.setdefault('wall_seconds', round(time.monotonic() - self._started_at, 6))
        if kind in ('attempt_started', 'attempt', 'request_size'):
            self.journal.private(kind, **data)
            return
        if kind == 'dialogue':
            data['source'] = ('reactive_local' if self.mode == 'manual'
                              else self._source(data['role'])['source'])
            with self._speech_lock:
                row = self.journal.emit(kind, **data)
                if self._speech_viewer:
                    if self._speech_deadline is None:
                        self._speech_deadline = time.monotonic() + PLANNING_SPEECH_SECONDS
                    self._speech_pending.add(row['seq'])
        else:
            self.journal.emit(kind, **data)
        if kind == 'state':
            self._latest_view = data['world']
        if self.mode == 'manual' and kind == 'ready' and data.get('phase') == 'commit':
            self._controls.admitted(data['role'], data['window'], data['status'])

    def events(self, after):
        recording_error = self._done.is_set() and self.result.get('recording_error')
        page = self.journal.events(after)
        if recording_error:
            page['recording_error'] = True
            page['last_recorded_world'] = self._durable_view if self.mode != 'baseline' else self._latest_view
        return page

    def store_feed(self, role, window, png):
        self.journal.store_feed(role, window, png)
        if self.two_route:
            self._sample_descriptions[role, window] = two_route.sensor_description(self.world, role)
            return
        view = self._latest_view if self.mode == 'baseline' else self.world.snapshot()
        room = get_room('split_span')
        if role == 'PYRA':
            details = f"Thermal reading {view['heat']} at motor column {room.bridges[0].motor}."
        elif role == 'FLUX':
            cell = 'recovered' if view['cell_collected'] else f'at column {room.cells[0]}'
            details = f"Circuit from motor column {room.bridges[0].motor} to the bridge. Energy cell {cell}."
        else:
            shard = 'recovered' if view['shard_collected'] else f'at column {room.shard}'
            details = f"Optical console at column {room.bridges[0].motor}. Memory shard {shard}."
        deck = 'extended' if view['bridge_powered'] else 'retracted'
        positions = ', '.join(f"{name} at column {min(12, max(0, (robot['x'] + TILE // 2) // TILE))}"
                              for name, robot in view['robots'].items())
        description = f'{positions}. Bridge {deck}. {details}'
        if self._has_illustration(role):
            exit_state = 'unlocked' if view['exit_unlocked'] else 'locked'
            height = f"{view['robots'][role]['y'] / TILE:.8f}".rstrip('0').rstrip('.')
            description += f' Exit {exit_state}. {role} height {height} tiles relative to the deck.'
        self._sample_descriptions[role, window] = description

    def _has_illustration(self, role):
        return role in ROLES

    def feed_description(self, role, window):
        description = self._sample_descriptions.get((role, window))
        return f'{role} sensor, window {window}. {description}' if description else ''

    def illustrated_feed_description(self, role, window):
        return self.feed_description(role, window) if self._has_illustration(role) else ''

    def feed(self, role, window):
        return self.journal.feed(role, window)

    def illustrated_feed(self, role, window):
        return self.feed(role, window) if self._has_illustration(role) else None

    def status(self):
        return {'mode': self.mode, 'room_version': self.room_version, 'status': 'ended' if self._done.is_set() else
                'running' if self._thread else 'idle', 'run_id': self.journal.run_id,
                'window_policy': self.window_policy.value,
                'window_ticks': 1 if self.mode == 'baseline' else self.settings.window_ticks,
                'action_points': 0 if self.mode == 'baseline' else self.settings.action_points, **self.motion_limits}

    def submit(self, data):
        if self.mode != 'manual':
            return {'ok': False, 'error': 'Manual input is available in a manual run.'}
        return self._controls.submit(data)

    @property
    def planning_speech_supported(self):
        return self.mode in {'reactive', 'two-route', 'test'} and self.settings.clock_mode == 'freeze'

    def start(self, *, speech_viewer=None):
        with self._start_lock:
            if self._thread is not None or self._closing.is_set():
                return False
            if self.planning_speech_supported:
                self._speech_viewer = speech_viewer
            self._thread = Thread(target=self._worker, name='parallax-match', daemon=True)
            self._thread.start()
            return True

    def planning_speech(self, viewer, *, seq=None, started=False, played=False):
        with self._speech_lock:
            if not self._speech_viewer or self._speech_viewer != viewer:
                return False
            if seq is None:
                self._speech_viewer = None
                return True
            if not self._speech_pending or seq != min(self._speech_pending):
                return False
            now = time.monotonic()
            if started:
                deadline = now + PLANNING_SPEECH_PLAYBACK_SECONDS
                if self._speech_playback or now >= self._speech_deadline or deadline > self._speech_move_by:
                    return False
                self._speech_playback = (seq, deadline)
                return True
            if self._speech_playback:
                playing_seq, deadline = self._speech_playback
                if seq != playing_seq or now >= deadline:
                    return False
                self._speech_playback = None
            elif played or now >= self._speech_deadline:
                return False
            self._speech_pending.remove(seq)
            if played:
                self._speech_played += 1
            else:
                self._speech_skipped += 1
            return True

    async def _wait_for_planning_speech(self):
        while True:
            with self._speech_lock:
                if self._speech_deadline is None:
                    return
                # A line already admitted to playback keeps its own deadline.
                speech_deadline = self._speech_playback[1] if self._speech_playback else self._speech_deadline
                remaining = min(self._speech_move_by, speech_deadline) - time.monotonic()
                if not self._speech_pending or not self._speech_viewer or remaining <= 0:
                    reason = 'completed'
                    if not self._speech_viewer:
                        reason = 'released'
                    elif self._speech_pending:
                        reason = 'timeout'
                        self._speech_viewer = None
                    played, skipped, outstanding = self._speech_played, self._speech_skipped, len(self._speech_pending)
                    self._speech_pending.clear()
                    self._speech_deadline = None
                    self._speech_playback = None
                    self._speech_played = self._speech_skipped = 0
                    break
            await asyncio.sleep(min(remaining, .025))
        self.journal.private('planning_speech', reason=reason, played=played, skipped=skipped,
                             outstanding=outstanding)

    def wait(self):
        self._done.wait()
        return self.result.copy()

    def close(self):
        self._closing.set()
        with self._start_lock:
            loop, task, worker = self._loop, self._task, self._thread
        if loop and task and not self._done.is_set():
            with suppress(RuntimeError):
                loop.call_soon_threadsafe(task.cancel)
        if worker:
            worker.join(timeout=self.settings.cleanup_seconds)

    def _worker(self):
        try:
            asyncio.run(self._run())
        finally:
            self._done.set()

    def _write_result(self):
        path = self.journal.out / 'result.json'
        temporary = path.with_suffix('.tmp')
        temporary.write_text(json.dumps(self.result, indent=2), encoding='utf-8')
        temporary.replace(path)

    async def _run(self):
        self._started_at = time.monotonic()
        deadline = self._started_at + self.settings.wall_seconds
        if self._outer_deadline is not None:
            deadline = min(deadline, self._outer_deadline)
        # Preserve a full movement window before the overall wall-clock limit.
        self._speech_move_by = deadline - self.settings.window_ticks / self.settings.tick_rate
        with self._start_lock:
            self._loop, self._task = asyncio.get_running_loop(), asyncio.current_task()
        reason, completed = 'internal_error', False
        try:
            if self._closing.is_set():
                raise asyncio.CancelledError
            if self._started_at >= deadline:
                raise CoordinationStop('time_limit')
            if self.mode == 'baseline':
                from .baseline import run_baseline
                reason, completed = await run_baseline(self, self.settings, paced=self.paced)
            else:
                reason = await self._play_physics(deadline)
                completed = self.world.completed
        except CoordinationStop as exc:
            reason = exc.reason
            completed = self.world.completed
        except asyncio.CancelledError:
            reason = 'cancelled'
        except OSError:
            reason = 'local_error'
        except Exception as exc:
            # Untrusted provider details and exceptional text never enter the UI.
            try:
                self.journal.private('host_failure', error_type=type(exc).__name__)
            except (OSError, RuntimeError):
                pass
        finally:
            self._controls.close()
            final_view = self._durable_view if self.mode != 'baseline' else self._latest_view
            if self.mode != 'baseline':
                completed = final_view['completed']
            self.result = {'run_id': self.journal.run_id, 'stop_reason': reason,
                           'completed': completed, 'tick': self.journal.tick,
                           'window': self.journal.window, 'mode': self.mode}
            try:
                if self.mode != 'baseline':
                    self.journal.finish(reason)
                if self._budget is not None:
                    self.journal.private('budget', summary=self._budget.summary())
                self._write_result()
                # Journal.emit attaches the identity after validating reserved fields.
                self.emit('result', world=final_view, **{k: v for k, v in self.result.items() if k != 'run_id'})
            except (OSError, RuntimeError):
                self.result.update(stop_reason='local_error', simulation_stop=reason, recording_error=True)
                with suppress(OSError):
                    self._write_result()

    async def _play_physics(self, deadline):
        delays = (0.15, 0.85, 0.45) if self.paced else (0., 0., 0.)
        if self.mode == 'relay-test':
            agents = relay_rehearsal_agents(self.profile)
        elif self.profile:
            agents = make_live_agents(self.profile)
        elif self.trial:
            agents = {
                role: two_route.TrialAgent(
                    role, first_callout_delay=self.trial.first_callout_delay,
                    missing_callout=self.trial.missing_callout,
                    suppress_callout=self.trial.suppress_callout, paced=self.paced,
                    follow_flux=self.trial.follow_flux and role != 'FLUX',
                    stop_flux_at_fork=self.trial.stop_flux_at_fork and role == 'FLUX',
                    **({'travel_vote': self.trial.travel_vote} if self.trial.travel_vote else {}),
                    **({'travel_checkpoints': True} if self.trial.travel_checkpoints else {}))
                for role in ROLES
            }
        elif self.mode == 'test':
            from .fixture_transport import fixture_agents, historical_delays
            if self.latency == 'historical':
                delays = historical_delays(scale=1.0)
            agents = fixture_agents(self.settings, delays)
        else:
            agents = {role: ReactiveAgent(role, delay_seconds=delay) for role, delay in zip(ROLES, delays)}
            if self.mode == 'manual':
                agents = {r: ManualAgent(agent, self._controls) for r, agent in agents.items()}
        phases = FULL_PHASES if self.settings.communication_rounds == 2 else REDUCED_PHASES
        coordinator = Coordinator(agents, self.settings, self.profile.rates if self.profile else {},
                                  self.emit, phases=phases, run_id=self.journal.run_id,
                                  discussion=self.discussion, compact=self.compact,
                                  measure_requests=self.comparison_arm is not None)
        self._budget = coordinator.budget
        try:
            for window in range(1, self.settings.max_windows + 1):
                if time.monotonic() >= deadline:
                    raise CoordinationStop('time_limit')
                self.window = window
                sample_tick = self.world.tick
                observations = self._sample(window)
                for role, sample in observations.items():
                    self.store_feed(role, window, sample.image_png)
                    self.journal.private('role_observation', role=role, sample_window=window, hud=sample.hud,
                                         image_sha256=hashlib.sha256(sample.image_png).hexdigest())
                    self.emit('observation', role=role, window=window, tick=self.world.tick)
                programs, _ = await self._coordinate(coordinator, observations, window, deadline)
                await self._wait_for_planning_speech()
                self.journal.private('private_notes', notes=coordinator.notes)
                if self.world.momentum:
                    # Empty after coordination means no accepted plan. Explicit waits
                    # and the continuous clock's neutral steps do not take this path.
                    programs = {role: plan or [dict(kind='AUTO_BRAKE')] for role, plan in programs.items()}
                settlement = (Settlement(self.window_policy, self.world, programs)
                              if self.window_policy is Policy.SHORT else None)
                started_at = time.monotonic()
                largest_lag = 0.
                for offset in range(self.settings.window_ticks):
                    due = started_at + offset / self.settings.tick_rate
                    if self.paced:
                        await asyncio.sleep(max(0, due - time.monotonic()))
                        largest_lag = max(largest_lag, time.monotonic() - due)
                    if time.monotonic() >= deadline:
                        raise CoordinationStop('time_limit')
                    release = coordinator.dispositions if offset == 0 else None
                    events = self._step(programs, offset, release=release, sample_tick=sample_tick)
                    if self.world.completed or (settlement and settlement.ready(self.world, events)):
                        break
                finish = ('victory' if self.world.completed else
                          'limit' if offset + 1 == self.settings.window_ticks else 'settled')
                self.emit('checkpoint', window=window, tick=self.world.tick, world=self.world.snapshot(),
                          action_ticks=offset + 1, finish=finish)
                self.journal.private('pacing', period='action', max_lag_seconds=largest_lag, finish=finish,
                                     ticks=offset + 1, seconds=time.monotonic() - started_at)
                if self.world.completed:
                    return 'checkpoint'
            return 'window_limit'
        finally:
            cleanup_deadline = time.monotonic() + self.settings.cleanup_seconds
            drained = await coordinator.close(timeout=self.settings.cleanup_seconds)
            closers = [asyncio.create_task(agent.close()) for agent in agents.values()]
            done, pending = await asyncio.wait(closers, timeout=max(0, cleanup_deadline - time.monotonic()))
            for task in pending:
                task.cancel()
            for task in done:
                if not task.cancelled():
                    task.exception()
            self.journal.private('cleanup', attempts_drained=drained, clients_outstanding=len(pending))

    def _sample(self, window):
        if self.two_route:
            limits = self.settings if self.profile or self.discussion or self.settings.momentum else None
            return {role: two_route.observe(self.world, role, window,
                                            settings=limits,
                                            consequences=self._feedback[role],
                                            travel_checkpoints=bool(self.trial and self.trial.travel_checkpoints))
                    for role in ROLES}
        return {role: observe(self.world, role, window, self.settings, consequences=self._feedback[role])
                for role in ROLES}

    async def _coordinate(self, coordinator, observations, window, deadline):
        if self.settings.clock_mode == 'freeze':
            options = {}
            if self.discussion:
                # Use the public geometry, poses, resources and current objective.
                bank = FAR_BANK
                target = EXIT_X if self.world.exit_unlocked else None
                if self.two_route and self.world.powered_route:
                    bank = self.world.routes[self.world.powered_route].bank
                    target = self.world.travel_target()
                options['travel'] = public_travel(actors(self.world), bank, target,
                                                  self.world.energy, self.world.coolant)
            if self.comparison_arm is None and self.room_version != two_route.RELAY_ROOM_VERSION:
                return await coordinator.coordinate(observations, window, deadline, **options)
            started = time.monotonic()
            try:
                result = await coordinator.coordinate(observations, window, deadline, **options)
            except (CoordinationStop, asyncio.CancelledError):
                self.journal.private('decision_pause', window=window, completed=False,
                                     seconds=time.monotonic() - started)
                raise
            self.journal.private('decision_pause', window=window, completed=True,
                                 seconds=time.monotonic() - started)
            return result
        intake = asyncio.create_task(coordinator.coordinate(observations, window, deadline))
        neutral = {role: [] for role in ROLES}
        period = 1 / self.settings.tick_rate
        next_tick = time.monotonic() + period
        initial_tick = self.world.tick
        largest_lag = 0.
        try:
            closed_at = None
            while True:
                if closed_at is None:
                    await asyncio.wait({intake}, timeout=max(0., next_tick - time.monotonic()))
                    if intake.done():
                        intake.result()  # A fatal or cancelled phase cannot release controls.
                        closed_at = time.monotonic()
                horizon = closed_at if closed_at is not None else time.monotonic()
                if time.monotonic() >= deadline:
                    raise CoordinationStop('time_limit')
                for _ in range(4):
                    if next_tick > horizon:
                        break
                    largest_lag = max(largest_lag, time.monotonic() - next_tick)
                    self._step(neutral, 0)
                    next_tick += period
                    if self.world.completed:
                        raise CoordinationStop('checkpoint')
                if closed_at is not None and next_tick > closed_at:
                    break
                await asyncio.sleep(0)
            return await intake
        finally:
            if not intake.done():
                intake.cancel()
                with suppress(asyncio.CancelledError, CoordinationStop):
                    await intake
            self.journal.private('pacing', period='discussion', max_lag_seconds=largest_lag,
                                 ticks=self.world.tick - initial_tick)

    def _step(self, programs, offset, *, release=None, sample_tick=None):
        previous = self._durable_view['robots'] if self.world.momentum else None
        consequences = step(self.world, programs, offset)
        self.journal.record_tick(self.world, programs, offset)
        self._durable_view = self.world.snapshot()
        tick = self.world.tick
        if release is not None:
            fallback = [r for r, plan in programs.items() if plan and plan[0]['kind'] == 'AUTO_BRAKE']
            self.emit('window_started', window=self.window, tick=tick, start_tick=tick,
                      plans={r: [] if r in fallback else plan for r, plan in programs.items()},
                      **({'automatic_braking': fallback} if fallback else {}), dispositions=release,
                      starts={r: tick for r in ROLES}, sources={r: self._source(r) for r in ROLES},
                      sample_tick=sample_tick, observation_age_ticks=tick - 1 - sample_tick)
        changed = self.world.momentum and any(
            (robot.motion, robot.facing) != (previous[r].get('motion'), previous[r]['facing'])
            for r, robot in self.world.robots.items())
        if release is not None or consequences or changed or tick % 3 == 0:
            self.emit('state', window=self.window, tick=tick, world=self._durable_view)
        for consequence in consequences:
            if consequence.get('role') in self._feedback:
                feedback = {k: v for k, v in consequence.items() if k not in ('impact', 'motion')}
                self._feedback[consequence['role']].append(feedback)
            payload = dict(consequence)
            event_kind = payload.pop('kind')
            self.emit('consequence', window=self.window, event_kind=event_kind, **payload)
        return consequences
