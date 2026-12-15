# Two-route action windows · December 14, 2026

Keep the 120-tick limit for now. Across three paced offline replays the team
extracted after the same 178 ticks of activity (2.97 seconds). Increasing the
window to 180 or 240 ticks added 2 or 4 seconds of idle physics respectively.

## Results

| Window | Shared starts | Extraction | Active | Idle | Active share of simulation | Paced elapsed |
|---|---|---|---|---|---|---|
| 120 ticks | 1, 121, 241 | 324 | 178 | 146 | 54.9% | 43.468 s |
| 180 ticks | 1, 181, 361 | 444 | 178 | 266 | 40.1% | 45.437 s |
| 240 ticks | 1, 241, 481 | 564 | 178 | 386 | 31.6% | 47.360 s |

An active tick means at least one robot changed position or a vent, reroute
or shard collection succeeded. Concurrent activity counts once. Every successful
interaction overlapped movement in this trace. SPECTRA moved on 100 ticks,
PYRA on 92 and FLUX on 109. No robot fell. All three final states matched the
source after excluding the tick number.

| Decision window | Last active tick in window | Idle ticks at 120 / 180 / 240 |
|---|---|---|
| 1. Approach the right motor | 27 | 93 / 153 / 213 |
| 2. Vent, power, collect and land | 67 | 53 / 113 / 173 |
| 3. Regroup at extraction | 84 | 0 / 0 / 0 |

All idle ticks came at the ends of windows 1 and 2. The engine stopped on
extraction in window 3. The final committed program in window 2 ended after
58 ticks, but FLUX was airborne until tick 67. A rule that advances discussion
as soon as commands end would interrupt the jump.

## Method

The source was the successful live right-circuit match recorded on clean
`f5a3552` with `dev-two-route-hydrogen-v1`. The original took 44.547 seconds,
including 37.983 seconds in six frozen broadcast and commitment phases.
The [offline runner](../../scripts/compare_two_route_windows.py) reuses
released speech, accepted programs and each measured attempt delay. Private
notes are omitted. Each role responds concurrently through the existing
coordinator. Physics runs at 60 Hz with four commands and eight action points
per robot. The comparison used one serial run per setting in ascending order,
with no provider calls or changes to the live settings.

| Source window and phase | SPECTRA | PYRA | FLUX | Recorded phase |
|---|---:|---:|---:|---:|
| 1 broadcast | 2.703 s | 3.046 s | 4.203 s | 4.250 s |
| 1 commit | 4.968 s | 3.718 s | 4.672 s | 4.968 s |
| 2 broadcast | 4.266 s | 2.547 s | 3.985 s | 4.281 s |
| 2 commit | 13.468 s | 2.421 s | 9.703 s | 13.468 s |
| 3 broadcast | 2.046 s | 3.109 s | 3.421 s | 3.453 s |
| 3 commit | 4.172 s | 7.547 s | 2.593 s | 7.563 s |

All 54 local responses succeeded. The maximum absolute deviation from a
recorded attempt delay was 17 ms. Phase durations include barrier overhead.
Paced elapsed time includes local sampling, scheduling and journaling. The
live and offline hosts have different startup and recording costs. Holding
the original phase times fixed and adding only physics gives 43.383, 45.383
and 47.383 seconds. These normalized values isolate the window effect.

The verifier reproduced each offline recording with a bound identity. The
120-tick run matched all 324 source state hashes. All three schedules used
the original programs throughout and stopped in the third window.

## Reproduce locally

From the checkout root with the locked Python environment, pass the original
local recording and a fresh output directory. The original is private and
excluded from Git.

```bash
python scripts/compare_two_route_windows.py runs/two-route-live-20261214-right --out runs/window-comparison
python -m parallax_relay.realtime --verify-record runs/window-comparison/120
python -m parallax_relay.realtime --verify-record runs/window-comparison/180
python -m parallax_relay.realtime --verify-record runs/window-comparison/240
```

Read `summary.json` for the comparison. The numbered directories hold
local physics schedules and timing journals. Keep these private. The
[regression tests](../../tests/test_two_route_pacing.py) generate an independent
left-circuit fixture and require no previous recordings.

## Limits and next experiment

One recorded decision sequence cannot show how models would adapt to longer
windows. Under the current rules eight points buy at most 120 ticks of drive,
or 90 with a jump. SPECTRA and FLUX used all eight points in window 2, and
PYRA used all eight in window 3. Increasing the tick limit alone does not
raise that movement budget.

The next offline experiment should compare the 120-tick baseline with a shared
early finish when all robots are settled, no pending command can change state,
and the only remaining controls are neutral. Preserve intermediate waits,
airborne motion and synchronized starts. Even eliminating all 146 stationary
ticks here would save at most 2.43 seconds. The largest remaining delay was
SPECTRA's second commitment at 13.468 seconds.
