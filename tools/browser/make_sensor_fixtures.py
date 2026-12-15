"""Static samples for the spectator tests. No turn resolution, credentials or network."""
import asyncio
import base64
from hashlib import sha256
import json
from pathlib import Path
import sys

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from parallax_relay.observations import observe
from parallax_relay.orchestrator import MatchResult
from parallax_relay.protocol import AgentRequest, ROLES
from parallax_relay.providers import HTTPAgent
from parallax_relay.recording import Recorder
from parallax_relay.rooms import rooms
from parallax_relay.state import initial_world


async def capture(destination):
    hashes = {}

    def inspect(request):
        body = json.loads(request.content)
        if 'contents' in body:
            encoded = body['contents'][0]['parts'][0]['inlineData']['data']
            reply = {'candidates': [{'content': {'parts': [{'text': '{}'}]}, 'finishReason': 'STOP'}]}
        else:
            encoded = body['input'][0]['content'][0]['image_url'].split(',', 1)[1]
            reply = {'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': '{}'}]}]}
        sent.append(base64.b64decode(encoded, validate=True))
        return httpx.Response(200, json=reply)

    async with httpx.AsyncClient(transport=httpx.MockTransport(inspect)) as client:
        for room in rooms():
            world = initial_world(room.id)
            samples = {r: observe(world, r) for r in ROLES}
            out = destination / room.id
            recorder = Recorder(out, {'room': room.id, 'mode': 'programmatic'})
            recorder.begin_turn(world, samples)
            hashes[room.id] = {}
            for role, sample in samples.items():
                sent = []
                provider, model = ('gemini', 'gemini-4-hydrogen') if role == 'FLUX' else ('openai', 'gpt-6-luna')
                agent = HTTPAgent(provider, model, 'offline-only', client=client)
                await agent.respond(AgentRequest(sample, 'commit'))
                recorded = (out / f'turn_00_{role.lower()}.png').read_bytes()
                if sent != [recorded] or recorded != sample.image_png:
                    raise ValueError(f'Sensor mismatch in {room.id} for {role}')
                hashes[room.id][role] = sha256(recorded).hexdigest()
            # A partial turn displays the native viewer without simulating a held-out match.
            result = MatchResult(world, 'static_fixture', [], [], {}, phases=[{'turn': 0, 'phase': 'commit'}])
            recorder.finish(result)
    print(json.dumps(hashes))


if __name__ == '__main__':
    asyncio.run(capture(Path(sys.argv[1])))
