# Phase 2C.10 · Offline Two Route regroup checkpoints

December 15, 2026

All 12 matches reached extraction. Both continuation policies skipped
routine discussions and regrouped when a robot requested it or a broadcast
reply was missing. Public-state continuation skipped one more discussion
than unanimous continuation when PYRA voted neutral.

## Matched comparisons

Both circuits ran a quiet walk and a walk with checkpoints under each policy,
with full history in every arm. The fixture uses the same Two Route geometry,
illustrated sensor feeds, and 120-tick action cap throughout. SPECTRA takes
short moves on the final bank to expose repeated decision windows.

The results in each row apply independently to the left and right circuits.

| Scenario | Policy | Skipped windows | Attempts | Saved attempts per match |
|---|---|---|---:|---:|
| Quiet walk | Full discussion | None | 60 | 0 |
| Quiet walk | Unanimous continuation | 6, 8, 10 | 51 | 9 |
| Quiet walk | Public-state continuation | 6, 8, 10 | 51 | 9 |
| Walk with checkpoints | Full discussion | None | 60 | 0 |
| Walk with checkpoints | Unanimous continuation | 6 | 57 | 3 |
| Walk with checkpoints | Public-state continuation | 6, 10 | 54 | 6 |

In the checkpoint fixture, both continuation policies skip window 6 and
discuss in window 7. A synthetic thermal self-check in PYRA's private HUD
causes PYRA to request regrouping. The team discusses in window 8, where
FLUX's scripted broadcast returns a simulated timeout. The other two votes
publish without a replacement or stale FLUX vote, and the team discusses
again in window 9. PYRA then votes neutral. Only public-state continuation
skips window 10.

## Verification

Across the matrix, 120 decision windows produced 360 verified role PNGs
and 666 local model attempts. The six expected FLUX broadcast timeouts were
the only non-successful attempts. Both policies honored every required
regroup in the scenarios tested. For each circuit and scenario, all policies
matched the full-discussion observations, accepted action plans, shared
start ticks, physics effects and final state. Each replay reached extraction
at tick 172. The shared movement starts and same-tick motor operations held.

The focused Python suite passed 13 tests. The direct right-circuit CLI
fixture also extracted at tick 172 and passed independent replay.
The existing browser regroup regression, normal and fast mock campaigns,
dependency check and compilation passed. The final matrix reproduced the
initial matrix exactly. The timing tool rejected swapped left and right
traces before creating an output directory.
A focused regression checks that the synthetic cue preserves the sensor
PNGs and the other roles' HUDs.

## Historical timing projection

The report reused the matching circuit's fixed full-history recording from
the [Phase 2C.9 pilot](2026-12-15-live-pilot.md). It cycles measured phase
durations across the longer fixture. Each projection omits only the
broadcasts the policy actually skipped.

| Scenario | Circuit | Full discussion | Unanimous | Public-state |
|---|---|---:|---:|---:|
| Quiet walk | Left | 119.42 s | 108.39 s | 108.39 s |
| Quiet walk | Right | 174.77 s | 153.20 s | 153.20 s |
| Walk with checkpoints | Left | 119.42 s | 116.47 s | 112.70 s |
| Walk with checkpoints | Right | 174.77 s | 167.58 s | 160.39 s |

These are projected decision pauses from past measurements. The simulated
timeout tests scheduling only, with no modeled timeout wait. All current
responses were scripted, so the results do not establish actual model
latency or how reliably a live model requests regrouping.

Run the matrix with the [offline checkpoint guide](../REALTIME_DEMO.md#test-the-regroup-checkpoints).
The local matrix receipt is `runs/phase2c10/matrix-verified/comparison.json`.


## Full offline suite

Python discovery ran 604 tests in 552.599 seconds and exited with code 0.
There were no failures or errors. Six filesystem-link checks were skipped
because link creation was unavailable on this Windows host. The
1,318-line test log matched its saved exit receipt. The CLI, replay,
focused Chromium, dependency, compilation, and mock receipts all exited
with code 0.
