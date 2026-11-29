# Raised Span live run with illustrated player inputs · November 29, 2026

One approved match used `dev-bridge-hydrogen-v2` with separate `gpt-6-luna` contexts
for SPECTRA and PYRA and `gemini-4-hydrogen` with low thinking for FLUX.
The recorded source was the local working tree based on `60a36b7`,
with uncommitted changes. The recording identifies the `realtime-player-v3`
contract and its role-specific input formats.

| Role | Player input |
| --- | --- |
| SPECTRA | Optical schematic with the memory shard |
| PYRA | Thermal Bloom with the numbered heat meter and motor halo |
| FLUX | Circuit Relief with the console, bridge power trace, and optional energy cell |

Each model received its own 850 × 295 PNG and private HUD. Broadcast and commit
used the same sample from the opening tick of the decision window. The match
kept the profile's seven-window, 42-attempt, 20-second phase, 240-second wall
time, and $1.00 local estimate guards.

| Measurement | Recorded result |
| --- | --- |
| Finish | All three robots extracted in window 3 at tick 298 |
| Model attempts | 18 of 42 allowed, all successful |
| Plan rejections and timeouts | Zero |
| Slowest attempt | 10.297 seconds |
| Estimated cost from recorded usage | $0.0700829 |

Deterministic replay reproduced the completed checkpoint with a bound recording
identity. All nine saved player-input PNGs matched their recorded SHA-256 values
and the images regenerated from the sampled states at ticks 0, 120, and 240.

The earlier Hydrogen Low run with schematic inputs reached extraction in
window 4 at tick 421 with 24 attempts. These are two individual runs in one
development room. The November 29 run exercised the illustrated inputs live.
FLUX submitted no rejected plan, so that run did not exercise its private
rejection feedback.

See the [Hydrogen profile checks](2026-11-28-raised-span-hydrogen-v2.md) and
[offline player-input verification](2026-11-28-raised-span-player-inputs.md).
