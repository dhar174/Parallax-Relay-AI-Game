# Raised Span player input verification — November 28, 2026

The mock HTTP test reproduced PYRA's previous schematic attachment before
the change. The updated `realtime-player-v3` requests carry these role-specific
850 × 295 PNGs with their `realtime-hud-v2` observations.

| Role | PNG | Observation `sensor_format` |
| --- | --- | --- |
| SPECTRA | Optical schematic with the shard | `optical-schematic-v1` |
| PYRA | Thermal Bloom with the heat meter and halo | `thermal-bloom-v1` |
| FLUX | Circuit Relief with the console, power trace, and optional energy cell | `circuit-relief-v1` |

`test_realtime_hydrogen.py` ran the Low and Medium Hydrogen profiles through
OpenAI and Gemini adapters backed by MockTransport. For both profiles it decoded
all 18 image attachments per run and matched them byte for byte to the expected
renderer and saved role feed. Every request HUD matched its private observation
record, including the role, sensor format, and sample tick. Broadcast and
commit shared the same sampled PNG and HUD. Both scripted runs reached the
checkpoint in window 3 at tick 281 with the one-attempt-per-phase profile limits.
The test denies real HTTP. The adapter regression also checked every role and
phase, format retries, and role-local history through OpenAI, Gemini, and
Anthropic mock HTTP.

The launcher path `python -m parallax_relay.realtime --offline test --communication-rounds 1`
used the reactive controller over mock HTTP and reached the checkpoint in window
3 at tick 288 with 18 attempts. Deterministic replay verified that recording and
the earlier Hydrogen Low recording. All nine new PNGs decoded successfully, and
their SHA-256 hashes matched the private observation rows for windows 1–3 at
sample ticks 0, 120, and 240. The example PNGs are in the local ignored recording
at `runs/raised-span-player-inputs-offline-20261128/feeds/`.

The dashboard loads the same saved images under **Choose view → Player inputs**.
The final Windows checks reported 523 Python tests with six skips and no
failures, 58 passing Chromium checks, and 77 passing workbench checks. Both
turn-based scripted mocks reached victory with seven turns, five energy, and
scores of 100.

The turn-based fixture continues serving its schematic PNGs. Provider
interpretation of the illustrated PNGs remains unmeasured. Every provider
response in these checks came from a local fixture.
