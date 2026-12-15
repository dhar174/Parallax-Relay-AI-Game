"""No-network rehearsals of the two-route provider contract."""
import asyncio
import base64
from contextlib import nullcontext, redirect_stderr, redirect_stdout
import hashlib
from io import StringIO
import json
from pathlib import Path
import sys
from time import monotonic
from uuid import uuid4
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import httpx

from parallax_relay.budget import Budget, BudgetExceeded
from parallax_relay.protocol import Observation, ROLES
from parallax_relay.providers import HTTPAgent
from parallax_relay.realtime import __main__ as cli, session, two_route, wire
from parallax_relay.realtime.journal import replay
from parallax_relay.realtime.settings import COMPARISON_ARMS, TWO_ROUTE_PROFILE, load_profile, make_live_agents
from parallax_relay.realtime.supervise import SupervisionResult
from parallax_relay.realtime.recovery import save_receipt
from scripts.report_latency_comparison import compare, read_arm


class TwoRouteLaunchTests(unittest.TestCase):
    def test_offline_preflight_and_supervised_route(self):
        for route in ("left", "right"):
            args = ["--profile", TWO_ROUTE_PROFILE, "--viable-route", route]
            output = StringIO()
            with (patch.object(cli, "supervise_command", return_value=SupervisionResult("exited", 0, 0)) as launch,
                  patch("parallax_relay.realtime.settings.HTTPAgent") as client, redirect_stdout(output)):
                self.assertEqual(cli.main(["--check", *args]), 0)
                launch.assert_not_called()
                receipt = json.loads(output.getvalue())
                self.assertEqual(receipt["calls_started"], 0)
                self.assertGreater(float(receipt["first_phase_reserved_usd"]), 0)
                self.assertGreater(float(receipt["headroom_after_first_reservation_usd"]), 0)
                self.assertTrue(receipt["live_command"].endswith("--viable-route " + route))
                self.assertEqual(cli.main(["--live", *args]), 0)
                command = launch.call_args.args[0]
                with patch.object(sys, "argv", ["worker", *command[3:]]), patch.object(cli, "_run", return_value=0) as run:
                    self.assertEqual(cli._live_child(), 0)
                    self.assertEqual(run.call_args.kwargs["viable_route"], route)
                    _, mode, settings, profile, _ = run.call_args.args
                    self.assertEqual((mode, profile.name), ("live", TWO_ROUTE_PROFILE))
                    self.assertEqual((settings.max_windows, settings.max_calls, settings.max_attempts), (5, 30, 1))
                    self.assertEqual((settings.communication_rounds, settings.clock_mode), (1, "freeze"))
                    self.assertEqual((settings.timeout_seconds, settings.wall_seconds, settings.max_estimated_cost_usd),
                                     (20, 240, 1))
                client.assert_not_called()

    def test_comparison_preflight_and_worker(self):
        with TemporaryDirectory() as temp, patch.dict('os.environ', clear=True):
            for arm, (adaptive, compact) in COMPARISON_ARMS.items():
                args = ['--profile', TWO_ROUTE_PROFILE, '--viable-route', 'right', '--comparison-arm', arm]
                out = Path(temp) / arm
                output = StringIO()
                with (patch.object(cli, 'supervise_command', return_value=SupervisionResult('completed', 0, 0)) as launch,
                      patch('parallax_relay.realtime.settings.HTTPAgent') as client, redirect_stdout(output)):
                    self.assertEqual(cli.main(['--check', *args]), 0)
                    launch.assert_not_called()
                    check = json.loads(output.getvalue())
                    self.assertEqual(check['calls_started'], 0)
                    self.assertEqual(check['player_feed']['format'], 'illustrated-platform-v2')
                    self.assertEqual(check['window_policy'], 'settle-6' if adaptive else 'fixed')
                    self.assertEqual(check['context'], 'compact' if compact else 'full')
                    self.assertEqual(cli.main(['--live', *args, '--out', str(out)]), 0)
                    command = launch.call_args.args[0]
                    self.assertEqual(launch.call_args.kwargs['timeout_seconds'], 240)
                    receipt, = out.parent.glob(out.name + '.supervision-*.json')
                    self.assertEqual(json.loads(receipt.read_text())['comparison_arm'], arm)
                    with patch.object(sys, 'argv', ['worker', *command[3:]]), patch.object(cli, '_run', return_value=0) as run:
                        self.assertEqual(cli._live_child(), 0)
                        self.assertEqual(run.call_args.kwargs['comparison_arm'], arm)
                    client.assert_not_called()

    def test_reject_invalid_comparison_arms(self):
        arm = ['--comparison-arm', 'adaptive-full']
        with patch.object(cli, 'supervise_command') as launch, redirect_stderr(StringIO()):
            for args in (
                    ['--offline', 'two-route', *arm],
                    ['--check', '--profile', 'dev-bridge-hydrogen-v2', *arm],
                    ['--live', '--profile', TWO_ROUTE_PROFILE, *arm],
                    ['--check', '--profile', TWO_ROUTE_PROFILE, '--viable-route', 'right', '--comparison-arm', 'unknown'],
                    ['--live', '--profile', TWO_ROUTE_PROFILE, '--viable-route', 'left', *arm, '--compact']):
                with self.subTest(args=args), self.assertRaises(SystemExit):
                    cli.main(args)
            launch.assert_not_called()
            for name, options in (
                    ('dev-bridge-hydrogen-v2', ['right', 'adaptive-full']),
                    (TWO_ROUTE_PROFILE, ['right', 'unknown']),
                    (TWO_ROUTE_PROFILE, ['left', 'adaptive-full', 'extra'])):
                with (patch.object(sys, 'argv', ['worker', name, str(monotonic() + 5), 'out', str(uuid4()), *options]),
                      patch.object(cli, '_run') as worker):
                    self.assertEqual(cli._live_child(), 2)
                    worker.assert_not_called()

    def test_reject_missing_route_and_offline_assistance(self):
        args = ["--live", "--profile", TWO_ROUTE_PROFILE]
        right = ["--viable-route", "right"]
        with patch.object(cli, "supervise_command") as launch, redirect_stderr(StringIO()):
            for invalid in [args, ["--live", "--profile", "dev-bridge-hydrogen-v2", *right],
                            *[args + right + extra for extra in (["--follow-flux"], ["--suppress-callout"],
                              ["--first-callout-delay", "1"], ["--missing-callout", "guess-left"],
                              ["--stop-flux-at-fork"], ["--windows", "6"])]]:
                with self.subTest(invalid=invalid), self.assertRaises(SystemExit):
                    cli.main(invalid)
            launch.assert_not_called()
        profile = load_profile(TWO_ROUTE_PROFILE)
        for kwargs in ({}, {"viable_route": "other"}, {"viable_route": "left", "trial": two_route.Trial()}):
            with self.assertRaises(ValueError):
                session.Session(None, "live", profile.settings, profile=profile, **kwargs)


class TwoRouteProviderTests(unittest.IsolatedAsyncioTestCase):
    async def test_only_flux_png_changes_before_public_disclosure(self):
        left = await self.exercise_route("left")
        right = await self.exercise_route("right")
        for role in ROLES:
            self.assertEqual(left[role][0], right[role][0])
            self.assertEqual(left[role][1] != right[role][1], role == "FLUX")

    async def test_live_comparison_transports_and_reporting(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            folders_by_route = {}
            for route in ('left', 'right'):
                folders = {arm: root / route / arm for arm in COMPARISON_ARMS}
                folders_by_route[route] = folders
                captures = {}
                for arm, folder in folders.items():
                    _, captures[arm] = await self.exercise_route(route, arm=arm, out=folder)
                full, compact = captures['adaptive-full'], captures['adaptive-compact']
                self.assertEqual(full.keys(), compact.keys())
                for key in full:
                    full_prompt, full_png = full[key]
                    compact_prompt, compact_png = compact[key]
                    self.assertEqual(full_png, compact_png)
                    for field in full_prompt.keys() - {'request_id', 'your_recent_history'}:
                        self.assertEqual(full_prompt[field], compact_prompt[field], (key, field))
                    for previous, shorter in zip(full_prompt['your_recent_history'],
                                                 compact_prompt['your_recent_history'], strict=True):
                        self.assertLess(shorter['observation'].keys(), previous['observation'].keys())
                        for field in previous.keys() - {'observation'}:
                            self.assertEqual(previous[field], shorter[field])
                report = compare(folders)
                self.assertEqual(report['comparisons']['adaptive_scheduling']['delta']['physics_ticks'], -277)
                self.assertEqual(report['comparisons']['compact_history']['delta']['physics_ticks'], 0)
                for run in report['runs'].values():
                    self.assertTrue(run['completed'] and run['replay_verified'])
                    self.assertEqual(run['calls_started'], 24)
                    self.assertEqual(run['timeouts_observed'], 0)
                    self.assertEqual([r['kind'] for r in run['milestones']],
                                     ['vented', 'rerouted', 'shard_collected', 'completed'])
                    self.assertEqual(run['milestones'][0]['tick'], run['milestones'][1]['tick'])
                self.assertLess(report['runs']['adaptive-compact']['prompt_bytes'],
                                report['runs']['adaptive-full']['prompt_bytes'])
                self.assertEqual(report['runs']['adaptive-compact']['png_bytes'],
                                 report['runs']['adaptive-full']['png_bytes'])

            folders = folders_by_route['right']
            mixed = compare({**folders, 'fixed-full': folders_by_route['left']['fixed-full']})
            self.assertEqual(mixed['comparisons']['adaptive_scheduling']['unavailable_reason'],
                             'unmatched_configuration')
            missing = root / 'interrupted'
            save_receipt(missing, dict(version=1, run_id=str(uuid4()), supervisor_stop_reason='wall_timeout',
                                       comparison_arm='adaptive-full', viable_route='right', wall_seconds=240.0))
            partial = compare({**folders, 'adaptive-full': missing})
            self.assertEqual(partial['runs']['adaptive-full']['stop_reason'], 'wall_timeout')
            self.assertIsNone(partial['runs']['adaptive-full']['calls_started'])
            self.assertTrue(all(item['delta'] is None for item in partial['comparisons'].values()))
            with self.assertRaisesRegex(ValueError, 'Unexpected comparison configuration'):
                read_arm(folders['fixed-full'], 'adaptive-compact')

    async def test_comparison_records_budget_timeout_and_cancellation(self):
        profile = load_profile(TWO_ROUTE_PROFILE)
        with TemporaryDirectory() as temp:
            for failure, stop in [('budget', 'spend_budget'), ('timeout', 'unreliable_agent'),
                                  ('cancel', 'cancelled')]:
                async def handle(request):
                    if failure == 'cancel':
                        running.cancel()
                        await asyncio.Future()
                    self.assertEqual(failure, 'timeout')
                    raise httpx.ReadTimeout('synthetic timeout', request=request)

                def create(provider, model, key, **opts):
                    return HTTPAgent(provider, model, key, **opts,
                                     client=httpx.AsyncClient(transport=httpx.MockTransport(handle)))

                reservation = (patch.object(Budget, 'reserve_phase',
                                            side_effect=BudgetExceeded('spend_budget'))
                               if failure == 'budget' else nullcontext())
                out = Path(temp) / failure
                with (reservation,
                      patch('parallax_relay.realtime.settings.HTTPAgent', side_effect=create),
                      patch.object(session, 'make_live_agents', side_effect=lambda p: make_live_agents(
                          p, {'OPENAI_API_KEY': 'dummy', 'GEMINI_API_KEY': 'dummy'}))):
                    match = session.Session(out, 'live', profile.settings, profile=profile, viable_route='right',
                                            comparison_arm='adaptive-compact', paced=False)
                    running = asyncio.create_task(match._run())
                    await running
                report, _ = read_arm(out, 'adaptive-compact')
                self.assertFalse(report['completed'])
                self.assertTrue(report['replay_verified'])
                self.assertEqual(report['stop_reason'], stop)
                self.assertFalse(report['pauses'][-1]['completed'])
                if failure == 'budget':
                    self.assertEqual(report['calls_started'], 0)
                    self.assertEqual(report['attempts'], [])
                if failure == 'timeout':
                    self.assertGreater(report['timeouts_observed'], 0)
                    self.assertEqual(report['unknown_usage_calls'], report['calls_started'])

    async def exercise_route(self, route, *, arm=None, out=None):
        profile = load_profile(TWO_ROUTE_PROFILE)
        inputs, opening, captures, clients = {}, {}, {}, []
        # Synthetic controllers know their role only. Rebuild each request from
        # the actual transmitted PNG, HUD, local history and released messages.
        controllers = {role: two_route.TrialAgent(role, first_callout_delay=0, missing_callout="guess-left",
                                                   suppress_callout=False, paced=False) for role in ROLES}

        async def handle(request):
            body = json.loads(request.content)
            gemini = request.url.host == "generativelanguage.googleapis.com"
            if gemini:
                self.assertEqual(request.url.path, "/v1beta/models/gemini-4-hydrogen:generateContent")
                self.assertEqual(body["generationConfig"]["thinkingConfig"], {"thinkingLevel": "LOW"})
                self.assertEqual(body["systemInstruction"]["parts"][0]["text"], wire.TWO_ROUTE_RULES)
                parts = body["contents"][0]["parts"]
                png = base64.b64decode(parts[0]["inlineData"]["data"], validate=True)
            else:
                self.assertEqual(body["model"], "gpt-6-luna")
                self.assertEqual(body["instructions"], wire.TWO_ROUTE_RULES)
                parts = body["input"][0]["content"]
                png = base64.b64decode(parts[0]["image_url"].split(",", 1)[1], validate=True)
            prompt = json.loads(parts[1]["text"])
            role, window, phase = (prompt[key] for key in ("role", "window", "phase"))
            self.assertEqual(gemini, role == "FLUX")
            self.assertEqual(prompt["contract_version"], wire.TWO_ROUTE_CONTRACT)
            hud = prompt["observation"]
            self.assertEqual(hud["schema"], wire.TWO_ROUTE_HUD)
            self.assertEqual(hud["interactions"]["motor_range"], two_route.MOTOR_REACH)
            self.assertEqual("shards" in hud, role == "SPECTRA")
            self.assertNotIn("viable_route", parts[1]["text"])
            self.assertNotIn("motor_heat", parts[1]["text"])
            history = prompt["your_recent_history"]
            if arm == 'adaptive-compact':
                self.assertTrue(all('role' not in item['observation'] for item in history))
            else:
                self.assertTrue(all(item["observation"]["role"] == role for item in history))
            if phase == "broadcast":
                self.assertFalse(prompt["public_messages"])
                if window == 1:
                    parts[0] = "PNG"
                    parts[1]["text"] = parts[1]["text"].replace(prompt["request_id"], "ID")
                    opening[role] = body, png
            elif window == 1:
                self.assertTrue(any(m["role"] == "FLUX" and route in m["text"] for m in prompt["public_messages"]))
            inputs[role, window, phase] = hud, png
            captures[role, window, phase] = prompt, png
            sample = Observation(role, window, json.dumps(hud), png)
            # The fixture reads current observations and public messages only.
            local = wire.make_request(sample, phase, prompt["public_messages"], [],
                                      prompt["your_private_notes"], window, prompt["request_id"], profile.settings)
            reply = await controllers[role].respond(local)
            if gemini:
                return httpx.Response(200, json={
                    "candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": reply.text}]}}],
                    "usageMetadata": {"promptTokenCount": 256, "candidatesTokenCount": 64}})
            return httpx.Response(200, json={
                "status": "completed", "output": [{"type": "message", "content": [
                    {"type": "output_text", "text": reply.text}]}],
                "usage": {"input_tokens": 256, "output_tokens": 64}})

        def create(provider, model, key, **options):
            client = httpx.AsyncClient(transport=httpx.MockTransport(handle))
            clients.append(client)
            self.addAsyncCleanup(client.aclose)
            return HTTPAgent(provider, model, key, client=client, **options)

        with (TemporaryDirectory() if out is None else nullcontext()) as temp:
            out = Path(temp) / "synthetic" if out is None else out
            with (patch("parallax_relay.realtime.settings.HTTPAgent", side_effect=create),
                  patch.object(session, 'collect_source', return_value={
                      'status': 'clean', 'revision': 'f' * 40, 'reason': None}),
                  patch.object(session, "make_live_agents", side_effect=lambda p: make_live_agents(
                      p, {"OPENAI_API_KEY": "dummy", "GEMINI_API_KEY": "dummy"})),
                  patch.object(httpx.AsyncHTTPTransport, "handle_async_request",
                               side_effect=AssertionError("network forbidden")) as network):
                match = session.Session(out, "live", profile.settings, profile=profile, viable_route=route,
                                        paced=False, comparison_arm=arm)
                await match._run()
                network.assert_not_called()
            self.assertEqual(len(clients), 3)
            self.assertEqual(match.result["stop_reason"], "checkpoint", match.result)
            self.assertEqual(match.world.powered_route, route)
            self.assertEqual(replay(out)["identity_status"], "bound")
            self.assertEqual(len(inputs), 24)
            for role in ROLES:
                self.assertEqual(match.illustrated_feed(role, 1), match.feed(role, 1))
            events = [json.loads(line) for line in (out / "events.jsonl").read_bytes().splitlines()]
            self.assertEqual((events[0]["room_version"], events[0]["mode"]), (two_route.ROOM_VERSION, "live"))
            self.assertNotIn("viable_route", json.dumps(events))
            starts = [e for e in events if e["kind"] == "window_started"]
            expected = [1, 121, 241, 361] if arm in (None, 'fixed-full') else [1, 23, 30, 84]
            self.assertEqual([e["start_tick"] for e in starts], expected)
            for e in starts:
                self.assertEqual(e["starts"], dict.fromkeys(ROLES, e["start_tick"]))
            rows = [json.loads(line) for line in (out / "private.jsonl").read_bytes().splitlines()]
            config, = [row["data"] for row in rows if row["kind"] == "configuration"]
            self.assertEqual(config["two_route"], {"version": two_route.ROOM_VERSION, "viable_route": route})
            self.assertEqual(config["contract"], wire.contract_identity(two_route=True))
            samples = [row["data"] for row in rows if row["kind"] == "role_observation"]
            self.assertEqual(len(samples), 12)
            for row in samples:
                role, window = row["role"], row["sample_window"]
                png = match.feed(role, window)
                self.assertEqual(hashlib.sha256(png).hexdigest(), row["image_sha256"])
                for phase in ("broadcast", "commit"):
                    self.assertEqual(inputs[role, window, phase], (row["hud"], png))
        return opening if arm is None else (opening, captures)
