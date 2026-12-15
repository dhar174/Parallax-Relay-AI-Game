"""Replay one successful two-route match under fixed or adaptive action windows, offline."""

import argparse
import asyncio
from collections import Counter
from copy import deepcopy
from dataclasses import dataclass
import json
import math
from pathlib import Path
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from parallax_relay.protocol import ModelReply, ROLES, Usage
from parallax_relay.realtime import physics, two_route
from parallax_relay.realtime.coordination import Coordinator, REDUCED_PHASES
from parallax_relay.realtime.journal import Journal, replay
from parallax_relay.realtime.pacing import Policy, Settlement
from parallax_relay.realtime.settings import Settings
from parallax_relay.realtime.wire import validate_actions


WINDOWS = (120, 180, 240)
INTERACTIONS = {'vented', 'rerouted', 'shard_collected'}


@dataclass
class Trace:
    run_id: str
    room: dict
    settings: Settings
    delays: dict
    messages: dict
    plans: dict
    hashes: list
    phase_seconds: float
    wall_seconds: float
    phases: dict


def load_trace(source: Path) -> Trace:
    """Accept only complete, successful one-attempt schedules with frozen discussion."""
    verified = replay(source)
    if verified['identity_status'] != 'bound' or verified['reason'] != 'checkpoint' or not verified['state']['completed']:
        raise ValueError('Expected a verified checkpoint')

    def rows(name):
        return [json.loads(line) for line in (source / name).read_bytes().splitlines()]

    sim = rows('simulation.jsonl')
    events = rows('events.jsonl')
    private = rows('private.jsonl')
    config, = [row['data'] for row in private if row['kind'] == 'configuration']
    settings = Settings.model_validate(config['settings'])
    room = sim[0].get('room', {})
    if (room.get('version') != two_route.ROOM_VERSION or config['room_version'] != two_route.ROOM_VERSION
            or (settings.window_ticks, settings.action_points, settings.max_commands) != (120, 8, 4)
            or settings.clock_mode != 'freeze' or settings.communication_rounds != 1 or settings.max_attempts != 1
            or any(e['run_id'] != verified['run_id'] for e in events)
            or events[-1]['kind'] != 'result' or events[-1]['world'] != verified['state']):
        raise ValueError('Incompatible two-route trace')

    # Recover programs from the hash-checked input schedule, including repeated
    # programs omitted by the journal. Never infer an action from dialogue.
    plans = {}
    for row in sim[1:-1]:
        window, offset = divmod(row['tick'] - 1, settings.window_ticks)
        if row['offset'] != offset or (offset and 'programs' in row):
            raise ValueError('Unexpected window schedule')
        if offset == 0:
            actions = row.get('programs', plans.get(window))
            for role in ROLES:
                validate_actions(actions[role], settings)
            plans[window + 1] = actions

    delays, messages, phases = {}, {}, {}
    expected = {(w, p, r) for w in plans for p in REDUCED_PHASES for r in ROLES}
    for row in private:
        if row['kind'] != 'attempt':
            continue
        data = row['data']
        key = data['window'], data['phase'], data['role']
        delay = data['latency_seconds']
        if (key not in expected or key in delays or data['status'] != 'ok' or data['attempt'] != 1
                or data['sample_tick'] != (key[0] - 1) * settings.window_ticks
                or type(delay) not in (int, float) or not 0 <= delay < settings.phase_timeout_seconds):
            raise ValueError('Invalid or duplicate measured attempt')
        delays[key] = delay
    if delays.keys() != expected:
        raise ValueError('Incomplete measured attempts')
    for event in events:
        if event['kind'] == 'dialogue':
            key = event['window'], event['role']
            if event['phase'] != 'broadcast' or key in messages:
                raise ValueError('Unexpected dialogue')
            messages[key] = event['text']
        if event['kind'] == 'phase_closed':
            key = event['window'], event['phase']
            seconds = event['elapsed_seconds']
            if (key in phases or event['status'] != 'ok' or not math.isfinite(seconds)
                    or seconds < max(delays[(*key, role)] for role in ROLES)):
                raise ValueError('Invalid phase timing')
            phases[key] = seconds
    if phases.keys() != {(w, p) for w in plans for p in REDUCED_PHASES}:
        raise ValueError('Incomplete phase timings')
    return Trace(verified['run_id'], room, settings, delays, messages, plans,
                 [r['state_hash'] for r in sim[1:-1]], sum(phases.values()), events[-1]['wall_seconds'], phases)


class RecordedPlayer:
    """Reissue only this slot's released speech and commands, with fresh IDs."""

    def __init__(self, trace, role, paced):
        self.role = role
        self.responses = {}
        for w, plans in trace.plans.items():
            for phase in REDUCED_PHASES:
                payload = (dict(actions=plans[role], notes='') if phase == 'commit'
                           else dict(message=trace.messages.get((w, role), '')))
                self.responses[w, phase] = trace.delays[w, phase, role] if paced else 0, payload

    async def respond(self, request):
        if request.role != self.role:
            raise ValueError('Wrong replay slot')
        delay, payload = self.responses[request.window, request.phase]
        await asyncio.sleep(delay)
        body = dict(request_id=request.request_id, window=request.window, **payload)
        return ModelReply(json.dumps(body), Usage(0, 0))


def verify_padding(world, plans, length, limit):
    """Independently finish the original window and reject any omitted state change or event."""
    shadow = deepcopy(world)
    expected = world.replay_state()
    expected.pop('tick')
    for offset in range(length, limit):
        events = physics.step(shadow, plans, offset)
        state = shadow.replay_state()
        state.pop('tick')
        if events or state != expected:
            raise ValueError(f'Unsafe early finish at tick {world.tick}, change at offset {offset}')


def phase_analysis(trace):
    rows = []
    for (window, phase), seconds in trace.phases.items():
        times = {role: trace.delays[window, phase, role] for role in ROLES}
        slowest = max(times, key=times.get)
        rows.append(dict(window=window, phase=phase, seconds=seconds, slowest=slowest,
                         attempt_seconds=times, barrier_overhead=round(seconds - times[slowest], 6),
                         wait_for_slowest={r: round(times[slowest] - t, 6) for r, t in times.items()}))
    return rows


async def run_case(trace, ticks, out, *, paced=True, policy=Policy.FIXED):
    if policy != Policy.FIXED and ticks != trace.settings.window_ticks:
        raise ValueError('Adaptive policies require the recorded limit')
    settings = Settings.model_validate({**trace.settings.model_dump(), 'window_ticks': ticks,
                                        'max_estimated_cost_usd': None})
    journal = Journal(out)
    world = two_route.initial_world(trace.room['viable_route'])
    journal.record_initial(world, room=trace.room)
    journal.private('configuration', source='offline_timing_replay', original_run_id=trace.run_id,
                    settings=settings.model_dump(), room_version=two_route.ROOM_VERSION, paced=paced,
                    policy=policy.value)
    agents = {role: RecordedPlayer(trace, role, paced) for role in ROLES}
    host = Coordinator(agents, settings, {}, journal.private, phases=REDUCED_PHASES, run_id=journal.run_id)
    windows = []
    interactions = Counter()
    checks = []
    started = time.monotonic()
    try:
        for w, expected in trace.plans.items():
            observations = {r: two_route.observe(world, r, w, settings=settings) for r in ROLES}
            plans, _ = await host.coordinate(observations, w, started + settings.wall_seconds)
            if plans != expected or host.dispositions != dict.fromkeys(ROLES, 'ok'):
                raise ValueError('Programs changed during replay')
            start = world.tick + 1
            moving = active = last_active = 0
            settlement = Settlement(policy, world, plans)
            origin = time.monotonic()
            for offset in range(ticks):
                if paced:
                    await asyncio.sleep(max(0, origin + offset / settings.tick_rate - time.monotonic()))
                before = [(bot.x, bot.y) for bot in world.robots.values()]
                consequences = physics.step(world, plans, offset)
                journal.record_tick(world, plans, offset)
                moved = before != [(bot.x, bot.y) for bot in world.robots.values()]
                moving += moved
                if moved or any(event['kind'] in INTERACTIONS for event in consequences):
                    active += 1
                    last_active = offset + 1
                interactions.update(e['kind'] for e in consequences
                                    if e['kind'] in INTERACTIONS or e['kind'] == 'blocked')
                if world.completed or settlement.ready(world, consequences):
                    break
            length = world.tick - start + 1
            finish = 'victory' if world.completed else 'limit' if length == ticks else 'settled'
            if finish == 'settled':
                checks.append((deepcopy(world), plans, length))
            windows.append(dict(start_tick=start, ticks=length, finish=finish, explicit_ticks=settlement.end,
                                moving_ticks=moving, active_ticks=active,
                                idle_ticks=length - active, trailing_idle_ticks=length - last_active))
            if world.completed:
                break
        elapsed = time.monotonic() - started
    finally:
        await host.close()
    if len(host.attempts) != len(trace.delays) or any(a['status'] != 'ok' for a in host.attempts):
        raise ValueError('Incomplete timing replay')
    reason = 'checkpoint' if world.completed else 'trace_exhausted'
    journal.finish(reason)
    verified = replay(out)
    if verified['identity_status'] != 'bound' or verified['state'] != world.snapshot():
        raise ValueError('Offline replay mismatch')
    for checkpoint, plans, length in checks:
        verify_padding(checkpoint, plans, length, ticks)
    if policy == Policy.FIXED and ticks == trace.settings.window_ticks:
        rows = (out / 'simulation.jsonl').read_bytes().splitlines()
        if [json.loads(row)['state_hash'] for row in rows[1:-1]] != trace.hashes:
            raise ValueError('Baseline diverged from the source recording')
    active = sum(w['active_ticks'] for w in windows)
    errors = [abs(a['latency_seconds'] - trace.delays[a['window'], a['phase'], a['role']])
              for a in host.attempts]
    return dict(policy=policy.value, window_ticks=ticks, windows=windows, stop=reason,
                ticks=world.tick, active_ticks=active, active_percent=round(100 * active / world.tick, 2),
                moving_ticks=sum(w['moving_ticks'] for w in windows), decisions=len(windows),
                verified_skipped_ticks=sum(ticks - length for _, _, length in checks),
                interactions=dict(interactions), blocked=interactions['blocked'],
                max_delay_error_seconds=round(max(errors), 6) if paced else None,
                idle_ticks=world.tick - active, attempts=len(host.attempts), replay_id=verified['run_id'],
                phase_seconds=[round(p['elapsed_seconds'], 4) for p in host.phase_records],
                elapsed_seconds=round(elapsed, 4) if paced else None,
                fixed_phase_seconds_plus_physics=round(trace.phase_seconds + world.tick / settings.tick_rate, 4))


async def compare(source, out, *, adaptive=False, paced=True):
    trace = load_trace(source)
    out.mkdir(parents=True, exist_ok=False)
    results = []
    cases = ([(trace.settings.window_ticks, p, p.value) for p in Policy] if adaptive else
             [(ticks, Policy.FIXED, str(ticks)) for ticks in WINDOWS])
    for ticks, policy, name in cases:
        case = await run_case(trace, ticks, out / name, paced=paced, policy=policy)
        if adaptive:
            baseline = results[0] if results else case
            fields = ('stop', 'decisions', 'attempts', 'active_ticks', 'moving_ticks', 'interactions')
            if (any(case[k] != baseline[k] for k in fields)
                    or case['ticks'] + case['verified_skipped_ticks'] != baseline['ticks']):
                raise ValueError('Adaptive schedule changed the outcome')
            case['saved_seconds'] = round(case['verified_skipped_ticks'] / trace.settings.tick_rate, 4)
        print(json.dumps(case), flush=True)
        results.append(case)
    summary = dict(source_run_id=trace.run_id, source_wall_seconds=trace.wall_seconds,
                   source_phase_seconds=trace.phase_seconds, source_phases=phase_analysis(trace),
                   paced=paced, cases=results)
    with (out / 'summary.json').open('x', encoding='utf-8') as stream:
        json.dump(summary, stream, allow_nan=False, indent=2)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='Local verified two-route checkpoint directory')
    parser.add_argument('--out', type=Path, required=True, help='Fresh local comparison directory')
    parser.add_argument('--adaptive', action='store_true',
                        help='Compare fixed, immediate, six and twelve settled ticks at the recorded limit')
    args = parser.parse_args()
    asyncio.run(compare(args.source, args.out, adaptive=args.adaptive))
