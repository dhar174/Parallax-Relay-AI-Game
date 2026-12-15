# Illustrated player feeds · December 14, 2026

New runs in Raised Span, the two-route development room, and the turn-based
catalog use 850 × 295 illustrated PNGs for all three roles. They use the same
source artwork as the real-time spectator, composed at the actual sampled
positions. SPECTRA sees optical landmarks and shards, PYRA sees thermal
readings, and FLUX sees circuits and energy cells. The view shows the entire
current room with a fixed camera. The spectator's camera and animation playback
are independent.

These six paced offline trials used the normal real-time Session and its
local controllers. The 10- and 20-second settings are phase cutoffs. Silent
FLUX returned empty broadcasts and continued submitting actions. The follow
option was enabled in the four silent trials.

| Case | Phase cutoff | Outcome | Saved role PNGs |
| --- | --- | --- | ---: |
| Right viable, silent FLUX reached the motor | 10 s | Extracted at tick 526 | 15 |
| Right viable, silent FLUX stayed between motors | 10 s | Window limit at tick 600 | 15 |
| Right viable, silent FLUX reached the motor | 20 s | Extracted at tick 526 | 15 |
| Right viable, silent FLUX stayed between motors | 20 s | Window limit at tick 600 | 15 |
| Left viable, normal callout | 10 s | Extracted at tick 406 | 12 |
| Raised Span | 10 s | Extracted at tick 288 | 9 |

The stopped cases waited without venting. All six recordings replayed through
their recorded stop. The audit compared 81 saved PNGs against their journal
hashes and verified 27 shared action starts. The November 29 Raised Span and
December 14 two-route historical live recordings still replayed through ticks
298 and 324 with bound run identities. This verification made zero provider
calls.

For a paced two-route session, run the command below and select **Start**.
Add `--stop-flux-at-fork` for the stationary control.

```bash
python -m parallax_relay.realtime --offline two-route --spectate --viable-route right --suppress-callout --follow-flux --phase-timeout 10
```

In the spectator, **Choose view → Player inputs** opens the saved image for the
sampled window. The role's PNG and HUD are also recorded under the local run
directory. Keep full recordings private.
