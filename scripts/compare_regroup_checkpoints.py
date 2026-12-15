"""Compare discussion policies on the longer Two Route walk, entirely offline."""

import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from parallax_relay.realtime.discussion import POLICIES
from parallax_relay.realtime.two_route import (
    MISSED_BROADCAST_WINDOW, NEUTRAL_VOTE_WINDOW, REGROUP_CUE_WINDOW, ROOM_VERSION, Trial,
)
from scripts.compare_discussions import historical, project, require, rows, simulate


ROUTES = ('left', 'right')
SCENARIOS = ('quiet', 'regroup-checkpoints')
EXPECTED_SKIPS = {
    ('quiet', 'every'): [],
    ('quiet', 'unanimous'): [6, 8, 10],
    ('quiet', 'public-state'): [6, 8, 10],
    ('regroup-checkpoints', 'every'): [],
    ('regroup-checkpoints', 'unanimous'): [6],
    ('regroup-checkpoints', 'public-state'): [6, 10],
}


def check_checkpoints(folder, metrics, feeds):
    """Check that the scheduler reacted to the public vote and to the missing slot."""
    reasons = metrics['reasons']
    require(reasons[7:9] == ['requested', 'incomplete_round'], 'Missed mandatory regroup')
    if metrics['policy'] != 'every':
        require(reasons[6] == 'after_routine', 'Routine permission carried into the next window')
    if metrics['policy'] == 'unanimous':
        require(reasons[9] == 'no_consensus', 'Unanimous policy ignored the neutral vote')

    events = rows(folder, 'events')
    votes = {row['window']: row['votes'] for row in events if row['kind'] == 'votes'}
    require(votes[REGROUP_CUE_WINDOW] == {'SPECTRA': 'continue', 'PYRA': 'regroup', 'FLUX': 'continue'}
            and votes[MISSED_BROADCAST_WINDOW] == {'SPECTRA': 'continue', 'PYRA': 'continue'}
            and votes[NEUTRAL_VOTE_WINDOW] == {'SPECTRA': 'continue', 'PYRA': 'neutral', 'FLUX': 'continue'},
            'Unexpected admitted vote or stale consent')
    cues = {key: hud['your_feedback']['thermal_self_check'] for key, (_, hud) in feeds.items()
            if 'thermal_self_check' in hud['your_feedback']}
    require(cues == {('PYRA', REGROUP_CUE_WINDOW): 'review'}
            and 'thermal_self_check' not in json.dumps(events),
            'Private cue escaped the role HUD')
    return [dict(window=REGROUP_CUE_WINDOW, admitted='PYRA regroup', discussed_next=True),
            dict(window=MISSED_BROADCAST_WINDOW, admitted='FLUX broadcast missing', discussed_next=True),
            dict(window=NEUTRAL_VOTE_WINDOW, admitted='PYRA neutral',
                 discussed_next=metrics['policy'] != 'public-state')]


def compare(out, *, left_timings=None, right_timings=None):
    if (left_timings is None) != (right_timings is None):
        raise ValueError('Supply timing records for both circuits or omit both')
    traces = {}
    if left_timings is not None:
        for route, path in zip(ROUTES, (left_timings, right_timings), strict=True):
            trace = historical(path, ROOM_VERSION)
            with (path / 'simulation.jsonl').open('rb') as stream:
                initial = json.loads(stream.readline())
            require(initial['room']['viable_route'] == route, f'Expected a {route}-circuit timing trace')
            traces[route] = trace
    out.mkdir(parents=True, exist_ok=False)
    report = {
        'method': 'Matched scripted offline walks with full context in all arms. '
                  'Timing projections reuse recorded phase durations and omit only skipped broadcasts.',
        'historical': traces,
        'routes': {},
    }
    for route in ROUTES:
        report['routes'][route] = {}
        for scenario in SCENARIOS:
            checkpoints = scenario == 'regroup-checkpoints'
            trial = Trial(route, 0, travel_vote=None if checkpoints else 'continue',
                          travel_checkpoints=checkpoints)
            arms = report['routes'][route][scenario] = {}
            for policy in POLICIES:
                folder = out / route / scenario / policy
                metrics, schedule, evidence = simulate(folder, trial, policy, False)
                require(metrics['windows'] == 10 and metrics['skipped'] == EXPECTED_SKIPS[scenario, policy],
                        'Unexpected discussion schedule on the longer walk')
                metrics['checkpoint_outcomes'] = check_checkpoints(folder, metrics, evidence[0]) if checkpoints else []
                metrics['expected_missing_broadcasts'] = int(checkpoints)
                if policy == 'every':
                    control = evidence
                    control_calls = metrics['calls']
                require(evidence == control, 'An arm changed the inputs, action starts, programs or outcome')
                metrics['saved_calls'] = control_calls - metrics['calls']
                require(metrics['saved_calls'] == 3 * len(metrics['skipped']), 'Unexpected dispatch savings')
                if traces:
                    projected = project(traces[route]['phases'], schedule)
                    if policy == 'every':
                        original = projected['thinking_seconds']
                    metrics['historical_projection'] = {
                        **projected,
                        'saved_seconds': round(original - projected['thinking_seconds'], 4),
                    }
                arms[policy] = metrics
            print(route, scenario, [(policy, arm['calls'], arm['skipped']) for policy, arm in arms.items()],
                  flush=True)
    target = out / 'comparison.json'
    target.write_text(json.dumps(report, indent=2, allow_nan=False) + '\n', encoding='utf-8')
    require(json.loads(target.read_bytes()) == report, 'Comparison readback failed')
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--left-timings', type=Path, help='Verified live left-circuit trace for phase projections')
    parser.add_argument('--right-timings', type=Path, help='Verified live right-circuit trace for phase projections')
    args = parser.parse_args(argv)
    try:
        compare(**vars(args))
    except (OSError, ValueError) as exc:
        parser.exit(2, f'{exc}\n')
    print(args.out / 'comparison.json')


if __name__ == '__main__':
    main()
