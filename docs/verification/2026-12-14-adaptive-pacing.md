# Phase 2B · Shared early finishes · December 14, 2026

**Test six quiet ticks with the illustrated spectator next.** This saved 47
ticks (0.783 seconds) on the recorded right route and gave the team 100 ms
of stillness after FLUX landed. Immediate settlement saved five more ticks,
but left only one tick for the stationary motor interaction on the scripted
left route. Visual readability still needs a browser check. The live profile
and session loop retain their fixed 120-tick windows.

## Recorded right route

Using the same successful right-circuit recording from clean `f5a3552` as
[Phase 2A](2026-12-14-two-route-window-pacing.md), the offline coordinator
replayed released speech, accepted programs and measured response delays.
Each policy ran once in the order shown with three concurrent players per
phase. The recording used schematic inputs. No provider requests were made.

| Policy | Window ticks | Total ticks | Idle ticks | Active share | Physics saved | Fixed phases + physics | Paced elapsed |
|---|---|---:|---:|---:|---:|---:|---:|
| Fixed | 120 / 120 / 84 | 324 | 146 | 54.94% | 0.000 s | 43.383 s | 43.735 s |
| Immediate | 120 / 68 / 84 | 272 | 94 | 65.44% | 0.867 s | 42.516 s | 42.984 s |
| Six quiet ticks | 120 / 73 / 84 | 277 | 99 | 64.26% | 0.783 s | 42.600 s | 42.766 s |
| Twelve quiet ticks | 120 / 79 / 84 | 283 | 105 | 62.90% | 0.683 s | 42.700 s | 42.813 s |

The earlier 2.43-second upper bound included SPECTRA's explicit 93-tick
WAIT after 27 ticks of driving. The experiment honors that instruction. In
window two, commands ended on tick 58, FLUX landed on 67 and its pose returned
to idle on 68. Window three ended on extraction. The six-tick schedule
started the team on ticks 1, 121 and 194.

All four schedules preserved 178 movement ticks, three decisions, six phases,
18 successful offline responses, one vent, one reroute, one shard collection,
zero blocked actions and victory. An active tick includes any position change
or successful interaction, counted once even when they overlap. Idle ticks
include explicit waits. Active share is a fraction of simulation time.

Compare policies by adding the recorded 37.983 seconds of discussion and
commitment to physics time at 60 Hz. Paced elapsed includes local scheduling,
sampling and journal writes. Maximum absolute delay error across 72 offline
responses was 93 ms. One paced run per policy cannot reliably distinguish
small differences in wall time or predict how models will adapt to new inputs.

## Shared decision rule

The [settlement check](../../parallax_relay/realtime/pacing.py) runs after
each physics step. All commands must have elapsed, including intermediate
and trailing waits. Even cancelled programs retain their time allocation.
Every robot must be grounded, stationary and idle with side contact cleared.
Idle windows, blocked attempts alone and returns to the starting positions
without a successful interaction keep the full window to avoid accelerating
the next request cycle.

Immediate settlement ends on the first eligible step. The other adaptive
policies count consecutive event-free, settled ticks after the last explicit
command. The first idle tick after a landing can count. The 120-tick cap still
applies if a jump continues into the next window. Victory ends play immediately.

The [runner](../../scripts/compare_two_route_windows.py) checked all 324
fixed state hashes against the recorded source. For every shortened window
it advances a copy through the omitted ticks, rejecting any event or change
in full replay state except the clock. It requires matching activity,
interactions, decisions, response counts and outcome. Independent readback
of all eight journals matched every end-of-window state including hidden
motor and recovery state, and every event by window and offset, against
each route's source after excluding absolute ticks. All replays had bound
identities. No premature interruptions were found.

## Scripted left route and edge cases

A fresh left-circuit offline session with zero first-callout delay supplied
four windows and 24 local responses. These replays ran without sleeping.
Savings are simulation seconds only.

| Policy | Window ticks | Total ticks | Idle ticks | Active share | Physics saved |
|---|---|---:|---:|---:|---:|
| Fixed | 120 / 120 / 120 / 46 | 406 | 295 | 27.34% | 0.000 s |
| Immediate | 17 / 1 / 49 / 46 | 113 | 2 | 98.23% | 4.883 s |
| Six quiet ticks | 22 / 7 / 54 / 46 | 129 | 18 | 86.05% | 4.617 s |
| Twelve quiet ticks | 28 / 13 / 60 / 46 | 147 | 36 | 75.51% | 4.317 s |

All four extracted after 110 movement ticks and one additional active tick
for the stationary vent and reroute. The shard was collected and no actions
were blocked. The [regressions](../../tests/test_adaptive_pacing.py) cover
delayed and failed interactions, repeated idle windows, full-budget drives,
falls, respawns, cancellation and jumps across a boundary. A sweep with a
jumping FLUX compares every legal RUN length from 1 through 90 in both
directions on both circuits. All 1,080 adaptive comparisons matched the
fixed event kinds and offsets and final recovery state, excluding the clock.

## Where the time went

The original 44.547-second match spent 11.984 seconds broadcasting and 25.999
seconds committing. The second commitment took 13.468 seconds. PYRA's attempt
was 11.047 seconds shorter than SPECTRA's and FLUX's was 3.765 seconds shorter.
These differences overlap. Across six phases the summed gaps from the
longest attempt were 6.250 seconds for SPECTRA, 15.485 for PYRA and 9.296 for
FLUX. The gaps in `summary.json` approximate waiting and exclude dispatch skew.

After the graphics changes land, check motor readability, landing transitions
and simultaneous resampling with six quiet ticks. Reassess commitment latency
with illustrated inputs before selecting live defaults. New live measurements
require separate authorization.

## Reproduce offline

Use the locked environment and a fresh destination. The original recording
is private and excluded from Git. Omitting `--adaptive` retains the Phase 2A
comparison of fixed 120-, 180- and 240-tick windows.

```bash
python scripts/compare_two_route_windows.py runs/two-route-live-20261214-right --adaptive --out runs/two-route-adaptive
python -m parallax_relay.realtime --verify-record runs/two-route-adaptive/settle-6
python -m unittest discover -s tests -p 'test_*pacing.py' -v
```

The output includes `summary.json` and private journals under `fixed`,
`immediate`, `settle-6` and `settle-12`. Tests generate their own fixtures.
