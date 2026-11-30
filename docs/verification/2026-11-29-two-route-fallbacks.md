# Two-route fallback comparison · November 29, 2026

The 32 paced offline cases ran serially from clean revision `3d64f43` on
Windows with Python 3.12. Each pair used the same viable route, phase cutoff,
and FLUX callout condition. The original run always put `guess-left` first
when left was viable and `hold-one-window` first when right was viable. The
wall-clock differences in this report may reflect run order as well as policy.
Both policies used one broadcast, frozen physics during discussion and commit,
120-tick action windows at 60 Hz, and a five-window limit. FLUX responded quickly
from window 2 onward in the delayed cases. In the silent cases it returned
empty broadcasts and continued committing actions. No provider calls were made.

```bash
python scripts/compare_two_route_fallbacks.py --out runs/two-route-fallbacks-20261129
```

## Extraction and timing

Each cell gives `guess-left / hold-one-window`. `W4` means extraction at tick
406, `W5` means extraction at tick 526, and `limit` means the match ended at
tick 600 without extraction. Times are wall seconds from session start to the
recorded outcome and include local journal writes. Each cell comes from one
matched pair.

| Cutoff | First FLUX delay | Left viable | Right viable |
| --- | --- | --- | --- |
| 10 s | 5 s | W4 15.41 s / W4 15.34 s | W4 15.41 s / W4 15.47 s |
| 10 s | 15 s | W4 20.27 s / W5 23.30 s | W5 23.44 s / W5 23.05 s |
| 10 s | 25 s | W4 20.47 s / W5 23.20 s | W5 23.34 s / W5 23.39 s |
| 10 s | Silent | W4 10.59 s / W5 13.61 s | limit 14.38 s / limit 14.30 s |
| 20 s | 5 s | W4 15.39 s / W4 15.47 s | W4 15.34 s / W4 15.47 s |
| 20 s | 15 s | W4 25.30 s / W4 25.36 s | W4 25.34 s / W4 25.50 s |
| 20 s | 25 s | W4 30.33 s / W5 33.42 s | W5 33.00 s / W5 33.22 s |
| 20 s | Silent | W4 10.44 s / W5 13.44 s | limit 14.59 s / limit 14.64 s |

## Route choices

- **Callout in window 1.** Both policies issued identical plans in all six
  pairs. SPECTRA and PYRA approached the viable motor immediately. All 12
  matches extracted in window 4.
- **Callout in window 2, right viable.** Holding prevented six wrong-motor
  approaches across three pairs. SPECTRA and PYRA stayed at the fork in window
  1 and went right on FLUX's fresh callout in window 2. Under `guess-left`, both
  went left in window 1 and redirected in window 2. Every match extracted in
  window 5. The paired elapsed differences were within 0.40 seconds.
- **Callout in window 2, left viable.** The left guess staged both teammates
  correctly in window 1. Holding delayed extraction by one window, a median
  of 3.03 wall seconds across the three pairs.
- **Permanent silence.** The hold ended after window 1, then both teammates
  tried left. With left viable, holding delayed extraction from window 4 to
  window 5 at both cutoffs. With right viable, all four runs stopped at the
  window limit. PYRA approached the left motor while FLUX remained on the right.

Keep `guess-left` as the default for this room. A one-window hold is useful when
avoiding a wrong approach matters. A recovery policy for sustained silence would
need to help the team converge on the viable motor.

All 32 recordings replayed with bound identities, including the four coherent
window-limit outcomes. The journals verified 143 shared action starts and 429
sampled PNG hashes. Swapping the viable route changed only FLUX's opening input
image. The runner's local `summary.json` records the first admitted callout,
first-broadcast wait, each robot's opening move and first motor, wrong approaches,
elapsed time, and terminal result for each case. A motor approach counts when a
robot enters that motor's staging area at a window checkpoint.
