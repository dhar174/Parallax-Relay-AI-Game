# Two-route fallback comparison with balanced trial order · November 30, 2026

The 32 paced offline trials ran serially from clean revision `49e55b6` on
Windows with Python 3.12. Each pair used the same viable route, cutoff, and
FLUX callout condition. Within each of the four route and cutoff combinations,
each policy ran first in two of the four pairs. The [original comparison](2026-11-29-two-route-fallbacks.md)
preserves the earlier timings and records its route-dependent run order.

The host kept the viable route in world state. The controllers received pacing,
delay, and fallback options. FLUX read the circuit clue from its own image.
Both policies used one broadcast, frozen discussion and commit, 120-tick action
windows at 60 Hz, and a five-window cap. In the silence control FLUX still
committed actions. All trials used local fixtures and made zero provider calls.

```bash
python scripts/compare_two_route_fallbacks.py --out runs/two-route-fallbacks-20261130
```

## Extraction and timing

Each cell lists `guess-left / hold-one-window`. W4 means extraction at tick 406,
W5 means extraction at tick 526, and `limit` means the run stopped at tick 600
with the team still in the room. Wall seconds include local journal writes.
Each cell contains one matched pair.

| Cutoff | First FLUX delay | Left viable | Right viable |
| --- | --- | --- | --- |
| 10 s | 5 s | W4 15.44 s / W4 15.22 s | W4 15.16 s / W4 15.22 s |
| 10 s | 15 s | W4 20.20 s / W5 23.03 s | W5 23.09 s / W5 23.06 s |
| 10 s | 25 s | W4 20.20 s / W5 23.05 s | W5 23.00 s / W5 22.97 s |
| 10 s | Silent | W4 10.59 s / W5 13.53 s | limit 14.64 s / limit 14.67 s |
| 20 s | 5 s | W4 15.38 s / W4 15.16 s | W4 15.20 s / W4 15.28 s |
| 20 s | 15 s | W4 25.22 s / W4 25.27 s | W4 25.22 s / W4 25.25 s |
| 20 s | 25 s | W4 30.16 s / W5 33.11 s | W5 32.77 s / W5 33.27 s |
| 20 s | Silent | W4 10.53 s / W5 13.58 s | limit 14.34 s / limit 14.61 s |

- **Callout in window 1.** Both policies issued identical action plans in all
  six pairs and extracted in window 4.
- **Callout in window 2, right viable.** Holding prevented six wrong-motor
  approaches across three pairs. Both policies extracted in window 5. Paired
  elapsed times were within about half a second.
- **Callout in window 2, left viable.** Holding added one action window and
  a median of 2.84 wall seconds across three pairs.
- **Permanent silence.** Holding added a window when left was viable. Both
  policies reached the five-window limit in all four right-viable runs.

Keep `guess-left` as the default for this room. Holding saves an unnecessary
approach when a fresh callout directs the team right. Sustained silence on the
right still needs a recovery strategy.

Twenty-eight trials extracted. All 32 recordings replayed with bound identities.
The journals verified 143 shared action starts and 429 sampled image hashes.
The local `summary.json` records each run's timing, route choice, wrong approaches,
and terminal outcome.
