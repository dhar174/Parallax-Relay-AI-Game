"""Read and compare one recording per bounded Two Route latency arm."""

import argparse
import json
import math
from pathlib import Path
import sys
from uuid import UUID

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from parallax_relay.protocol import ROLES
from parallax_relay.realtime.coordination import REDUCED_PHASES
from parallax_relay.realtime.discussion import POLICIES
from parallax_relay.realtime.two_route import RELAY_ROOM_VERSIONS
from parallax_relay.realtime.journal import VERSION, replay
from parallax_relay.realtime.pacing import Policy
from parallax_relay.realtime.settings import COMPARISON_ARMS, RELAY_PROFILE, TWO_ROUTE_PROFILE

MATCH_FIELDS = ('room_version', 'two_route', 'source', 'players', 'rates',
                'contract', 'player_feed', 'settings')
MILESTONES = ('vented', 'rerouted', 'shard_collected', 'relay_vented', 'relay_powered', 'completed')
TIMING_FIELDS = ('total_decision_pause_seconds', 'mean_decision_pause_seconds',
                 'broadcast_seconds', 'commit_seconds', 'physics_ticks', 'window_count',
                 'session_seconds', 'supervised_seconds')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def read_rows(folder, name, run_id, *, partial=False):
    path = folder / (name + '.jsonl')
    if partial and not path.exists():
        return []
    lines = path.read_bytes().split(b'\n')
    require(not lines[-1] or partial, 'Unfinished journal line')
    records = [json.loads(line) for line in lines[:-1]]
    require(all(record['run_id'] == run_id for record in records), 'Journal identity mismatch')
    return records


def supervision(folder, run_id, arm, *, relay_walk=False):
    if run_id is None:
        candidates = list(folder.parent.glob(folder.name + '.supervision-*.json'))
    else:
        path = folder.with_name(f'{folder.name}.supervision-{run_id}.json')
        candidates = [path] if path.exists() else []
    require(len(candidates) <= 1, 'Ambiguous supervision receipt')
    if not candidates:
        return None
    receipt = read_json(candidates[0])
    identity = receipt['run_id']
    require(receipt['version'] == 1 and str(UUID(identity)) == identity
            and candidates[0].name == f'{folder.name}.supervision-{identity}.json'
            and (run_id is None or identity == run_id)
            and receipt['discussion' if relay_walk else 'comparison_arm'] == arm, 'Supervision receipt mismatch')
    return receipt


def seconds(value):
    require(type(value) in (float, int) and math.isfinite(value) and value >= 0, 'Invalid timing')
    return value


def optional_seconds(value):
    return None if value is None else seconds(value)


def private_data(records, kind):
    return [row['data'] for row in records if row['kind'] == kind]


def one_or_none(records):
    require(len(records) <= 1, 'Duplicate recording row')
    return records[0] if records else None


def read_arm(folder, arm):
    relay_walk = arm in POLICIES
    manifest_path = folder / 'manifest.json'
    manifest = read_json(manifest_path) if manifest_path.exists() else None
    run_id = manifest['run_id'] if manifest else None
    if manifest:
        require(manifest['version'] == VERSION and str(UUID(run_id)) == run_id,
                'Expected a bound comparison recording')
    receipt = supervision(folder, run_id, arm, relay_walk=relay_walk)
    stop = receipt['supervisor_stop_reason'] if receipt else None
    interrupted = stop in ('interrupted', 'wall_timeout')
    result_path = folder / 'result.json'
    result = read_json(result_path) if result_path.exists() else None
    require(bool(manifest or receipt), 'Missing recording and supervision receipt')
    if result:
        require(result['run_id'] == run_id and result['mode'] in (('live', 'relay-test') if relay_walk else ('live',)),
                'Result identity mismatch')

    events = read_rows(folder, 'events', run_id, partial=not result or interrupted) if manifest else []
    private = read_rows(folder, 'private', run_id, partial=not result or interrupted) if manifest else []
    require(all(row['version'] == VERSION for row in private), 'Unsupported private journal')
    require(all(row['seq'] == seq for seq, row in enumerate(events, 1)), 'Event sequence mismatch')
    config = one_or_none(private_data(private, 'configuration'))
    adaptive, compact = (True, False) if relay_walk else COMPARISON_ARMS[arm]
    profile_name = RELAY_PROFILE if relay_walk else TWO_ROUTE_PROFILE
    expected_contexts = ('full', 'current') if relay_walk else ('compact' if compact else 'full',)
    if config:
        require(config['discussion' if relay_walk else 'comparison_arm'] == arm
                and config['profile'] == profile_name
                and (not relay_walk or config['room_version'] in RELAY_ROOM_VERSIONS)
                and config['context'] in expected_contexts
                and config['window_policy'] == (Policy.SHORT if adaptive else Policy.FIXED).value,
                'Unexpected comparison configuration')
        if receipt:
            require(config['two_route']['viable_route'] == receipt['viable_route'],
                    'Supervision route mismatch')

    # A hard stop can leave a durable prefix. Only finished simulations enter timing comparisons.
    verified = None
    if result and not result.get('recording_error'):
        verified = replay(folder)
        require(config is not None and verified['identity_status'] == 'bound'
                and verified['run_id'] == run_id and verified['ticks'] == result['tick']
                and verified['reason'] == result['stop_reason']
                and verified['state']['completed'] == result['completed'],
                'Result disagrees with verified replay')
        with (folder / 'simulation.jsonl').open('rb') as stream:
            initial = json.loads(stream.readline())
        require(initial.get('room') == config['two_route'], 'Recorded route mismatch')

    end = one_or_none([row for row in events if row['kind'] == 'result'])
    pauses = [dict(window=p['window'], completed=p['completed'], seconds=seconds(p['seconds']))
              for p in private_data(private, 'decision_pause')]
    phases = [row for row in events if row['kind'] == 'phase_closed']
    starts = [row for row in events if row['kind'] == 'window_started']
    checkpoints = [row for row in events if row['kind'] == 'checkpoint']
    attempts = [row for row in private_data(private, 'attempt') if row['status'] != 'not_dispatched']
    budget_row = one_or_none(private_data(private, 'budget'))
    budget = budget_row['summary'] if budget_row else None
    accounting = (receipt.get('accounting') or {}) if receipt else {}
    supervision_verified = bool(receipt and stop == 'completed'
                                and receipt.get('exit_code') == 0 and receipt.get('child_exit_code') == 0)
    if relay_walk and result and result['mode'] == 'live':
        successful_exit = supervision_verified
    else:
        successful_exit = not receipt or receipt.get('exit_code') == 0
    extracted = bool(verified and result['completed'] and end)
    finished = extracted and successful_exit and not interrupted
    decisions = [row for row in events if row['kind'] == 'discussion'] if relay_walk else []
    skipped_discussions = {row['window'] for row in decisions if row['skipped']}
    if finished:
        if relay_walk:
            require([row['window'] for row in decisions] == [p['window'] for p in pauses]
                    and all(row['policy'] == arm for row in decisions)
                    and (arm != 'every' or not skipped_discussions),
                    'Invalid discussion decisions')
        require(end['tick'] == result['tick'] and end['completed'] and end['stop_reason'] == result['stop_reason']
                and [p['window'] for p in pauses] == list(range(1, result['window'] + 1))
                and [r['window'] for r in starts] == [p['window'] for p in pauses]
                and [r['window'] for r in checkpoints] == [p['window'] for p in pauses]
                and all(p['completed'] for p in pauses)
                and [(r['window'], r['phase']) for r in phases] ==
                    [(p['window'], phase) for p in pauses for phase in
                     (('commit',) if p['window'] in skipped_discussions else REDUCED_PHASES)]
                and all(r['starts'] == dict.fromkeys(ROLES, r['sample_tick'] + 1) for r in starts),
                'Completed run has inconsistent barrier or timing evidence')

    pause_total = sum(p['seconds'] for p in pauses) if pauses else None
    skipped = sum(config['settings']['window_ticks'] - r['action_ticks']
                  for r in checkpoints if r['finish'] == 'settled') if config and checkpoints else None
    phase_details = [
        dict(window=row['window'], phase=row['phase'], seconds=seconds(row['elapsed_seconds']),
             statuses=row['statuses'], barrier_idle_seconds={
                 role: optional_seconds(row['barrier_idle_seconds'].get(role)) for role in ROLES})
        for row in phases]
    phase_totals = {}
    for phase in REDUCED_PHASES:
        values = [r['seconds'] for r in phase_details if r['phase'] == phase]
        phase_totals[phase + '_seconds'] = sum(values) if values else None
    sizes = private_data(private, 'request_size')
    checkpoint = (receipt or {}).get('checkpoint') or {}
    summary = dict(
        run_id=run_id or receipt['run_id'],
        route=config['two_route']['viable_route'] if config else (receipt or {}).get('viable_route'),
        replay_verified=verified is not None,
        completed=finished,
        stop_reason=stop if interrupted or not result else result['stop_reason'],
        session_seconds=optional_seconds(end.get('wall_seconds')) if end else None,
        supervised_seconds=optional_seconds(receipt.get('wall_seconds')) if receipt else None,
        window_count=len(starts) if manifest else None,
        physics_ticks=verified['ticks'] if verified else checkpoint.get('last_journaled_tick'),
        idle_ticks_skipped=skipped,
        total_decision_pause_seconds=pause_total,
        mean_decision_pause_seconds=pause_total / len(pauses) if pauses else None,
        pauses=pauses, phases=phase_details, **phase_totals,
        attempts=[dict(role=row['role'], phase=row['phase'], window=row['window'],
                       status=row['status'], seconds=seconds(row['latency_seconds'])) for row in attempts],
        calls_started=budget['calls_started'] if budget else None,
        settlements_observed=accounting.get('settlements_observed'),
        reported_input_tokens=budget['reported_input_tokens'] if budget else None,
        reported_output_tokens=budget['reported_output_tokens'] if budget else None,
        possibly_dispatched_unsettled=accounting.get('possibly_dispatched_unsettled'),
        timeouts_observed=sum(row['status'] == 'timeout' for row in attempts) if manifest else None,
        unknown_usage_calls=budget['unknown_usage_calls'] if budget else None,
        estimated_usd=(budget['estimated_cost_usd_decimal'] if budget
                       else accounting.get('local_estimated_total_usd_decimal')),
        prompt_bytes=sum(row['prompt_bytes'] for row in sizes) if sizes else None,
        png_bytes=sum(row['png_bytes'] for row in sizes) if sizes else None,
        milestones=[dict(kind=row['event_kind'], window=row['window'], tick=row['tick'])
                    for row in events if row['kind'] == 'consequence' and row['event_kind'] in MILESTONES],
    )
    if relay_walk:
        summary['extracted'] = extracted
        summary['supervision_verified'] = supervision_verified
        summary['discussion_decisions'] = [
            {k: row[k] for k in ('window', 'reason', 'skipped')} for row in decisions]
        summary['regroup_votes'] = [
            {'window': row['window'], 'roles': [role for role, vote in row['votes'].items() if vote == 'regroup']}
            for row in events if row['kind'] == 'votes' and 'regroup' in row['votes'].values()]
        summary['relay_service_during_skip'] = any(
            row['kind'] in ('relay_vented', 'relay_powered') and row['window'] in skipped_discussions
            for row in summary['milestones'])
        summary['coordination_setbacks'] = [
            dict(kind=row['event_kind'], window=row['window'], tick=row['tick'])
            for row in events if row['kind'] == 'consequence' and row['event_kind'] in ('blocked', 'fell', 'respawn')]
    return summary, {key: config[key] for key in MATCH_FIELDS} if config else None


def compare(folders):
    settings, runs = {}, {}
    for arm in COMPARISON_ARMS:
        runs[arm], settings[arm] = read_arm(folders[arm], arm)
    require(len({run['run_id'] for run in runs.values()}) == len(runs), 'Duplicate run identity')
    comparison = {}
    for tag, baseline, changed in (
            ('adaptive_scheduling', 'fixed-full', 'adaptive-full'),
            ('compact_history', 'adaptive-full', 'adaptive-compact')):
        before, after = runs[baseline], runs[changed]
        if settings[baseline] is None or settings[changed] is None:
            reason = 'missing_configuration'
        elif settings[baseline] != settings[changed]:
            reason = 'unmatched_configuration'
        elif settings[baseline]['source']['status'] != 'clean':
            reason = 'unverified_source_revision'
        elif not (before['completed'] and after['completed']):
            reason = 'incomplete_gameplay_or_replay'
        else:
            reason = None
        comparison[tag] = dict(baseline=baseline, changed=changed, unavailable_reason=reason, delta=None)
        if reason is None:
            comparison[tag]['delta'] = {
                key: (after[key] - before[key] if None not in (after[key], before[key]) else None)
                for key in TIMING_FIELDS}
            mean = before['mean_decision_pause_seconds']
            comparison[tag]['mean_pause_reduction_percent'] = (
                100 * (mean - after['mean_decision_pause_seconds']) / mean if mean else None)
    return dict(version=1, delta_direction='changed_minus_baseline', runs=runs, comparisons=comparison)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    for arm in COMPARISON_ARMS:
        parser.add_argument('--' + arm, type=Path, required=True, dest=arm)
    args = parser.parse_args(argv)
    try:
        report = compare(vars(args))
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as exc:
        print(f'Could not read comparison evidence ({type(exc).__name__}).', file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2, allow_nan=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
