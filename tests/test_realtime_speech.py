import asyncio
from base64 import b64encode
from contextlib import asynccontextmanager
from io import BytesIO
import json
import os
from threading import Event, Thread
import unittest
from unittest.mock import patch
import wave
from argparse import Namespace

import httpx

from parallax_relay.realtime.__main__ import _launcher_speech, main
from parallax_relay.realtime.server import SpectatorServer
from parallax_relay.realtime.speech import (
    ENDPOINT, MODEL, PREVIEWS, SPEECH_KEY_ENV, OpenAISpeech, SpeechError, SpeechLimits, SpeechResult, SpeechService,
    estimate_microdollars,
)


def event(kind, **fields):
    return json.dumps({'type': kind, **fields})


def audio_events(line, *, status='completed', usage=None):
    ids = {'response_id': 'resp_1', 'item_id': 'item_1', 'content_index': 0, 'output_index': 0}
    return [
        event('session.created'),
        event('session.updated'),
        event('response.created', response={'id': 'resp_1'}),
        event('response.output_audio.delta', delta=b64encode(b'\0\0' * 24).decode(), **ids),
        event('response.output_audio_transcript.done', transcript=line, **ids),
        event('response.done', response={'id': 'resp_1', 'status': status, 'usage': usage}),
    ]


def complete_usage():
    return {
        'input_tokens': 110, 'output_tokens': 25, 'total_tokens': 135,
        'input_token_details': {'text_tokens': 110, 'audio_tokens': 0, 'cached_tokens': 10,
                                'cached_tokens_details': {'text_tokens': 10, 'audio_tokens': 0}},
        'output_token_details': {'text_tokens': 5, 'audio_tokens': 20},
    }


class MockSocket:
    def __init__(self, replies):
        self.replies = iter(replies)
        self.sent = []
        self.connections = []
        self.closed = False

    @asynccontextmanager
    async def connect(self, url, *, headers):
        self.connections.append((url, headers))
        try:
            yield self
        finally:
            self.closed = True

    async def recv(self):
        reply = next(self.replies, None)
        if reply is None:
            await asyncio.Future()
        return reply

    async def send(self, value):
        self.sent.append(json.loads(value))


class RealtimeWireTests(unittest.TestCase):
    def test_sends_one_text_line_with_no_tools_and_releases_only_checked_wave(self):
        line = 'Move 2 steps to the right bridge.'
        socket = MockSocket(audio_events(line, usage=complete_usage()))
        speech = OpenAISpeech('synthetic-voice-key', MODEL, connect=socket.connect)
        output = speech.synthesize(line, 'cedar', Event())
        self.assertTrue(socket.closed)
        self.assertEqual(socket.connections, [(ENDPOINT, {'Authorization': 'Bearer synthetic-voice-key'})])
        self.assertEqual([event['type'] for event in socket.sent], ['session.update', 'response.create'])
        session, response = socket.sent[0]['session'], socket.sent[1]['response']
        self.assertEqual(session['audio']['output']['voice'], 'cedar')
        self.assertIsNone(session['audio']['input']['turn_detection'])
        self.assertEqual(response['conversation'], 'none')
        self.assertEqual(response['tools'], [])
        self.assertEqual(response['output_modalities'], ['audio'])
        self.assertEqual(response['input'], [
            {'type': 'message', 'role': 'user', 'content': [{'type': 'input_text', 'text': line}]}
        ])
        self.assertEqual(output.billed_microdollars, 473)
        with wave.open(BytesIO(output.audio)) as wav:
            self.assertEqual((wav.getnchannels(), wav.getsampwidth(), wav.getframerate()), (1, 2, 24000))
            self.assertEqual(wav.getnframes(), 24)

    def test_rejects_absent_changed_added_incomplete_and_wrong_response_audio(self):
        line = 'Move 2 steps to the right bridge.'
        for label, replies in [
            ('missing', audio_events(line)[:4] + audio_events(line)[5:]),
            ('route', audio_events(line.replace('right', 'left'))),
            ('number', audio_events(line.replace('2', '3'))),
            ('extra', audio_events(line + ' Hurry.')),
            ('incomplete', audio_events(line, status='incomplete')),
            ('canceled', audio_events(line, status='cancelled')),
            ('wrong-ID', [*audio_events(line)[:4],
                          audio_events(line)[4].replace('resp_1', 'resp_2'), *audio_events(line)[5:]]),
            ('bad PCM', [*audio_events(line)[:3], audio_events(line)[3].replace('AAAAAAAA', '!!!!'),
                         *audio_events(line)[4:]]),
        ]:
            with self.subTest(label=label):
                socket = MockSocket(replies)
                with self.assertRaises(SpeechError):
                    OpenAISpeech('fake', MODEL, connect=socket.connect).synthesize(line, 'cedar', Event())
                self.assertTrue(socket.closed)

    def test_hanging_response_times_out_and_can_send_cancel_before_teardown(self):
        stop = Event()

        class HangingSocket(MockSocket):
            async def recv(self):
                result = await super().recv()
                if json.loads(result)['type'] == 'response.created':
                    stop.set()
                return result

        socket = HangingSocket(audio_events('Wait.')[:3])
        with self.assertRaisesRegex(SpeechError, 'timed out'):
            OpenAISpeech('fake', MODEL, connect=socket.connect, seconds=.12).synthesize('Wait.', 'coral', stop)
        self.assertEqual(socket.sent[-1], {'type': 'response.cancel', 'response_id': 'resp_1'})
        self.assertTrue(socket.closed)

    def test_handshake_timeout_rate_limit_and_key_redaction(self):
        for status in (401, 429, 500):
            @asynccontextmanager
            async def failed(*args, **kwargs):
                class Failure(Exception):
                    response = type('Response', (), {'status_code': status})()
                raise Failure('private key synthetic-voice-key with raw response')
                yield
            with self.subTest(status=status), self.assertRaises(SpeechError) as caught:
                OpenAISpeech('synthetic-voice-key', MODEL, connect=failed).synthesize('Wait.', 'coral', Event())
            self.assertNotIn('synthetic-voice-key', str(caught.exception))
            self.assertEqual(caught.exception.status, 429 if status == 429 else 502)

        @asynccontextmanager
        async def hanging(*args, **kwargs):
            await asyncio.Future()
            yield
        with self.assertRaisesRegex(SpeechError, 'timed out'):
            OpenAISpeech('fake', MODEL, connect=hanging, seconds=.03).synthesize('Wait.', 'cedar', Event())


def consent(source, generation=1, *, imported=False, allowed=True, import_allowed=False):
    return {'action': 'consent', 'viewer': 'viewer1', 'source': source, 'generation': generation,
            'run': 'run1', 'imported': imported, 'allowed': allowed, 'import_allowed': import_allowed}


def synth(source, generation=1, *, request='request1', kind='manual', **fields):
    return {'action': 'synthesize', 'viewer': 'viewer1', 'source': source, 'generation': generation,
            'request_id': request, 'kind': kind, 'voice': 'coral', 'role': 'PYRA', **fields}


def lookup(run, seq, role):
    return 'Heat is clear.' if (run, seq, role) == ('run1', 5, 'PYRA') else None


class Adapter:
    model = MODEL
    configured = True

    def __init__(self):
        self.calls = []

    def synthesize(self, text, voice, canceled):
        self.calls.append((text, voice))
        return SpeechResult(b'wave-fixture')


class VoiceServiceTests(unittest.TestCase):
    def test_only_trusted_journal_line_or_fixed_preview_can_be_synthesized(self):
        adapter = Adapter()
        service = SpeechService(adapter, SpeechLimits(MODEL, 4, 100000))
        with self.assertRaisesRegex(SpeechError, 'Enable OpenAI'):
            service.dispatch(synth('A', seq=5), lookup)
        service.dispatch(consent('A'), lookup)
        for body in (synth('A', seq=4), synth('A', seq=5, text='Never expose player secret'),
                     synth('A', kind='preview', text='Forbidden')):
            with self.assertRaises(SpeechError):
                service.dispatch(body, lookup)
        self.assertEqual(adapter.calls, [])
        service.dispatch(synth('A', seq=5), lookup)
        service.dispatch(synth('A', kind='preview'), lookup)
        self.assertEqual(adapter.calls, [('Heat is clear.', 'coral'), (PREVIEWS['PYRA'], 'coral')])

    def test_pending_request_retains_slot_and_estimate_across_recording_replacement(self):
        entered, release, ended = Event(), Event(), Event()
        calls, verdicts = [], []
        class DelayedAdapter(Adapter):
            def synthesize(self, text, voice, canceled):
                calls.append(text)
                if text == 'Line A':
                    entered.set()
                    if not release.wait(2):
                        raise AssertionError('test transport not released')
                    if canceled.is_set():
                        ended.set()
                return SpeechResult(b'wave-fixture', 1)
        service = SpeechService(DelayedAdapter(), SpeechLimits(MODEL, 2, 100000))
        service.dispatch(consent('A', imported=True, import_allowed=True), lookup)
        def run():
            try:
                service.dispatch(synth('A', seq=5, text='Line A'), lookup)
            except SpeechError as exc:
                verdicts.append(exc.status)
        worker = Thread(target=run)
        worker.start()
        try:
            self.assertTrue(entered.wait(1))
            service.dispatch(consent('B', 2, imported=True), lookup)
            with self.assertRaisesRegex(SpeechError, 'Allow this recording'):
                service.dispatch(synth('B', 2, seq=5, text='Line B'), lookup)
            service.dispatch(consent('B', 3, imported=True, import_allowed=True), lookup)
            with self.assertRaisesRegex(SpeechError, 'still settling'):
                service.dispatch(synth('B', 3, seq=5, text='Line B'), lookup)
            self.assertEqual(service.reserved_microdollars, estimate_microdollars('Line A'))
        finally:
            release.set()
            worker.join(timeout=2)
        self.assertTrue(ended.is_set())
        self.assertEqual(verdicts, [409])
        with self.assertRaisesRegex(SpeechError, 'Enable OpenAI'):
            service.dispatch(synth('A', seq=5, text='Line A'), lookup)
        service.dispatch(synth('B', 3, seq=5, text='Line B'), lookup)
        with self.assertRaisesRegex(SpeechError, 'budget'):
            service.dispatch(synth('B', 3, seq=6, text='Line C'), lookup)
        self.assertEqual(calls, ['Line A', 'Line B'])
        self.assertEqual(service.reserved_microdollars, estimate_microdollars('Line A') + 1)

    def test_only_matching_complete_usage_reconciles_and_frees_available_budget(self):
        line = lookup('run1', 5, 'PYRA')
        estimate = estimate_microdollars(line)
        for case in ('complete', 'missing', 'partial', 'inconsistent', 'wrong response'):
            with self.subTest(case=case):
                usage = complete_usage()
                if case == 'missing':
                    usage = None
                elif case == 'partial':
                    del usage['input_token_details']['cached_tokens_details']
                elif case == 'inconsistent':
                    usage['output_token_details']['text_tokens'] = True
                replies = audio_events(line, usage=usage)
                if case == 'wrong response':
                    replies[-1] = replies[-1].replace('resp_1', 'other')
                    replies.append(audio_events(line)[-1])
                socket = MockSocket(replies)
                service = SpeechService(OpenAISpeech('fake', MODEL, connect=socket.connect),
                                        SpeechLimits(MODEL, 2, estimate + 473))
                service.dispatch(consent('A'), lookup)
                service.dispatch(synth('A', seq=5), lookup)
                self.assertEqual(service.reserved_microdollars, 473 if case == 'complete' else estimate)
                self.assertEqual(service.attempts, 1)
                if case != 'complete':
                    with self.assertRaisesRegex(SpeechError, 'budget'):
                        service.dispatch(synth('A', seq=5, request='again'), lookup)
                else:
                    socket.replies = iter(audio_events(line, usage=complete_usage()))
                    service.dispatch(synth('A', seq=5, request='again'), lookup)
                    self.assertEqual(service.reserved_microdollars, 946)
                    self.assertEqual(service.attempts, 2)

    def test_room_switch_and_restart_cancel_old_run_but_preserve_an_independent_import(self):
        class Session:
            def __init__(self, run):
                self.run = run

            def status(self):
                return {'mode': 'reactive', 'status': 'ended', 'run_id': self.run}

            def events(self, after):
                return {'run_id': self.run, 'events': [
                    {'kind': 'dialogue', 'seq': 5, 'role': 'PYRA', 'text': 'Old public line.'}
                ]}

            def close(self):
                pass

        for path, fields in (('/api/restart', {}), ('/api/room', {'room_id': 'B'})):
            with self.subTest(path=path):
                entered, finish, canceled = Event(), Event(), Event()
                verdicts = []

                class SlowAdapter(Adapter):
                    def synthesize(self, text, voice, stop):
                        if text == 'Old public line.':
                            entered.set()
                            if not finish.wait(3):
                                raise AssertionError('test did not release mock')
                            if stop.is_set():
                                canceled.set()
                        return SpeechResult(b'fixture', 1)

                service = SpeechService(SlowAdapter(), SpeechLimits(MODEL, 5, 100000))
                factories = {'A': lambda: Session('run2'), 'B': lambda: Session('run2')}
                with SpectatorServer(Session('run1'), speech=service, room_sessions=factories) as server:
                    post = lambda body: service.dispatch(body, server.released_speech)
                    post(consent('A'))
                    post(dict(consent('import', imported=True, import_allowed=True), viewer='different'))

                    def held_request():
                        try:
                            post(synth('A', seq=5))
                        except SpeechError as exc:
                            verdicts.append(exc.status)

                    worker = Thread(target=held_request)
                    worker.start()
                    try:
                        self.assertTrue(entered.wait(2))
                        self.assertEqual(server.control(path, {'run_id': 'run1', **fields}), (200, {'run_id': 'run2'}))
                        with self.assertRaisesRegex(SpeechError, 'Enable OpenAI'):
                            post(synth('A', kind='preview', request='stale'))
                        with self.assertRaisesRegex(SpeechError, 'source has changed'):
                            post(consent('A', 2))
                        post(dict(consent('B', 3), run='run2'))
                        with self.assertRaisesRegex(SpeechError, 'still settling'):
                            post(synth('B', 3, kind='preview'))
                        self.assertEqual(post(dict(synth('import', seq=7, text='Imported line.'), viewer='different')),
                                         b'fixture')
                        self.assertEqual(service.reserved_microdollars, estimate_microdollars('Old public line.') + 1)
                    finally:
                        finish.set()
                        worker.join(timeout=3)
                    self.assertFalse(worker.is_alive())
                    self.assertTrue(canceled.is_set())
                    self.assertEqual(verdicts, [409])
                    self.assertEqual(post(synth('B', 3, kind='preview', request='new')), b'fixture')
                    self.assertEqual(service.reserved_microdollars, estimate_microdollars('Old public line.') + 2)

    def test_cancel_before_dispatch_missing_key_markup_and_estimate_exhaustion_fail_closed(self):
        adapter = Adapter()
        service = SpeechService(adapter, SpeechLimits(MODEL, 4, 1))
        service.dispatch(consent('A', imported=True, import_allowed=True), lookup)
        service.dispatch({'action': 'cancel', 'viewer': 'viewer1', 'source': 'A', 'generation': 1,
                          'request_id': 'request1'}, lookup)
        with self.assertRaisesRegex(SpeechError, 'canceled'):
            service.dispatch(synth('A', seq=4, text='Wait.'), lookup)
        with self.assertRaisesRegex(SpeechError, 'cannot be spoken'):
            service.dispatch(synth('A', request='request2', seq=4, text='<speak>Wait.</speak>'), lookup)
        with self.assertRaisesRegex(SpeechError, 'budget'):
            service.dispatch(synth('A', request='request2', seq=4, text='Wait.'), lookup)
        adapter.configured = False
        with self.assertRaisesRegex(SpeechError, 'credential is missing'):
            service.dispatch(synth('A', kind='preview'), lookup)
        self.assertEqual(adapter.calls, [])
        self.assertEqual(service.attempts, 0)

    def test_launcher_uses_only_separate_masked_or_env_speech_key(self):
        args = Namespace(speech_provider='openai', speech_model=None, speech_key='env',
                         speech_max_requests=2, speech_max_microdollars=20000)
        with patch.dict(os.environ, {'OPENAI_API_KEY': 'synthetic-player', 'GEMINI_API_KEY': 'synthetic-gemini'},
                        clear=True):
            self.assertFalse(_launcher_speech(args).status()['configured'])
            with patch.dict(os.environ, {SPEECH_KEY_ENV: 'synthetic-voice-key'}):
                status = _launcher_speech(args).status()
                self.assertTrue(status['configured'])
                self.assertNotIn('synthetic', repr(status))
            args.speech_key = 'prompt'
            with patch('parallax_relay.realtime.__main__.getpass', return_value='synthetic-voice-key') as prompt:
                self.assertTrue(_launcher_speech(args).status()['configured'])
                prompt.assert_called_once()
        with self.assertRaises(SystemExit), patch('sys.stderr', new=__import__('io').StringIO()):
            main(['--check', '--profile', 'two-route', '--speech-provider', 'openai'])

    def test_loopback_speech_endpoint_requires_token_and_does_not_serve_private_text(self):
        class Session:
            def status(self):
                return {'mode': 'reactive', 'status': 'running', 'run_id': 'run1'}
            def events(self, after):
                return {'run_id': 'run1', 'events': [
                    {'kind': 'private', 'seq': 4, 'role': 'PYRA', 'text': 'private-marker'},
                    {'kind': 'dialogue', 'seq': 5, 'role': 'PYRA', 'text': 'Heat is clear.'},
                ]}
            def close(self):
                pass
        adapter = Adapter()
        service = SpeechService(adapter, SpeechLimits(MODEL, 4, 100000))
        with SpectatorServer(Session(), speech=service) as server:
            worker = Thread(target=server.serve_forever)
            worker.start()
            try:
                with httpx.Client(base_url=server.url, trust_env=False) as client:
                    token = client.get('/api/status').json()['token']
                    self.assertEqual(client.post('/api/speech', json=consent('A')).status_code, 403)
                    client.headers['X-Relay-Token'] = token
                    self.assertEqual(client.post('/api/speech', json=consent('A')).status_code, 200)
                    self.assertEqual(client.post('/api/speech', json=synth('A', seq=4)).status_code, 400)
                    good = client.post('/api/speech', json=synth('A', seq=5))
                    self.assertEqual((good.status_code, good.headers['Content-Type'], good.content),
                                     (200, 'audio/wav', b'wave-fixture'))
                    self.assertEqual(adapter.calls, [('Heat is clear.', 'coral')])
            finally:
                server.shutdown()
                worker.join(timeout=2)


if __name__ == '__main__':
    unittest.main()
