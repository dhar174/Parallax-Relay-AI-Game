"""Run the 32 paced two-route fallback trials and verify their local recordings."""

import argparse
import hashlib
from itertools import product
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from parallax_relay.protocol import ROLES
from parallax_relay.realtime.journal import replay
from parallax_relay.realtime.session import Session
from parallax_relay.realtime.settings import Settings
from parallax_relay.realtime.two_route import MISSING_CALLOUT_POLICIES, MOTOR_REACH, ROUTES, Trial


DELAYS = (5.0, 15.0, 25.0, None)
CUTOFFS = (10.0, 20.0)
TEAMMATES = ('SPECTRA', 'PYRA')


def _rows(path: Path) -> list[dict]:
    with path.open(encoding='utf-8') as stream:
        return [json.loads(line) for line in stream]


def _motor_at(world: dict, role: str) -> str | None:
    x = world['robots'][role]['x']
    for route, layout in world['two_route']['routes'].items():
        if abs(x - layout['motor']) <= MOTOR_REACH:
            return route
    return None


def _inspect(out: Path, trial: Trial, settings: Settings, result: dict) -> tuple[dict, dict, list]:
    events = _rows(out / 'events.jsonl')
    private = _rows(out / 'private.jsonl')
    verified = replay(out)
    if (verified['identity_status'] != 'bound' or verified['run_id'] != result['run_id']
            or verified['ticks'] != result['tick'] or verified['reason'] != result['stop_reason']
            or verified['state']['completed'] != result['completed']
            or result['stop_reason'] not in ('checkpoint', 'window_limit')):
        raise ValueError(f'Unexpected stop or replay outcome in {out.name}: {result["stop_reason"]}')

    configuration = next(row['data'] for row in private if row['kind'] == 'configuration')
    recorded_trial = configuration['two_route']
    if (recorded_trial['missing_callout'] != trial.missing_callout
            or recorded_trial['viable_route'] != trial.viable_route
            or recorded_trial['suppress_callout'] != trial.suppress_callout
            or recorded_trial['first_callout_delay'] != trial.first_callout_delay
            or configuration['settings'] != settings.model_dump()
            or any(source['source'] != 'reactive_local' for source in configuration['players'].values())):
        raise ValueError(f'Unexpected playtest configuration in {out.name}')

    releases = {row['window']: row for row in events if row['kind'] == 'window_started'}
    checkpoints = [row['world'] for row in events if row['kind'] == 'checkpoint']
    if len(checkpoints) != result['window'] or len(releases) != result['window']:
        raise ValueError(f'Incomplete window evidence in {out.name}')
    for window, release in releases.items():
        tick = (window - 1) * settings.window_ticks + 1
        if (release['start_tick'] != tick or release['starts'] != dict.fromkeys(ROLES, tick)
                or release['sample_tick'] != tick - 1 or release['observation_age_ticks'] != 0
                or release['dispositions'] != dict.fromkeys(ROLES, 'ok')):
            raise ValueError(f'Inconsistent shared action start in {out.name}, window {window}')

    messages = [row for row in events if row['kind'] == 'dialogue' and row['role'] == 'FLUX']
    first_callout = messages[0]['window'] if messages else None
    first_broadcast = next(row for row in events if row['kind'] == 'phase_closed'
                           and row['phase'] == 'broadcast' and row['window'] == 1)
    late = not trial.suppress_callout and trial.first_callout_delay >= settings.phase_timeout_seconds
    expected_window = None if trial.suppress_callout else 2 if late else 1
    if (first_callout != expected_window or first_broadcast['statuses']['FLUX'] != ('timeout' if late else 'ok')
            or any(row['seq'] >= releases[row['window']]['seq'] for row in messages)):
        raise ValueError(f'Unexpected callout admission in {out.name}')

    initial = next(row['world'] for row in events if row['kind'] == 'state' and row['tick'] == 0)
    motors = {role: [_motor_at(world, role) for world in checkpoints] for role in ROLES}
    first_motors = {role: next((motor for motor in choices if motor is not None), None)
                    for role, choices in motors.items()}
    opening_moves = {}
    wrong_approaches = {}
    for role, choices in motors.items():
        opening_moves[role] = choices[0] or (
            'held' if checkpoints[0]['robots'][role]['x'] == initial['robots'][role]['x'] else 'unclassified')
        wrong_approaches[role] = sum(
            current is not None and current != trial.viable_route and current != previous
            for previous, current in zip([None, *choices], choices))
    expected_opening = trial.viable_route if first_callout == 1 else (
        'held' if trial.missing_callout == 'hold-one-window' else 'left')
    if any(opening_moves[role] != expected_opening for role in TEAMMATES):
        raise ValueError(f'Unexpected opening movement in {out.name}')
    if expected_opening == 'held':
        expected_second = trial.viable_route if first_callout == 2 else 'left'
        if any(motors[role][1] != expected_second for role in TEAMMATES):
            raise ValueError(f'Hold did not end after one window in {out.name}')

    samples = [row['data'] for row in private if row['kind'] == 'role_observation']
    if len(samples) != len(releases) * len(ROLES):
        raise ValueError(f'Incomplete sampled feeds in {out.name}')
    opening_feeds = {}
    for sample in samples:
        window, role = sample['sample_window'], sample['role']
        image = out / 'feeds' / f'{window}-{role}.png'
        digest = hashlib.sha256(image.read_bytes()).hexdigest()
        if digest != sample['image_sha256']:
            raise ValueError(f'Player-input hash mismatch in {out.name}, window {window}, {role}')
        if window == 1:
            opening_feeds[role] = (sample['hud'], digest)

    terminal = events[-1]
    if terminal['kind'] != 'result' or terminal['completed'] != result['completed']:
        raise ValueError(f'Missing terminal event in {out.name}')
    row = {
        'case': out.name, 'run_id': result['run_id'], 'viable_route': trial.viable_route,
        'cutoff_seconds': settings.phase_timeout_seconds, 'missing_callout': trial.missing_callout,
        'first_callout_delay_seconds': None if trial.suppress_callout else trial.first_callout_delay,
        'first_callout_window': first_callout, 'opening_moves': opening_moves,
        'first_motors': first_motors, 'wrong_approaches': wrong_approaches,
        'first_broadcast_seconds': first_broadcast['elapsed_seconds'],
        'elapsed_seconds': terminal['wall_seconds'], 'window': result['window'], 'tick': result['tick'],
        'completed': result['completed'], 'stop_reason': result['stop_reason'], 'verified_feeds': len(samples),
    }
    return row, opening_feeds, [release['plans'] for release in releases.values()]


def _run_case(root: Path, trial: Trial, cutoff: float) -> tuple[dict, dict, list]:
    delay_label = 'silent' if trial.suppress_callout else f'{trial.first_callout_delay:g}s-delay'
    out = root / f'{delay_label}-{cutoff:g}s-cutoff-{trial.viable_route}-{trial.missing_callout}'
    settings = Settings(max_windows=5, max_calls=30, communication_rounds=1,
                        phase_timeout_seconds=cutoff, max_estimated_cost_usd=None)
    session = Session(out, 'two-route', settings, paced=True, trial=trial)
    try:
        if not session.start():
            raise RuntimeError(f'Could not start {out.name}')
        result = session.wait()
    finally:
        session.close()
    return _inspect(out, trial, settings, result)


def _paired_cases():
    for (delay_index, delay), (cutoff_index, cutoff), (route_index, route) in product(
            enumerate(DELAYS), enumerate(CUTOFFS), enumerate(ROUTES)):
        policies = MISSING_CALLOUT_POLICIES
        if (delay_index + cutoff_index + route_index) % 2:
            policies = policies[::-1]
        yield delay, cutoff, route, policies


def compare(root: Path) -> dict:
    root.mkdir(parents=True, exist_ok=False)
    rows = []
    opening = {}
    with (root / 'cases.jsonl').open('x', encoding='utf-8') as progress:
        for delay, cutoff, route, policies in _paired_cases():
            plans = {}
            for policy in policies:
                trial = Trial(viable_route=route, first_callout_delay=0.0 if delay is None else delay,
                              missing_callout=policy, suppress_callout=delay is None)
                row, feeds, plans[policy] = _run_case(root, trial, cutoff)
                opening[delay, cutoff, route, policy] = feeds
                rows.append(row)
                line = json.dumps(row)
                progress.write(line + '\n')
                progress.flush()
                print(line, flush=True)
            if delay is not None and delay < cutoff and plans['guess-left'] != plans['hold-one-window']:
                raise ValueError(f'On-time callout produced different plans for {delay:g}s, {cutoff:g}s, {route}')

    for delay, cutoff, policy in product(DELAYS, CUTOFFS, MISSING_CALLOUT_POLICIES):
        left, right = (opening[delay, cutoff, route, policy] for route in ROUTES)
        for role in ROLES:
            left_hud, left_png = left[role]
            right_hud, right_png = right[role]
            if left_hud != right_hud or (left_png != right_png) != (role == 'FLUX'):
                raise ValueError(f'Unexpected opening circuit visibility for {role}')

    summary = {'cases': rows, 'shared_starts': sum(row['window'] for row in rows),
               'verified_feeds': sum(row['verified_feeds'] for row in rows)}
    (root / 'summary.json').write_text(json.dumps(summary, indent=2) + '\n', encoding='utf-8')
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, required=True, help='Fresh local output directory.')
    args = parser.parse_args()
    summary = compare(args.out)
    print(f"Verified {len(summary['cases'])} recordings, {summary['shared_starts']} shared starts, "
          f"and {summary['verified_feeds']} player inputs.")


if __name__ == '__main__':
    main()
