import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

import httpx

from parallax_relay.realtime import two_route
from parallax_relay.realtime.journal import replay
from parallax_relay.realtime.session import Session
from parallax_relay.realtime.settings import Settings
from scripts.compare_two_route_windows import WINDOWS, RecordedPlayer, load_trace, run_case


class PacingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        cls.source = Path(directory.name) / 'fixture'
        session = Session(cls.source, 'two-route', Settings.offline(), paced=False,
                          trial=two_route.Trial(viable_route='left', first_callout_delay=0.0))
        try:
            if not session.start() or not session.wait()['completed']:
                raise AssertionError('Fixture failed to extract')
        finally:
            session.close()

    def test_replays_same_programs_and_stops_mid_window(self):
        trace = load_trace(self.source)
        self.assertEqual(len(trace.delays), 24)
        with (TemporaryDirectory() as tmp,
              patch.object(httpx.AsyncHTTPTransport, 'handle_async_request') as network):
            results = []
            for ticks in WINDOWS:
                out = Path(tmp) / str(ticks)
                case = asyncio.run(run_case(trace, ticks, out, paced=False))
                results.append(case)
                self.assertEqual(case['stop'], 'checkpoint')
                self.assertEqual(case['attempts'], 24)
                self.assertEqual(case['ticks'], 3 * ticks + 46)
                self.assertEqual([w['start_tick'] for w in case['windows']], [1 + i * ticks for i in range(4)])
                self.assertEqual(case['windows'][1]['active_ticks'], 1)  # stationary VENT + REROUTE
                self.assertEqual(case['windows'][1]['moving_ticks'], 0)
                self.assertEqual(case['active_ticks'] + case['idle_ticks'], case['ticks'])
                self.assertEqual(replay(out)['state']['two_route']['powered_route'], 'left')
                self.assertEqual(case['fixed_phase_seconds_plus_physics'],
                                 round(trace.phase_seconds + case['ticks'] / 60, 4))
            network.assert_not_called()
            self.assertEqual(len({r['active_ticks'] for r in results}), 1)
            self.assertEqual([r['idle_ticks'] - results[0]['idle_ticks'] for r in results], [0, 180, 360])

    def test_selects_measured_delay_by_role_phase_and_window(self):
        trace = load_trace(self.source)
        trace.delays[2, 'commit', 'PYRA'] = 1.25
        player = RecordedPlayer(trace, 'PYRA', paced=True)
        with patch('asyncio.sleep', new_callable=AsyncMock) as sleep:
            request = SimpleNamespace(role='PYRA', window=2, phase='commit', request_id='fresh')
            reply = asyncio.run(player.respond(request))
            sleep.assert_awaited_once_with(1.25)
            self.assertEqual(json.loads(reply.text), {
                'request_id': 'fresh', 'window': 2, 'notes': '', 'actions': trace.plans[2]['PYRA'],
            })

    def test_missing_duplicate_and_invalid_latency_are_rejected(self):
        path = self.source / 'private.jsonl'
        original = path.read_bytes()
        self.addCleanup(path.write_bytes, original)
        rows = original.splitlines(keepends=True)
        index = next(i for i, row in enumerate(rows) if json.loads(row)['kind'] == 'attempt')
        invalid = json.loads(rows[index])
        invalid['data']['latency_seconds'] = -1
        for replacement in ([], [rows[index]] * 2, [json.dumps(invalid).encode() + b'\n']):
            path.write_bytes(b''.join(rows[:index] + replacement + rows[index + 1:]))
            with self.assertRaises(ValueError):
                load_trace(self.source)
