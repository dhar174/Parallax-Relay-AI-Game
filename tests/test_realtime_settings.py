from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
import sys
import unittest
from unittest.mock import patch

from pydantic import ValidationError

from parallax_relay.config import ConfigError
from parallax_relay.realtime import __main__ as cli
from parallax_relay.realtime.settings import Settings, describe_profile, load_profile, make_live_agents
from parallax_relay.realtime.supervise import supervise_command


class SettingsTests(unittest.TestCase):
    def test_profile_is_offline_and_has_proposed_limits(self):
        with patch('parallax_relay.realtime.settings.HTTPAgent', side_effect=AssertionError('network client')):
            profile = load_profile('dev-bridge-live-v1')
            description = describe_profile(profile)
        settings = profile.settings
        self.assertEqual((settings.max_windows, settings.window_ticks, settings.tick_rate, settings.action_points), (4, 120, 60, 8))
        self.assertEqual(settings.max_commands, 4)
        self.assertEqual((settings.max_calls, settings.max_attempts, settings.timeout_seconds, settings.wall_seconds), (36, 1, 20, 240))
        self.assertEqual((settings.communication_rounds, settings.clock_mode), (2, 'freeze'))
        self.assertEqual((settings.max_output_tokens, settings.image_token_reserve, settings.max_estimated_cost_usd), (4096, 8192, 1))
        self.assertEqual(profile.players['FLUX'].model, 'gemini-3.5-flash-lite')
        self.assertNotIn('api_key_env', json.dumps(description))
        self.assertTrue(description['prices_require_revalidation'])

    def test_invalid_values_and_unknown_profile(self):
        for values in ({'max_calls': 0}, {'wall_seconds': float('nan')}, {'max_attempts': True}, {'clock_mode': 'x'}):
            with self.subTest(values=values), self.assertRaises(ValidationError):
                Settings(**values)
        with self.assertRaises(ConfigError):
            load_profile('../not-a-profile')

    def test_v2_only_changes_windows_rounds_and_attempt_cap(self):
        original = load_profile('dev-bridge-live-v1')
        recovery = load_profile('dev-bridge-live-v2')
        self.assertEqual(recovery.settings.model_dump(), {
            **original.settings.model_dump(), 'max_windows': 7,
            'communication_rounds': 1, 'max_calls': 42,
        })
        self.assertEqual(recovery.players, original.players)
        self.assertEqual(recovery.prices_verified_date, original.prices_verified_date)

    def test_loader_rejects_valid_profile_under_wrong_name_and_changed_caps(self):
        original = load_profile('dev-bridge-live-v1')
        recovery = load_profile('dev-bridge-live-v2')
        for altered in (original, recovery.model_copy(update={
            'settings': recovery.settings.model_copy(update={'max_calls': 43}),
        })):
            with (self.subTest(profile=altered.name, max_calls=altered.settings.max_calls),
                  patch('parallax_relay.realtime.settings.Path.read_text', return_value=altered.model_dump_json()),
                  self.assertRaises(ConfigError)):
                load_profile('dev-bridge-live-v2')

    def test_hydrogen_presets_pin_flux_and_keep_v2_limits_and_teammates(self):
        baseline = load_profile('dev-bridge-live-v2')
        self.assertIsNone(baseline.players['FLUX'].thinking_level)
        for name, level in (('dev-bridge-hydrogen-v2', 'low'), ('dev-bridge-hydrogen-medium-v2', 'medium')):
            with self.subTest(name=name):
                profile = load_profile(name)
                self.assertEqual(profile.settings, baseline.settings)
                self.assertEqual(profile.players['SPECTRA'], baseline.players['SPECTRA'])
                self.assertEqual(profile.players['PYRA'], baseline.players['PYRA'])
                flux = profile.players['FLUX']
                self.assertEqual((flux.provider, flux.model, flux.thinking_level), ('gemini', 'gemini-4-hydrogen', level))
                self.assertEqual((flux.pricing.input_per_million, flux.pricing.output_per_million), (1.5, 7.5))
                receipt = cli.check_profile(profile)
                self.assertEqual(receipt['players']['FLUX']['thinking_level'], level)
                self.assertNotIn('thinking_level', receipt['players']['SPECTRA'])
                self.assertNotIn('api_key_env', json.dumps(receipt))
                self.assertEqual(receipt['calls_started'], 0)
                self.assertGreater(float(receipt['headroom_after_first_reservation_usd']), 0)

    def test_hydrogen_cannot_silently_change_the_model_or_thinking_level(self):
        profile = load_profile('dev-bridge-hydrogen-v2')
        for changes in ({'thinking_level': None}, {'thinking_level': 'medium'}, {'model': 'gemini-3.5-flash-lite'}):
            altered = profile.model_dump()
            altered['players']['FLUX'].update(changes)
            with (self.subTest(changes=changes),
                  patch('parallax_relay.realtime.settings.Path.read_text', return_value=json.dumps(altered)),
                  self.assertRaises(ConfigError)):
                load_profile(profile.name)

    def test_v2_preflight_reserves_opening_phase_without_starting_calls(self):
        output = StringIO()
        with (patch('parallax_relay.realtime.settings.HTTPAgent') as http_agent,
              patch.object(cli, 'supervise_command') as supervisor, redirect_stdout(output)):
            self.assertEqual(cli.main(['--profile', 'dev-bridge-live-v2', '--check']), 0)
        http_agent.assert_not_called()
        supervisor.assert_not_called()
        receipt = json.loads(output.getvalue())
        self.assertEqual(receipt['name'], 'dev-bridge-live-v2')
        self.assertEqual(receipt['settings'], load_profile('dev-bridge-live-v2').settings.model_dump())
        self.assertEqual(receipt['calls_started'], 0)
        self.assertGreater(float(receipt['first_phase_reserved_usd']), 0)
        self.assertGreater(float(receipt['headroom_after_first_reservation_usd']), 0)
        self.assertEqual(receipt['live_command'],
                         'python -m parallax_relay.realtime --live --profile dev-bridge-live-v2')

    def test_live_cli_rejects_an_unknown_profile_and_limit_overrides(self):
        for selection in (['--profile', 'unknown'], ['--profile', 'dev-bridge-live-v2', '--windows', '8']):
            with (self.subTest(selection=selection), patch.object(cli, 'supervise_command') as supervisor,
                  redirect_stderr(StringIO()), self.assertRaises(SystemExit) as error):
                cli.main(['--live', *selection])
            self.assertEqual(error.exception.code, 2)
            supervisor.assert_not_called()

    def test_offline_timing_defaults_by_mode(self):
        for mode, expected in (
            ('reactive', (1, 10.0)),
            ('manual', (2, 120.0)),
            ('baseline', (2, 5.0)),
            ('test', (2, 5.0)),
        ):
            with self.subTest(mode=mode):
                settings = Settings.offline(mode)
                self.assertEqual((settings.communication_rounds, settings.phase_timeout_seconds), expected)
                self.assertEqual(settings.clock_mode, 'freeze')
                self.assertIsNone(settings.max_estimated_cost_usd)

    def test_live_factory_requires_local_credentials_and_separate_clients(self):
        profile = load_profile('dev-bridge-live-v1')
        with self.assertRaises(ConfigError):
            make_live_agents(profile, {})
        with patch('parallax_relay.realtime.settings.HTTPAgent') as agent:
            result = make_live_agents(profile, {'OPENAI_API_KEY': 'dummy-a', 'GEMINI_API_KEY': 'dummy-b'})
            self.assertEqual(set(result), {'SPECTRA', 'PYRA', 'FLUX'})
            self.assertEqual(agent.call_count, 3)

    def test_supervisor_distinguishes_success_failure_and_timeout(self):
        ok = supervise_command([sys.executable, '-c', 'pass'], timeout_seconds=5)
        failed = supervise_command([sys.executable, '-c', 'raise SystemExit(7)'], timeout_seconds=5)
        timeout = supervise_command([sys.executable, '-c', 'import time; time.sleep(10)'], timeout_seconds=0.2, cleanup_seconds=1)
        self.assertEqual((ok.status, ok.exit_code), ('completed', 0))
        self.assertEqual((failed.status, failed.exit_code), ('child_failed', 7))
        self.assertEqual((timeout.status, timeout.exit_code), ('wall_timeout', 124))


if __name__ == '__main__':
    unittest.main()
