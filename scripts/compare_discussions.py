"""Compare offline discussion policies with matched historical phase timing projections."""

import argparse
from decimal import Decimal
import hashlib
import json
import math
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from parallax_relay.protocol import ROLES
from parallax_relay.realtime.coordination import REDUCED_PHASES
from parallax_relay.realtime.journal import replay
from parallax_relay.realtime.session import Session
from parallax_relay.realtime.settings import Settings, TWO_ROUTE_PROFILE, load_profile
from parallax_relay.realtime.two_route import MISSED_BROADCAST_WINDOW, ROOM_VERSION, Trial


ARMS = [('every', False), ('every', True), ('unanimous', False),
        ('public-state', False), ('unanimous', True), ('public-state', True)]
SPAN = 'raised-span-physics-v1'


def rows(folder, name):
    return [json.loads(line) for line in (folder / (name + '.jsonl')).read_bytes().splitlines()]


def require(check, message):
    if not check:
        raise ValueError(message)


def seconds(number):
    require(type(number) in (float, int) and math.isfinite(number) and number >= 0, 'Invalid duration')
    return number


def historical(folder, room):
    verified = replay(folder)
    events, private = rows(folder, 'events'), rows(folder, 'private')
    config, = [r['data'] for r in private if r['kind'] == 'configuration']
    profile = load_profile(TWO_ROUTE_PROFILE if room == ROOM_VERSION else 'dev-bridge-hydrogen-v2')
    sources = {r: dict(source='live_model', provider=p.provider, model=p.model,
                       **({'thinking_level': p.thinking_level} if p.thinking_level else {}))
               for r, p in profile.players.items()}
    end = events[-1]
    # Early Raised Span match events predate the explicit room_version field.
    match_room = events[0].get('room_version', SPAN if events[0]['room'] == 'Raised Span' else None)
    require(verified['identity_status'] == 'bound' and verified['reason'] == 'checkpoint'
            and verified['state']['completed'] and end['kind'] == 'result'
            and verified['state'] == end['world'] and end['mode'] == 'live'
            and all(r['run_id'] == verified['run_id'] for r in events + private)
            and config['room_version'] == room
            and match_room == room
            and config['players'] == sources == events[0]['sources']
            and Settings.model_validate(config['settings']) == profile.settings,
            'Expected a verified successful live trace for the matching room and roster')
    phases = [r for r in events if r['kind'] == 'phase_closed']
    attempts = [r['data'] for r in private if r['kind'] == 'attempt']
    expected = [(w, p) for w in range(1, end['window'] + 1) for p in REDUCED_PHASES]
    slots = {(r['window'], r['phase'], r['role']): r for r in attempts}
    require(expected and [(r['window'], r['phase']) for r in phases] == expected
            and set(slots) == {(w, p, role) for w, p in expected for role in ROLES}
            and len(attempts) == len(slots)
            and all(a['request_run_id'] == verified['run_id'] and a['status'] == 'ok'
                    and a['attempt'] == 1 and a['settlement_basis'] == 'complete_usage' for a in attempts),
            'Expected complete successful one-attempt phases')
    timings = []
    for phase in phases:
        w, p = phase['window'], phase['phase']
        elapsed = seconds(phase['elapsed_seconds'])
        require(phase['status'] == 'ok' and phase['statuses'] == dict.fromkeys(ROLES, 'ok')
                and 0 < elapsed <= profile.settings.phase_timeout_seconds, 'Invalid phase')
        latency = {r: seconds(slots[w, p, r]['latency_seconds']) for r in ROLES}
        idle = {r: seconds(phase['barrier_idle_seconds'][r]) for r in ROLES}
        require(all(latency[r] + idle[r] <= elapsed + 0.001 for r in ROLES), 'Invalid barrier timing')
        timings.append(dict(window=w, phase=p, elapsed=elapsed, latency=latency, idle=idle))
    return dict(run_id=verified['run_id'], room=room, roster=sources, contract=config['contract']['version'],
                wall_seconds=seconds(end['wall_seconds']), action_seconds=verified['ticks'] / 60,
                phases=timings, calls=len(attempts),
                tokens={k: sum(a['usage'][k] for a in attempts) for k in ('input_tokens', 'output_tokens')},
                estimated_usd=str(sum(Decimal(a['settled_amount_usd_decimal']) for a in attempts)),
                **project(timings, expected))


def project(timings, schedule):
    # Repeat the same recorded window for every arm, even when one broadcast is absent.
    samples = {(r['window'], r['phase']): r['elapsed'] for r in timings}
    count = len(timings) // 2
    pauses = {}
    commit = 0
    for window, phase in schedule:
        duration = samples[1 + (window - 1) % count, phase]
        pauses[window] = pauses.get(window, 0) + duration
        if phase == 'commit':
            commit += duration
    total = sum(pauses.values())
    return dict(pause_seconds=list(pauses.values()), thinking_seconds=round(total, 4),
                average_pause_seconds=round(total / len(pauses), 4), commitment_seconds=round(commit, 4),
                hypothetical_seconds_by_commit_percent_faster={
                    str(pct): round(total - commit * pct / 100, 4) for pct in (10, 20, 30, 40)})


def simulate(folder, trial, policy, compact):
    windows = 7 if not trial else 10 if trial.extended_walk else 5
    settings = Settings(max_windows=windows, max_calls=windows * 6, communication_rounds=1,
                        max_estimated_cost_usd=None)
    session = Session(folder, 'two-route' if trial else 'reactive', settings, paced=False,
                      trial=trial, adaptive=True, discussion=policy, compact=compact)
    try:
        require(session.start(), 'Could not start fixture')
        result = session.wait()
    finally:
        session.close()
    verified = replay(folder)
    events = rows(folder, 'events')
    private = rows(folder, 'private')
    decisions = [e for e in events if e['kind'] == 'discussion']
    starts = [e for e in events if e['kind'] == 'window_started']
    schedule = [(e['window'], e['phase']) for e in events if e['kind'] == 'phase_closed']
    sizes = [r['data'] for r in private if r['kind'] == 'request_size']
    attempts = [r['data'] for r in private if r['kind'] == 'attempt']
    failures = [(a['window'], a['phase'], a['role'], a['status']) for a in attempts if a['status'] != 'ok']
    expected_failures = ([(MISSED_BROADCAST_WINDOW, 'broadcast', 'FLUX', 'timeout')]
                         if trial and trial.travel_checkpoints else [])
    budget, = [r['data']['summary'] for r in private if r['kind'] == 'budget']
    require(budget['calls_started'] == budget['calls_reserved_total'] == len(attempts)
            and budget['reserved_calls'] == 0, 'Unexpected phase reservation')
    require(verified['run_id'] == result['run_id'] and verified['reason'] == result['stop_reason']
            and result['completed'] and verified['state'] == events[-1]['world']
            and len(starts) == len(decisions) == result['window']
            and all(s['starts'] == dict.fromkeys(ROLES, s['sample_tick'] + 1) for s in starts)
            and failures == expected_failures
            and len(sizes) == len(attempts) == 3 * len(schedule)
            and schedule == [(d['window'], phase) for d in decisions
                             for phase in (('commit',) if d['skipped'] else REDUCED_PHASES)],
            'Incomplete or unsynchronized fixture')
    feeds = {}
    for row in private:
        if row['kind'] == 'role_observation':
            data = row['data']
            key = data['role'], data['sample_window']
            png = session.feed(*key)
            require(data['hud']['sensor_format'].startswith('illustrated-')
                    and hashlib.sha256(png).hexdigest() == data['image_sha256'], 'Invalid feed')
            feeds[key] = (data['image_sha256'], data['hud'])
    require(len(feeds) == 3 * len(starts), 'Missing role input')
    effects = [(r['tick'], r['event_kind'], r.get('role')) for r in events if r['kind'] == 'consequence']
    milestones = [(tick, kind) for tick, kind, _ in effects
                  if kind in ('vented', 'rerouted', 'shard_collected', 'completed')]
    require([kind for _, kind in milestones] == ['vented', 'rerouted', 'shard_collected', 'completed']
            and milestones[0][0] == milestones[1][0], 'Missing synchronized interaction')
    plans = [(r['sample_tick'], r['plans']) for r in starts]
    metrics = dict(policy=policy, compact=compact, windows=len(starts), calls=len(attempts),
                   reasons=[d['reason'] for d in decisions], milestones={kind: tick for tick, kind in milestones},
                   skipped=[d['window'] for d in decisions if d['skipped']],
                   ticks=verified['ticks'], gameplay_seconds=verified['ticks'] / settings.tick_rate,
                   prompt_bytes=sum(s['prompt_bytes'] for s in sizes),
                   png_bytes=sum(s['png_bytes'] for s in sizes), completed=True)
    return metrics, schedule, (feeds, effects, plans, verified['state'])


def compare(out, span, routes):
    traces = {SPAN: historical(span, SPAN), ROOM_VERSION: historical(routes, ROOM_VERSION)}
    scenarios = {'span': None, 'left': Trial('left', 0), 'right': Trial('right', 0),
                 'delayed': Trial('right', 0.25),
                 'silent-recovery': Trial('right', 0, suppress_callout=True, follow_flux=True,
                                          missing_callout='hold-one-window'),
                 'agree': Trial('left', 0, travel_vote='continue'),
                 'neutral': Trial('right', 0, travel_vote='neutral'),
                 'veto': Trial('right', 0, travel_vote='regroup')}
    out.mkdir(parents=True, exist_ok=False)
    report = dict(historical=traces, scenarios={},
                  method='Matched offline fixtures. Repeat historical phase durations by window within room. '
                         'No model calls. No assumed compact-context speedup. Delays test behavior only.')
    for scenario, trial in scenarios.items():
        table = report['scenarios'][scenario] = {}
        timing = traces[ROOM_VERSION if trial else SPAN]['phases']
        for arm, (policy, compact) in zip('ABCDEF', ARMS):
            metrics, schedule, evidence = simulate(out / scenario / arm, trial, policy, compact)
            if arm == 'A':
                baseline = evidence
            require(evidence == baseline, f'{scenario} {arm} diverged from full discussion')
            projected = project(timing, schedule)
            if arm == 'A':
                baseline_seconds = projected['thinking_seconds']
            saved = baseline_seconds - projected['thinking_seconds']
            require(saved >= 0 and (not metrics['skipped'] or saved > 0), 'Unexpected timing regression')
            table[arm] = dict(**metrics, **projected, saved_seconds=round(saved, 4),
                              saved_percent=round(100 * saved / baseline_seconds, 2))
        print(scenario, [(arm, r['calls'], r['prompt_bytes'], r['thinking_seconds'])
                         for arm, r in table.items()], flush=True)
    target = out / 'comparison.json'
    target.write_text(json.dumps(report, indent=2, allow_nan=False), encoding='utf8')
    require(json.loads(target.read_bytes()) == report, 'Comparison readback failed')
    print(target)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ('out', 'span', 'routes'):
        parser.add_argument('--' + flag, required=True, type=Path)
    compare(**vars(parser.parse_args()))
