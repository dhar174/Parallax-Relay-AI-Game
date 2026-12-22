"""Test-only hash receipts at the actual offline reactive-agent boundary.

Only the per-attempt random request ID is excluded. No prompt, HUD, image or
private note content is written by this instrument, and live mode is rejected.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=True,
                                     allow_nan=False, separators=(',', ':')).encode()).hexdigest()


def receipt(request):
    prompt = json.loads(request.prompt_text())
    del prompt['request_id']  # Fresh UUID per attempt; never affects the fixture's decisions.
    image_hash = hashlib.sha256(request.observation.image_png).hexdigest()
    contract = request.wire_contract()
    content = {'prompt': prompt, 'image_sha256': image_hash, 'wire_contract': contract,
               'max_output_tokens': request.max_output_tokens, 'include_image': request.include_image,
               'condition': request.condition}
    return {'role': request.role, 'phase': request.phase, 'window': request.window,
            'prompt_sha256': digest(prompt), 'image_sha256': image_hash,
            'contract_sha256': digest(contract), 'request_sha256': digest(content),
            'has_public_votes': bool(prompt.get('public_votes'))}


def main(argv):
    if (argv[:4] != ['--offline', 'reactive', '--spectate', '--adaptive'] or
            not (len(argv) == 6 and argv[4] == '--out' or
                 len(argv) == 8 and argv[4:7] == ['--discussion', 'every', '--out'])):
        raise SystemExit('This test helper accepts only the paired offline reactive fixture.')
    output = Path(argv[-1]) / 'request_hashes.jsonl'
    from parallax_relay.realtime.players import ReactiveAgent
    from parallax_relay.realtime.__main__ import main as launch

    original = ReactiveAgent.respond

    async def audited(self, request):
        with output.open('a', encoding='utf-8') as stream:
            stream.write(json.dumps(receipt(request), sort_keys=True) + '\n')
        return await original(self, request)

    ReactiveAgent.respond = audited
    return launch(argv)


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
