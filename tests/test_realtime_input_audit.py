"""The offline comparison detects differences in actual assembled inputs."""
from dataclasses import replace
import unittest

from parallax_relay.realtime.observations import observe
from parallax_relay.realtime.physics import initial_world
from parallax_relay.realtime.settings import Settings
from parallax_relay.realtime.wire import make_request
from tools.browser.audit_reactive import receipt


class InputReceiptTest(unittest.TestCase):
    def test_random_request_identity_is_ignored_but_role_inputs_are_not(self):
        settings = Settings()
        observation = observe(initial_world(), 'SPECTRA', 1, settings)
        request = make_request(observation, 'broadcast', (), (), 'first note', 1, 'first-id', settings)
        reference = receipt(request)
        self.assertEqual(reference, receipt(replace(request, request_id='another-id')))
        for changed in (
            replace(request, private_notes='different note'),
            replace(request, max_output_tokens=request.max_output_tokens + 1),
            replace(request, observation=replace(observation, image_png=observation.image_png + b'x')),
        ):
            with self.subTest(changed=type(changed).__name__):
                self.assertNotEqual(reference['request_sha256'], receipt(changed)['request_sha256'])


if __name__ == '__main__':
    unittest.main()
