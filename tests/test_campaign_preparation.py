"""Preparation receipts must bound the approved design without running trials."""
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / 'scripts/prepare_campaign.py'


class CampaignPreparationTests(unittest.TestCase):
    def command(self, *args):
        return subprocess.run([sys.executable, str(SCRIPT), *map(str, args)],
                              cwd=ROOT, capture_output=True, text=True)

    def test_cli_diagnoses_preparation_failures_without_printing_inputs(self):
        from scripts import prepare_campaign as prep
        for error, code, message in (
            (MemoryError('private'), 1, 'insufficient memory'),
            (FileExistsError('private'), 2, 'already exists'),
            (OSError(12, 'private'), 2, 'errno=12'),
            (ValueError('private'), 2, 'validation'),
        ):
            with (self.subTest(message=message), patch.object(prep, 'write_bundle', side_effect=error),
                  redirect_stderr(StringIO()) as err, redirect_stdout(StringIO()) as out):
                self.assertEqual(prep.main(['prepare', '--out', 'unused']), code)
                self.assertIn(message, err.getvalue())
                self.assertNotIn('private', err.getvalue())
                self.assertEqual(out.getvalue(), '')

    def test_cli_diagnoses_receipt_drift_without_accepting_it(self):
        from scripts import prepare_campaign as prep
        receipt = {'source': {'status': 'dirty'}, 'environment': {'value': {'status': 'complete'}}}
        with tempfile.TemporaryDirectory() as temp:
            (Path(temp) / 'receipt.json').write_text(json.dumps(receipt), encoding='utf-8')
            for field, label in (('source', 'source'), ('environment', 'environment'), ('other', 'receipt')):
                changed = {**receipt, field: 'private'}
                with (self.subTest(field=field), patch.object(prep, 'build_bundle', return_value=({}, changed)),
                      redirect_stderr(StringIO()) as err, redirect_stdout(StringIO()) as out):
                    self.assertEqual(prep.main(['check', '--bundle', temp]), 2)
                    self.assertIn(label + ' mismatch', err.getvalue())
                    self.assertNotIn('private', err.getvalue())
                    self.assertEqual(out.getvalue(), '')

    def test_preparation_counts_approved_assignments_and_every_baseline(self):
        # Dropping deduplication, baselines, an arm, or retries changes exposure.
        with tempfile.TemporaryDirectory() as temp:
            bundle = Path(temp) / 'candidate'
            result = self.command('prepare', '--out', bundle)
            self.assertEqual(result.returncode, 0, result.stderr)
            receipt = json.loads((bundle / 'receipt.json').read_text())
            for stage, trials, models, baselines, calls, provider_attempts in (
                ('qualification', 15, 15, 0, 432, 432),
                ('pilot', 330, 225, 105, 57024, 38880),
                ('confirmatory', 3660, 2700, 960, 632448, 466560),
            ):
                row = receipt['stages'][stage]
                self.assertEqual((row['trials'], row['model_trials'], row['baseline_trials'], row['max_calls']),
                                 (trials, models, baselines, calls))
                self.assertEqual(row['max_provider_attempts'], provider_attempts)
                spec = json.loads((bundle / row['spec_file']).read_text())
                self.assertEqual(spec['campaign_max_calls'], calls)
                self.assertEqual(row['assignments'], 3)
                self.assertEqual(spec['campaign_max_estimated_cost_usd'], models * spec['match']['max_estimated_cost_usd'])
                self.assertEqual(spec['match']['max_estimated_cost_usd'],
                                 0.65 if stage == 'qualification' else 9.85)
                self.assertEqual(spec['campaign_max_estimated_cost_usd'],
                                 {'qualification': 9.75, 'pilot': 2216.25, 'confirmatory': 26595.0}[stage])
                self.assertEqual(spec['roster'][0]['pricing']['input_per_million'], 0.1)
            self.assertFalse((bundle / 'registration.json').exists())
            self.assertFalse((bundle / 'ledger.jsonl').exists())

    def test_checker_rejects_tampering_and_existing_destination(self):
        # A matching receipt must never bless an edited candidate specification.
        with tempfile.TemporaryDirectory() as temp:
            bundle = Path(temp) / 'candidate'
            self.assertEqual(self.command('prepare', '--out', bundle).returncode, 0)
            self.assertEqual(self.command('check', '--bundle', bundle).returncode, 0)
            self.assertNotEqual(self.command('prepare', '--out', bundle).returncode, 0)
            spec = bundle / 'qualification.json'
            data = json.loads(spec.read_text())
            data['match']['max_attempts'] = 1
            spec.write_text(json.dumps(data))
            result = self.command('check', '--bundle', bundle)
            self.assertNotEqual(result.returncode, 0)

    def test_checker_rejects_json_numeric_type_drift_in_specs_and_receipt(self):
        # Python equality conflates 2/2.0 and 1/True; registration and hashes do not.
        from scripts import prepare_campaign as prep
        with tempfile.TemporaryDirectory() as temp:
            bundle = Path(temp) / 'candidate'
            prep.write_bundle(bundle)
            originals = {name: (bundle / name).read_text() for name in ('qualification.json', 'receipt.json')}
            cases = [('qualification.json', ('match', 'max_turns'), 2.0),
                     ('qualification.json', ('schema_version',), 2.0),
                     ('qualification.json', ('repetitions',), True),
                     ('receipt.json', ('schema_version',), True),
                     ('receipt.json', ('stages', 'qualification', 'trials'), 15.0)]
            for filename, keys, replacement in cases:
                with self.subTest(filename=filename, keys=keys, replacement=replacement):
                    data = json.loads(originals[filename])
                    target = data
                    for key in keys[:-1]:
                        target = target[key]
                    target[keys[-1]] = replacement
                    (bundle / filename).write_text(json.dumps(data))
                    with self.assertRaises(ValueError):
                        prep.check_bundle(bundle)
                    (bundle / filename).write_text(originals[filename])

    def test_source_and_profile_reject_duplicate_nested_keys(self):
        from scripts import prepare_campaign as prep
        with tempfile.TemporaryDirectory() as temp:
            for name, original_path, attribute, old, new in (
                ('source', prep.SOURCES, 'SOURCES',
                 '"input_per_million": 0.1',
                 '"input_per_million": 0.01, "input_per_million": 0.1'),
                ('profile', prep.PROFILE, 'PROFILE',
                 '"provider": "openai"',
                 '"provider": "anthropic", "provider": "openai"'),
            ):
                with self.subTest(file=name):
                    text = original_path.read_text()
                    mutated = text.replace(old, new, 1)
                    self.assertNotEqual(mutated, text)
                    path = Path(temp) / (name + '.json')
                    path.write_text(mutated)
                    with patch.object(prep, attribute, path), self.assertRaises(ValueError):
                        prep.load_inputs()

    def test_source_schema_version_requires_an_integer(self):
        from scripts import prepare_campaign as prep
        with tempfile.TemporaryDirectory() as temp:
            for version in (True, 1.0):
                with self.subTest(version=version):
                    source = json.loads(prep.SOURCES.read_text())
                    source['schema_version'] = version
                    path = Path(temp) / 'source.json'
                    path.write_text(json.dumps(source))
                    with patch.object(prep, 'SOURCES', path), self.assertRaises(ValueError):
                        prep.load_inputs()

    def test_checker_rejects_duplicate_nested_keys_in_spec_and_receipt(self):
        from scripts import prepare_campaign as prep
        specs, receipt = prep.build_bundle()
        with tempfile.TemporaryDirectory() as temp:
            bundle = Path(temp)
            for name, value in {**specs, 'receipt.json': receipt}.items():
                (bundle / name).write_text(json.dumps(value, indent=2))
            cases = (
                ('qualification.json', '"max_estimated_cost_usd": 0.65',
                 '"max_estimated_cost_usd": 0.01, "max_estimated_cost_usd": 0.65'),
                ('receipt.json', '"campaign_estimate_guard_usd": 9.75',
                 '"campaign_estimate_guard_usd": 0.01, "campaign_estimate_guard_usd": 9.75'),
            )
            # Reuse a real rebuilt result so the test exercises the checker at
            # both file boundaries without repeating the expensive worksheet.
            with patch.object(prep, 'build_bundle', return_value=(specs, receipt)):
                for filename, old, new in cases:
                    with self.subTest(file=filename):
                        path = bundle / filename
                        original = path.read_text()
                        mutated = original.replace(old, new, 1)
                        self.assertNotEqual(mutated, original)
                        path.write_text(mutated)
                        try:
                            with self.assertRaises(ValueError):
                                prep.check_bundle(bundle)
                        finally:
                            path.write_text(original)

    def test_write_readback_rejects_duplicate_nested_keys(self):
        from scripts import prepare_campaign as prep
        original_write = Path.write_text
        def write_ambiguous(path, content, *args, **kwargs):
            if path.name == 'qualification.json':
                changed = content.replace('"limit": 0.65', '"limit": 0.01, "limit": 0.65', 1)
                self.assertNotEqual(changed, content)
                content = changed
            return original_write(path, content, *args, **kwargs)
        with tempfile.TemporaryDirectory() as temp, \
             patch.object(prep, 'build_bundle', return_value=({'qualification.json': {'limit': 0.65}}, {})), \
             patch.object(prep, 'check_bundle'), patch.object(Path, 'write_text', new=write_ambiguous):
            with self.assertRaises(ValueError):
                prep.write_bundle(Path(temp) / 'candidate')

    def test_receipt_leaves_operational_approval_gates_unverified(self):
        from scripts import prepare_campaign as prep
        _, receipt = prep.build_bundle()
        self.assertEqual(receipt.get('operational_planning'), {
            'status': 'not_started', 'offline_diagnostic_evidence': 'not_started',
            'time_projection': 'not_started', 'storage_projection': 'not_started',
            'disk_free_check': 'not_started', 'provider_account_quota': 'unverified',
            'planned_q_output_paths': 'not_started', 'exact_q_command': 'not_started',
            'launch_checkpoint': 'not_started', 'heartbeat': 'not_started'})

    def test_cache_write_scenario_prices_openai_input_without_changing_nominal_rates(self):
        from decimal import Decimal
        from scripts import prepare_campaign as prep
        from parallax_relay.budget import Budget
        from parallax_relay.config import MatchSettings
        from parallax_relay.protocol import AgentRequest, Observation, Usage, ROLES
        rate_builder = getattr(prep, 'quotation_rates', None)
        self.assertTrue(callable(rate_builder), 'Missing explicit quotation-only pricing scenario')
        _, _, roster = prep.load_inputs()
        players = dict(zip(ROLES, roster))
        for override, expected in ((None, Decimal('.0105')), (0.125, Decimal('.013'))):
            with self.subTest(openai_input_rate=override):
                rates = rate_builder(players, openai_input_rate=override)
                budget = Budget(MatchSettings(), rates)
                request = AgentRequest(Observation('SPECTRA', 0, '{}', b''), 'commit')
                ticket = budget.reserve_phase({'SPECTRA': request})['SPECTRA']
                ticket.start()
                ticket.settle(Usage(100000, 1000))
                ticket.release()
                self.assertEqual(budget.spent, expected)
                self.assertEqual(rates['FLUX'].input_per_million, 0.3)
        self.assertEqual(players['SPECTRA']['pricing']['input_per_million'], 0.1)

    def test_worksheet_covers_unicode_history_and_complete_retry_phases(self):
        # Forgetting escaping, history, image reserve, or whole-phase retries
        # would understate the maximum retained local reservation exposure.
        with tempfile.TemporaryDirectory() as temp:
            bundle = Path(temp) / 'candidate'
            result = self.command('prepare', '--out', bundle)
            self.assertEqual(result.returncode, 0, result.stderr)
            receipt = json.loads((bundle / 'receipt.json').read_text())
            q = receipt['stages']['qualification']['nominal_configured_rate_scenario']['worksheet']
            p = receipt['stages']['pilot']['nominal_configured_rate_scenario']['worksheet']
            self.assertGreater(q['maximum_request_input_quote_tokens'], 50000)
            self.assertGreater(p['maximum_request_input_quote_tokens'], q['maximum_request_input_quote_tokens'])
            self.assertLess(p['maximum_request_input_quote_tokens'], 272000)
            self.assertGreater(p['retained_quote_bound_usd'], q['retained_quote_bound_usd'])
            for row in (q, p):
                self.assertGreaterEqual(row['match_guard_usd'], row['retained_quote_bound_usd'])
                self.assertEqual(row['phase_retry_attempts'], 6)
                self.assertTrue(row['cost_is_estimate_not_billing_guarantee'])
            for stage in ('qualification', 'pilot', 'confirmatory'):
                row = receipt['stages'][stage]
                nominal = row['nominal_configured_rate_scenario']
                scenario = row.get('all_openai_input_at_cache_write_rate')
                self.assertIsNotNone(scenario, 'Nominal input rates omit possible cache-write premiums')
                self.assertGreater(scenario['worksheet']['retained_quote_bound_usd'], nominal['worksheet']['retained_quote_bound_usd'])
                self.assertEqual(scenario['worksheet']['maximum_request_input_quote_tokens'],
                                 nominal['worksheet']['maximum_request_input_quote_tokens'])
                self.assertGreater(scenario['campaign_guard_usd'], nominal['campaign_guard_usd'])
                self.assertGreaterEqual(row['campaign_estimate_guard_usd'], scenario['campaign_guard_usd'])
                self.assertGreaterEqual(row['match_estimate_guard_usd'], scenario['worksheet']['match_guard_usd'])

    def test_smoke_profile_cannot_silently_change_approved_common_limits(self):
        # Reusing a later smoke profile must not silently change the Q/P/C plan.
        from scripts import prepare_campaign
        with tempfile.TemporaryDirectory() as temp:
            profile = json.loads((ROOT / 'configs/live_smoke.json').read_text())
            profile['config']['match']['max_attempts'] = 3
            path = Path(temp) / 'profile.json'
            path.write_text(json.dumps(profile))
            with patch.object(prepare_campaign, 'PROFILE', path):
                with self.assertRaisesRegex(ValueError, 'approved common limits'):
                    prepare_campaign.load_inputs()

    def test_frozen_check_rejects_dirty_source_without_spending_authority(self):
        # Merely checking a preview cannot promote dirty development to a frozen review.
        from scripts import prepare_campaign
        with tempfile.TemporaryDirectory() as temp, patch('parallax_relay.campaign.collect_source',
                return_value={'status': 'dirty', 'revision': '0' * 40, 'reason': None}):
            bundle = Path(temp) / 'candidate'
            prepare_campaign.write_bundle(bundle)
            with self.assertRaisesRegex(ValueError, 'Clean source'):
                prepare_campaign.check_bundle(bundle, require_clean=True)

    def test_envelope_dominates_valid_unicode_replies_and_huge_action_integers(self):
        # Small ASCII-only examples must not conceal real accepted reply sizes.
        from dataclasses import asdict
        from scripts import prepare_campaign as prep
        from parallax_relay.budget import Budget
        from parallax_relay.config import MatchSettings, Rates
        from parallax_relay.protocol import AgentRequest, ChatMessage, Observation, ROLES, parse_reply
        from parallax_relay.state import initial_world, public_hud
        message = '\U0010ffff' * 400
        notes = '\U0010ffff' * 1000
        reply = parse_reply(json.dumps({'turn': 11,
            'action': {'kind': 'REROUTE', 'direction': -(10 ** 3999), 'steps': 10 ** 3999},
            'notes': notes}, ensure_ascii=False), 'commit', 11)
        messages = tuple(ChatMessage(r, 11, phase, message)
                         for phase in ('broadcast', 'negotiate') for r in ROLES)
        rates = {r: Rates(input_per_million=0.3, output_per_million=2.5) for r in ROLES}
        settings = MatchSettings(max_output_tokens=4096)
        actual, envelopes = {}, {}
        for role in ROLES:
            hud = public_hud(initial_world(), role)
            history = [{'turn': 10, 'your_observation': hud,
                'public_messages': [asdict(m) for m in messages],
                'your_action': asdict(reply.action.to_engine()), 'events': []}] * 4
            actual[role] = AgentRequest(Observation(role, 11, json.dumps(hud), b''), 'commit',
                messages=messages, history_json=json.dumps(history), private_notes=notes,
                max_output_tokens=4096)
            envelopes[role] = prep.envelope(role, 11, 'commit', 'full', 4)
        actual_tickets = Budget(settings, rates).reserve_phase(actual)
        upper_tickets = Budget(settings, rates).reserve_phase(envelopes)
        for role in ROLES:
            self.assertGreaterEqual(upper_tickets[role].quote, actual_tickets[role].quote)


if __name__ == '__main__':
    unittest.main()
