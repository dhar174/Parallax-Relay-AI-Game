"""Play offline, supervise a match, or verify a recording from the checkout root."""
from __future__ import annotations

import argparse
from decimal import Decimal
from datetime import datetime, timezone
from getpass import getpass, GetPassWarning
import json
import math
import os
from pathlib import Path
import sys
from threading import Thread, Timer
from time import monotonic
from uuid import uuid4
import warnings

from pydantic import ValidationError

from ..budget import Budget
from ..config import ConfigError
from ..illustration import feed_identity
from ..protocol import ROLES
from .discussion import POLICIES, VOTES
from .journal import replay
from .observations import observe
from .physics import initial_world
from .recovery import interruption_receipt, save_receipt
from .server import SpectatorServer, serve
from .speech import MODEL as SPEECH_MODEL, SPEECH_KEY_ENV, OpenAISpeech, SpeechLimits, SpeechService
from . import two_route
from .settings import (COMPARISON_ARMS, LIVE_PROFILE_NAMES, RELAY_PROFILE, RELAY_WINDOWS,
                       TWO_ROUTE_PROFILE, TWO_ROUTE_PROFILES, Settings, comparison_options,
                       describe_profile, load_profile)
from .supervise import supervise_command
from .wire import make_request


def check_profile(profile, *, viable_route=None, comparison_arm=None, discussion=None):
    """Quote the actual opening broadcast without credentials, clients or calls."""
    data = describe_profile(profile)
    settings = profile.settings
    profile.validate_route(viable_route)
    relay_walk = profile.name == RELAY_PROFILE
    if relay_walk:
        if discussion not in POLICIES or comparison_arm is not None:
            raise ValueError('A relay profile check requires a discussion policy')
        data.update(discussion=discussion, window_policy='settle-6', context='full', player_feed=feed_identity())
        data['live_command'] += f' --discussion {discussion}'
    elif discussion is not None:
        raise ValueError('A live discussion policy requires the relay profile')
    if comparison_arm is not None:
        adaptive, compact = comparison_options(profile.name, comparison_arm)
        data.update(comparison_arm=comparison_arm, window_policy='settle-6' if adaptive else 'fixed',
                    context='compact' if compact else 'full', player_feed=feed_identity())
        data['live_command'] += f' --comparison-arm {comparison_arm}'
    if viable_route:
        version = two_route.RELAY_ROOM_VERSION if relay_walk else two_route.ROOM_VERSION
        world = two_route.initial_world(viable_route, room_version=version)
        data.update(room=world.room_name, viable_route=viable_route)
        data['live_command'] += f' --viable-route {viable_route}'
        samples = {role: two_route.observe(world, role, 1, settings=settings) for role in ROLES}
    else:
        world = initial_world()
        samples = {role: observe(world, role, 1, settings) for role in ROLES}
    requests = {
        role: make_request(samples[role], 'broadcast', (), [], '', 1,
                           '0' * 32, settings, experiment=relay_walk)
        for role in ROLES
    }
    budget = Budget(settings, profile.rates)
    tickets = budget.reserve_phase(requests)
    data['first_phase_reserved_usd'] = str(budget.reserved_usd)
    data['headroom_after_first_reservation_usd'] = str(Decimal(str(settings.max_estimated_cost_usd)) - budget.reserved_usd)
    for ticket in tickets.values():
        ticket.release()
    data['calls_started'] = budget.calls_started
    return data


def _parent_control(session, cleanup_seconds):
    # An anonymous pipe is available even to a Windows child without a console.
    # EOF means the parent revoked this run or exited unexpectedly.
    try:
        os.read(sys.stdin.fileno(), 1)
    except (OSError, ValueError):
        pass
    # If the supervisor itself died, nobody else can enforce this child's
    # grace period. Keep the watchdog armed until ordinary process exit.
    watchdog = Timer(cleanup_seconds, os._exit, args=(125,))
    watchdog.daemon = True
    watchdog.start()
    session.close()


def _run(out, mode, settings, profile, spectate, latency='demo', run_id=None, *, outer_deadline=None,
         trial=None, viable_route=None, adaptive=False, discussion=None, compact=False, comparison_arm=None,
         speech=None):
    from .session import Session
    session = Session(out, mode, settings, profile=profile, latency=latency,
                      run_id=run_id, outer_deadline=outer_deadline, trial=trial, viable_route=viable_route,
                      adaptive=adaptive, discussion=discussion, compact=compact, comparison_arm=comparison_arm)
    print(f'Recording: {out.resolve()}', flush=True)
    if spectate and mode != 'live':
        def new_session():
            destination = out.with_name(f'{out.name}-restart-{uuid4().hex[:8]}')
            replacement = Session(destination, mode, settings, latency=latency, trial=trial,
                                  profile=profile, viable_route=viable_route,
                                  adaptive=adaptive, discussion=discussion, compact=compact)
            print(f'Recording: {destination.resolve()}', flush=True)
            return replacement

        serve(session, new_session=new_session, speech=speech)
        return 0
    try:
        if mode == 'live':
            # Only the CLI starts a paid match. Its viewer follows the bounded run.
            Thread(target=_parent_control, args=(session, settings.cleanup_seconds),
                   name='parallax-parent-control', daemon=True).start()
            server = SpectatorServer(session)
            worker = Thread(target=server.serve_forever, daemon=True)
            worker.start()
            print(f'Open {server.url} in your browser.', flush=True)
        if not session.start():
            return 130
        result = session.wait()
        print(json.dumps(result, ensure_ascii=True), flush=True)
    finally:
        session.close()
        if mode == 'live' and 'server' in locals():
            server.shutdown()
            server.server_close()
    reason = result['stop_reason']
    if reason in ('checkpoint', 'window_limit', 'victory', 'turn_limit', 'time_limit'):
        return 0
    if reason in ('call_budget', 'spend_budget'):
        return 4
    return 2 if reason == 'local_error' else 3


def _offline_settings(mode, *, trial=None, discussion=None, overrides=None):
    defaults = Settings.offline('reactive' if trial else mode).model_dump()
    if mode != 'baseline':
        defaults.update(momentum=True, max_commands=8, action_points=12)
    if trial:
        defaults['max_windows'] = RELAY_WINDOWS if trial.relay_walk else (10 if trial.extended_walk else 5)
    if discussion:
        defaults['phase_timeout_seconds'] = 20.0
    defaults.update(overrides or {})
    # Offline trials may use additional windows but remain limited at every phase.
    defaults['max_calls'] = defaults['max_windows'] * (defaults['communication_rounds'] + 1) * len(ROLES)
    return Settings.model_validate(defaults)


def _play_offline(out: Path, *, open_browser: bool, speech=None) -> int:
    from .session import Session

    def create(room, destination):
        trial = two_route.Trial(relay_walk=True) if room == 'relay-walk' else None
        mode = 'two-route' if trial else 'reactive'
        settings = _offline_settings(mode, trial=trial, discussion='every')
        session = Session(destination, mode, settings, adaptive=True, discussion='every', trial=trial)
        print(f'Recording: {destination.resolve()}', flush=True)
        return session

    def next_session(room):
        destination = out.with_name(f'{out.name}-{room}-{uuid4().hex[:8]}')
        return create(room, destination)

    def open_viewer(url):
        import webbrowser

        Thread(target=webbrowser.open, args=(url,), name='parallax-browser', daemon=True).start()

    serve(create('raised-span', out), ready=open_viewer if open_browser else None,
          room_sessions={'raised-span': lambda: next_session('raised-span'),
                         'relay-walk': lambda: next_session('relay-walk')}, speech=speech)
    return 0


def _live_child():
    # The public CLI always supervises this invocation. Only validated fixed
    # profile settings are used; credentials stay in the provider environment.
    try:
        profile_name, deadline_text, out, run_id, *routes = sys.argv[1:]
        profile = load_profile(profile_name)
        options = {}
        if routes:
            route, *arms = routes
            options['viable_route'] = route
            if arms:
                arm, = arms
                if profile.name == RELAY_PROFILE:
                    options['discussion'] = arm
                else:
                    comparison_options(profile.name, arm)
                    options['comparison_arm'] = arm
        if profile.name == RELAY_PROFILE and options.get('discussion') not in POLICIES:
            raise ValueError('The supervised relay worker requires a discussion policy')
        profile.validate_route(options.get('viable_route'))
        deadline = float(deadline_text)
        if not math.isfinite(deadline) or deadline > monotonic() + profile.settings.wall_seconds:
            raise ValueError('Invalid shared deadline')
    except (ConfigError, ValueError):
        print('Invalid supervised live worker configuration.', file=sys.stderr)
        return 2
    return _run(Path(out), 'live', profile.settings, profile, True, run_id=run_id,
                outer_deadline=deadline, **options)


def main(argv=None):
    from .two_route import MISSING_CALLOUT_POLICIES, Trial

    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--play', action='store_true', help='Open the offline game and room picker.')
    mode.add_argument('--offline', choices=('reactive', 'manual', 'baseline', 'test', 'two-route'))
    mode.add_argument('--check', action='store_true')
    mode.add_argument('--live', action='store_true')
    mode.add_argument('--rehearse-relay', action='store_true',
                      help='Run the relay profile against offline HTTP mock responses.')
    mode.add_argument('--verify-record', type=Path, metavar='DIRECTORY')
    parser.add_argument('--profile', choices=LIVE_PROFILE_NAMES)
    parser.add_argument('--comparison-arm', choices=COMPARISON_ARMS,
                        help='Select a bounded Two Route live latency comparison arm.')
    parser.add_argument('--spectate', action='store_true', help='Wait for Start in the interactive loopback viewer.')
    parser.add_argument('--no-browser', action='store_true', help='Print the --play URL without opening a browser.')
    parser.add_argument('--speech-provider', choices=('openai',),
                        help='Offer optional OpenAI Realtime speech in the offline spectator.')
    parser.add_argument('--speech-model', choices=(SPEECH_MODEL,))
    parser.add_argument('--speech-key', choices=('prompt', 'env'),
                        help='Use masked session-only entry (default) or ' + SPEECH_KEY_ENV + '.')
    parser.add_argument('--speech-max-requests', type=int)
    parser.add_argument('--speech-max-microdollars', type=int, metavar='USD_MILLIONTHS')
    parser.add_argument('--out', type=Path, help='Fresh recording directory.')
    parser.add_argument('--clock', dest='clock_mode', choices=('freeze', 'continue'))
    parser.add_argument('--window-ticks', type=int)
    parser.add_argument('--discussion', choices=POLICIES,
                        help='Compare offline adaptive discussion schedules with structured public votes.')
    parser.add_argument('--compact', action='store_true', help='Condense prior HUDs in discussion trials.')
    travel = parser.add_mutually_exclusive_group()
    travel.add_argument('--travel-vote', choices=VOTES,
                        help='Two-route extended walk fixture with this public PYRA vote.')
    travel.add_argument('--travel-checkpoints', action='store_true', default=None,
                        help='Two-route extended walk with a private regroup cue and missed broadcast.')
    travel.add_argument('--relay-walk', action='store_true', default=None,
                        help='Play the offline relay walk with adaptive windows and full discussion by default.')
    parser.add_argument('--adaptive', action='store_true',
                        help='End offline action windows after six quiet ticks with all robots settled.')
    parser.add_argument('--windows', type=int, dest='max_windows')
    parser.add_argument('--action-points', type=int)
    parser.add_argument('--phase-timeout', type=float, dest='phase_timeout_seconds')
    parser.add_argument('--communication-rounds', type=int, choices=(1, 2))
    parser.add_argument('--latency', choices=('demo', 'historical'), default='demo',
                        help='Replay the nine measured call delays in the offline HTTP fixture.')
    parser.add_argument('--viable-route', choices=('left', 'right'), help='Closed circuit in the two-route room. Required for its live profile and check.')
    parser.add_argument('--first-callout-delay', type=float, metavar='SECONDS',
                        help='Delay the first FLUX broadcast in the offline two-route room.')
    parser.add_argument('--missing-callout', choices=MISSING_CALLOUT_POLICIES,
                        help='Opening fallback when FLUX is silent in the offline two-route room.')
    parser.add_argument('--suppress-callout', action='store_true', default=None,
                        help='Mute all FLUX broadcasts and skip the injected delay in the offline two-route room.')
    parser.add_argument('--follow-flux', action='store_true', default=None,
                        help='Follow the visible FLUX marker from window 2 when there is no callout.')
    parser.add_argument('--stop-flux-at-fork', action='store_true', default=None,
                        help='Keep FLUX at its starting spot between the motors in the offline two-route room.')
    args = parser.parse_args(argv)
    if args.no_browser and not args.play:
        parser.error('--no-browser requires --play')
    if args.offline == 'two-route' and args.relay_walk:
        args.adaptive = True
        args.discussion = args.discussion or 'every'
    overrides = {k: getattr(args, k) for k in ('clock_mode', 'window_ticks', 'max_windows',
                'action_points', 'phase_timeout_seconds', 'communication_rounds') if getattr(args, k) is not None}
    if bool(args.profile) != bool(args.check or args.live or args.rehearse_relay):
        parser.error('A named profile is required for preflight, live play or relay rehearsal')
    if args.rehearse_relay and args.profile != RELAY_PROFILE:
        parser.error('--rehearse-relay requires the bounded relay profile')
    if args.comparison_arm and (args.profile != TWO_ROUTE_PROFILE or not (args.check or args.live)):
        parser.error('--comparison-arm requires --check or --live with the named Two Route profile')
    relay_profile = args.profile == RELAY_PROFILE
    if relay_profile and (not args.discussion or args.compact):
        parser.error('The relay profile requires --discussion and full history')
    if args.discussion and not relay_profile and (not args.adaptive or args.offline not in ('reactive', 'two-route')):
        parser.error('--discussion requires adaptive offline physics or the bounded relay profile')
    if (args.compact or args.travel_vote or args.travel_checkpoints or args.relay_walk) and not args.discussion:
        parser.error('Compact history and travel fixtures require --discussion')
    if args.adaptive and (not args.offline or args.offline == 'baseline' or args.clock_mode == 'continue'):
        parser.error('--adaptive requires offline physics with a frozen discussion clock')
    if overrides and args.offline not in ('reactive', 'manual', 'test', 'two-route'):
        parser.error('Physics tuning flags require an offline physics run')
    trial_options = {key: getattr(args, key) for key in ('viable_route', 'first_callout_delay',
                     'missing_callout', 'suppress_callout', 'follow_flux', 'stop_flux_at_fork', 'travel_vote',
                     'travel_checkpoints', 'relay_walk')
                     if getattr(args, key) is not None}
    if args.profile in TWO_ROUTE_PROFILES:
        if not trial_options.pop('viable_route', None):
            parser.error('The two-route profile requires --viable-route left or right')
    if args.offline != 'two-route' and trial_options:
        parser.error('Circuit and callout controls require --offline two-route')
    if args.offline == 'two-route' and overrides.keys() - {'phase_timeout_seconds'}:
        parser.error('The two-route playtest only varies the phase timeout')
    if (args.check or args.verify_record) and (args.spectate or args.out):
        parser.error('Verification takes no run or spectator options')
    if args.offline == 'manual' and not args.spectate:
        parser.error('Manual controls require --spectate')
    if args.latency == 'historical' and args.offline != 'test':
        parser.error('--latency historical requires --offline test')
    speech_options = (args.speech_model, args.speech_key, args.speech_max_requests, args.speech_max_microdollars)
    if not args.speech_provider and any(option is not None for option in speech_options):
        parser.error('Speech configuration requires --speech-provider openai')
    if args.speech_provider and not (args.play or args.offline and args.spectate):
        parser.error('OpenAI speech is available only with --play or --offline with --spectate')
    try:
        speech = _launcher_speech(args)
        if args.verify_record:
            print(json.dumps(replay(args.verify_record), indent=2))
            return 0
        if args.check:
            print(json.dumps(check_profile(load_profile(args.profile), viable_route=args.viable_route,
                                           comparison_arm=args.comparison_arm,
                                           discussion=args.discussion), indent=2))
            return 0
        stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        out = args.out or Path('runs') / f'realtime_{stamp}_{uuid4().hex[:8]}'
        if args.play:
            return _play_offline(out, open_browser=not args.no_browser, speech=speech)
        if args.rehearse_relay:
            profile = load_profile(args.profile)
            return _run(out, 'relay-test', profile.settings, profile, args.spectate,
                        viable_route=args.viable_route, discussion=args.discussion)
        if args.live:
            profile = load_profile(args.profile)
            if out.exists() or out.is_symlink():
                raise FileExistsError('A live recording requires a fresh destination')
            run_id = str(uuid4())
            deadline = monotonic() + profile.settings.wall_seconds
            command = [sys.executable, '-c', 'from parallax_relay.realtime.__main__ import _live_child; '
                       'raise SystemExit(_live_child())', profile.name, str(deadline), str(out), run_id]
            if args.viable_route:
                command.append(args.viable_route)
            if args.comparison_arm:
                command.append(args.comparison_arm)
            elif relay_profile:
                command.append(args.discussion)
            outcome = supervise_command(command, timeout_seconds=profile.settings.wall_seconds,
                                        cleanup_seconds=profile.settings.cleanup_seconds, control_pipe=True,
                                        outer_deadline=deadline)
            interrupted = outcome.status in ('interrupted', 'wall_timeout')
            if interrupted or args.comparison_arm or relay_profile:
                if interrupted:
                    receipt = interruption_receipt(out, run_id, outcome)
                else:
                    receipt = dict(version=1, run_id=run_id, supervisor_stop_reason=outcome.status,
                                   exit_code=outcome.exit_code, child_exit_code=outcome.child_exit_code)
                if args.comparison_arm:
                    receipt.update(comparison_arm=args.comparison_arm, viable_route=args.viable_route,
                                   wall_seconds=monotonic() - (deadline - profile.settings.wall_seconds))
                if relay_profile:
                    receipt.update(discussion=args.discussion, viable_route=args.viable_route,
                                   wall_seconds=monotonic() - (deadline - profile.settings.wall_seconds))
                try:
                    saved = str(save_receipt(out, receipt).resolve())
                except OSError:
                    saved = None
                print(json.dumps({'supervision': receipt, 'receipt_file': saved}, ensure_ascii=True), flush=True)
                if (args.comparison_arm or relay_profile) and saved is None and outcome.exit_code == 0:
                    return 2
            return outcome.exit_code
        trial = Trial(**trial_options) if args.offline == 'two-route' else None
        settings = _offline_settings(args.offline, trial=trial, discussion=args.discussion, overrides=overrides)
        return _run(out, args.offline, settings, None, args.spectate, args.latency,
                    trial=trial, adaptive=args.adaptive, discussion=args.discussion, compact=args.compact,
                    speech=speech)
    except KeyboardInterrupt:
        return 130
    except (ConfigError, ValueError, ValidationError, OSError, RuntimeError, KeyError) as exc:
        print(f'Local configuration, recording or verification failed ({type(exc).__name__}).', file=sys.stderr)
        return 2


def _launcher_speech(args):
    if not args.speech_provider:
        return None
    limits = SpeechLimits(args.speech_model or SPEECH_MODEL, args.speech_max_requests,
                          args.speech_max_microdollars)
    if args.speech_key == 'env':
        key = os.environ.get(SPEECH_KEY_ENV, '').strip()
    else:
        with warnings.catch_warnings():
            warnings.simplefilter('error', GetPassWarning)
            try:
                key = getpass('Optional OpenAI speech key (Enter to leave missing): ').strip()
            except (GetPassWarning, EOFError, OSError):
                key = ''
    return SpeechService(OpenAISpeech(key, limits.model), limits)


if __name__ == '__main__':
    raise SystemExit(main())
