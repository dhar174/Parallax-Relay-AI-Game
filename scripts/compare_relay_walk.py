"""Prepare a bounded relay-walk run plan or compare recorded outcomes. Never makes model calls."""

import argparse
from decimal import Decimal
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from parallax_relay.realtime.__main__ import check_profile
from parallax_relay.realtime.settings import RELAY_PROFILE, load_profile
from scripts.report_latency_comparison import read_arm, require

FIRST_PAIR = ('every', 'unanimous')
FULL_MATRIX = (*FIRST_PAIR, 'public-state')


def prepare(root, full=False):
    policies = FULL_MATRIX if full else FIRST_PAIR
    profile = load_profile(RELAY_PROFILE)
    entries = []
    for route, order in (('right', policies), ('left', reversed(policies))):
        for policy in order:
            out = root / route / policy
            require(not out.exists() and not out.is_symlink()
                    and not any(out.parent.glob(out.name + '.supervision-*.json')),
                    'Pilot destinations and supervision receipts must be fresh')
            preflight = check_profile(profile, viable_route=route, discussion=policy)
            require(preflight['calls_started'] == 0, 'Preflight unexpectedly started a call')
            flags = ['--profile', RELAY_PROFILE, '--viable-route', route, '--discussion', policy]
            entries.append(dict(route=route, discussion=policy, preflight=preflight,
                                rehearsal_argv=['python', '-m', 'parallax_relay.realtime',
                                                '--rehearse-relay', *flags, '--out', str(out)],
                                live_argv=['python', '-m', 'parallax_relay.realtime',
                                           '--live', *flags, '--out', str(out)]))
    return dict(runs=entries, execution='serial', paid_calls_started=0,
                max_attempts=len(entries) * profile.settings.max_calls,
                max_local_estimate_usd=str(Decimal(str(profile.settings.max_estimated_cost_usd)) * len(entries)),
                finish_policy='Verify each receipt before the next launch. Count every started attempt. '
                              'Retain incomplete results. Stop on an unresolved provider or recording error.')


def compare(root, full=False):
    policies = FULL_MATRIX if full else FIRST_PAIR
    all_runs = {}
    comparisons = {}
    run_ids = set()
    for route in ('right', 'left'):
        configs = {}
        runs = all_runs[route] = {}
        for policy in policies:
            runs[policy], configs[policy] = read_arm(root / route / policy, policy)
            run = runs[policy]
            require(run['run_id'] not in run_ids and run['route'] == route, 'Mismatched or duplicate run')
            run_ids.add(run['run_id'])
        pairs = comparisons[route] = {}
        baseline = runs['every']
        for policy in policies[1:]:
            run = runs[policy]
            matched = configs[policy] is not None and configs[policy] == configs['every']
            local_fixture = (matched and all(player['source'] == 'offline_test_transport'
                                             for player in configs[policy]['players'].values()))
            verified = (matched and (local_fixture or configs[policy]['source']['status'] == 'clean')
                        and run['completed'] and baseline['completed']
                        and not run['relay_service_during_skip'] and not baseline['relay_service_during_skip'])
            metrics = ('window_count', 'calls_started', 'total_decision_pause_seconds',
                       'mean_decision_pause_seconds', 'supervised_seconds')
            pairs[policy] = dict(comparable=verified, sample='synthetic' if local_fixture else 'recorded',
                                 delta={key: (run[key] - baseline[key]
                                              if None not in (run[key], baseline[key]) else None)
                                        for key in metrics} if verified else None)
    return dict(delta_direction='continuation_minus_full_discussion', runs=all_runs, comparisons=comparisons)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=('prepare', 'report'))
    parser.add_argument('--root', required=True, type=Path)
    parser.add_argument('--full', action='store_true', help='Include the public-state policy in both circuit blocks.')
    args = parser.parse_args(argv)
    try:
        action = prepare if args.command == 'prepare' else compare
        print(json.dumps(action(args.root, args.full), indent=2, allow_nan=False))
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as exc:
        parser.exit(2, f'Could not prepare or read the relay comparison ({type(exc).__name__}).\n')


if __name__ == '__main__':
    main()
