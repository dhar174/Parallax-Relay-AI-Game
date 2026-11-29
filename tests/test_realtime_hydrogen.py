"""Exercise each named Hydrogen preset using only in-process mock HTTP."""
import base64
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import httpx

from parallax_relay.providers import HTTPAgent
from parallax_relay.realtime import session as driver
from parallax_relay.realtime.flux_view import render_circuit_relief
from parallax_relay.realtime.journal import replay
from parallax_relay.realtime.observations import observe, sample_flux_circuit, sample_pyra_thermal
from parallax_relay.realtime.physics import initial_world, step
from parallax_relay.realtime.pyra_view import render_thermal_bloom
from parallax_relay.realtime.settings import load_profile, make_live_agents
from parallax_relay.realtime.wire import response_schema


def command(kind, *, direction=None, ticks=None, jump_at=None):
    return dict(kind=kind, direction=direction, ticks=ticks, jump_at=jump_at)


def run_right(ticks, jump_at=None):
    return command('RUN', direction=1, ticks=ticks, jump_at=jump_at)


# The three-window manual walkthrough, with fixed answers supplied by the fixture.
PROGRAMS = {
    'SPECTRA': ([run_right(80)], [run_right(36, 0), command('WAIT', ticks=6), command('COLLECT')], [run_right(44)]),
    'PYRA': ([command('VENT'), run_right(32)], [run_right(65, 16)], [run_right(47)]),
    'FLUX': ([command('REROUTE'), run_right(48)], [run_right(52, 0)], [run_right(28)]),
}


class HydrogenProfileTests(unittest.IsolatedAsyncioTestCase):
    async def test_both_levels_reach_the_checkpoint_over_mock_transport(self):
        for name, level in (('dev-bridge-hydrogen-v2', 'low'), ('dev-bridge-hydrogen-medium-v2', 'medium')):
            with self.subTest(name=name):
                await self.exercise_profile(name, level)

    async def exercise_profile(self, name, level):
        profile = load_profile(name)
        clients = []
        flux_calls = []
        inputs = {}

        async def handle(http_request):
            body = json.loads(http_request.content)
            gemini = http_request.url.host == 'generativelanguage.googleapis.com'
            if gemini:
                self.assertEqual(http_request.url.path, '/v1beta/models/gemini-4-hydrogen:generateContent')
                self.assertEqual(http_request.headers['x-goog-api-key'], 'dummy-gemini')
                config = body['generationConfig']
                self.assertEqual(config['thinkingConfig'], {'thinkingLevel': level.upper()})
                self.assertEqual(config['maxOutputTokens'], profile.settings.max_output_tokens)
                parts = body['contents'][0]['parts']
                self.assertEqual(parts[0]['inlineData']['mimeType'], 'image/png')
                image = base64.b64decode(parts[0]['inlineData']['data'], validate=True)
                prompt = json.loads(parts[1]['text'])
                self.assertEqual(prompt['role'], 'FLUX')
                self.assertEqual(config['responseJsonSchema'], response_schema(prompt['phase']))
                flux_calls.append((prompt['window'], prompt['phase']))
            else:
                self.assertEqual(str(http_request.url), 'https://api.openai.com/v1/responses')
                self.assertEqual(body['model'], 'gpt-6-luna')
                self.assertNotIn('reasoning', body)
                self.assertNotIn('thinkingConfig', body)
                parts = body['input'][0]['content']
                self.assertEqual(parts[0]['type'], 'input_image')
                prefix = 'data:image/png;base64,'
                self.assertTrue(parts[0]['image_url'].startswith(prefix))
                image = base64.b64decode(parts[0]['image_url'][len(prefix):], validate=True)
                prompt = json.loads(parts[1]['text'])
                self.assertIn(prompt['role'], {'SPECTRA', 'PYRA'})
            window, phase, role = (prompt[key] for key in ('window', 'phase', 'role'))
            self.assertEqual(len(parts), 2)
            self.assertNotIn((window, phase, role), inputs)
            inputs[window, phase, role] = image, prompt['observation']
            reply = {'window': window, 'request_id': prompt['request_id']}
            if phase == 'commit':
                reply.update(actions=PROGRAMS[role][window - 1], notes='')
            else:
                self.assertEqual(phase, 'broadcast')
                reply['message'] = ''
            text = json.dumps(reply)
            if gemini:
                return httpx.Response(200, json={
                    'candidates': [{'finishReason': 'STOP', 'content': {'parts': [{'text': text}]}}],
                    'usageMetadata': {'promptTokenCount': 256, 'candidatesTokenCount': 64, 'thoughtsTokenCount': 16},
                })
            return httpx.Response(200, json={
                'status': 'completed', 'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': text}]}],
                'usage': {'input_tokens': 256, 'output_tokens': 64},
            })

        def create_client(provider, model, api_key, **options):
            client = httpx.AsyncClient(transport=httpx.MockTransport(handle), follow_redirects=False)
            clients.append(client)
            return HTTPAgent(provider, model, api_key, client=client, **options)

        def mock_factory(selected):
            self.assertEqual(selected, profile)
            return make_live_agents(selected, {'OPENAI_API_KEY': 'dummy-openai', 'GEMINI_API_KEY': 'dummy-gemini'})

        with TemporaryDirectory() as tmp:
            out = Path(tmp) / 'mock-match'
            try:
                with (patch.object(driver, 'make_live_agents', side_effect=mock_factory),
                      patch('parallax_relay.realtime.settings.HTTPAgent', side_effect=create_client),
                      patch.object(httpx.AsyncHTTPTransport, 'handle_async_request',
                                   side_effect=AssertionError('real HTTP is forbidden')) as network):
                    session = driver.Session(out, 'live', profile.settings, profile=profile, paced=False)
                    await session._run()
                    network.assert_not_called()
            finally:
                for client in clients:
                    await client.aclose()
            self.assertEqual(len(clients), 3)
            self.assertTrue(session.result['completed'], session.result)
            self.assertEqual((session.result['window'], session.result['tick']), (3, 281))
            self.assertEqual(flux_calls, [(w, phase) for w in range(1, 4) for phase in ('broadcast', 'commit')])
            self.assertEqual(replay(out)['identity_status'], 'bound')
            rows = [json.loads(line) for line in (out / 'private.jsonl').read_text(encoding='utf-8').splitlines()]
            observations = {(row['data']['sample_window'], row['data']['role']): row['data']
                            for row in rows if row['kind'] == 'role_observation'}
            self.assertEqual(len(inputs), 18)
            world = initial_world()
            for window in range(1, 4):
                expected = {
                    'PYRA': ('thermal-bloom-v1', render_thermal_bloom(sample_pyra_thermal(world))),
                    'FLUX': ('circuit-relief-v1', render_circuit_relief(sample_flux_circuit(world))),
                    'SPECTRA': ('optical-schematic-v1', observe(world, 'SPECTRA', window, profile.settings).image_png),
                }
                for role, (sensor_format, png) in expected.items():
                    record = observations[window, role]
                    for phase in ('broadcast', 'commit'):
                        image, hud = inputs[window, phase, role]
                        self.assertTrue(image == png, f'{role} window {window} {phase} PNG')
                        self.assertEqual(hud, record['hud'])
                        self.assertEqual((hud['role'], hud['sensor_format'], hud['sample_tick']),
                                         (role, sensor_format, world.tick))
                    self.assertTrue((out / 'feeds' / f'{window}-{role}.png').read_bytes() == png, f'{role} saved PNG')
                    self.assertEqual(record['image_sha256'], hashlib.sha256(png).hexdigest())
                programs = {role: PROGRAMS[role][window - 1] for role in expected}
                for offset in range(profile.settings.window_ticks):
                    step(world, programs, offset)
                    if world.completed:
                        break
            config, = [row['data'] for row in rows if row['kind'] == 'configuration']
            self.assertEqual(config['players']['FLUX']['thinking_level'], level)
            self.assertNotIn('thinking_level', config['players']['PYRA'])
            budget, = [row['data']['summary'] for row in rows if row['kind'] == 'budget']
            self.assertEqual((budget['calls_started'], budget['reserved_calls'], budget['unknown_usage_calls']), (18, 0, 0))
            self.assertEqual(budget['reported_reasoning_output_tokens'], 96)
