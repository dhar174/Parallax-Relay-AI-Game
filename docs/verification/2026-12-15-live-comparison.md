# Phase 2C.8 · Bounded Two Route latency comparison

The [comparison runbook](../REALTIME_DEMO.md#prepare-the-two-route-latency-comparison)
defines the opt-in arms, preflight, limits, and reporting command. Each
arm uses the current illustrated feeds and the standard Two Route
broadcast and commitment contract.

## Offline verification

- With an empty credential environment, all three preflights reported their
  intended settings and zero calls started. The right-circuit compact arm
  quoted $0.0613676 for its first phase against a $1 local estimate.
- Seven focused tests passed. The OpenAI and Gemini request adapters ran
  all three arms on each circuit over HTTP mock transport. Both robots
  using Luna and the robot using Hydrogen Low received their saved HUD
  and PNG for each window. The two adaptive arms shared identical current
  inputs. Compact history changed older HUDs while preserving the recorded
  actions and released dialogue.
- All six runs extracted after 24 synthetic calls apiece. On each circuit,
  fixed play took 406 physics ticks and each adaptive arm took 129.
  The games kept simultaneous starts and synchronized vent and reroute.
  Physics replay independently verified every finished run.
- Tests reject incompatible launch and worker options and exercise
  budget refusal, request timeout, and cancellation. The report retains
  evidence from interrupted runs without computing deltas for the affected
  pairs. Mixing the left and right circuits suppresses the affected delta.

These runs use deterministic controllers and simulated provider replies.
Phase 2C.9 measures actual model latency, cooperation, and usage.


## Verification recovery

The initial browser run passed 63 of 64 tests. The manual viewer's
second tab timed out waiting for its run ID. A separate Chromium capture
overlapped this run and hit Windows paging-file exhaustion. The isolated
rerun passed the manual viewer test. The initial Python discovery run
reported six Git subprocess errors and six Windows link skips across
602 tests. All six failed cases passed in a focused rerun with the
inherited Git configuration overrides disabled. Full verification uses
that setting and runs the Chromium and Python checks sequentially.

The December 14 live Two Route recording still replays with a bound
identity and a completed checkpoint at tick 324. Dependency consistency,
compilation, both mock game modes, and curated room certificates passed.


## Final offline checks

The isolated Chromium rerun passed all 64 tests with zero skips. The
read-only comparison spectator showed the adaptive match finishing at tick
129 with 277 idle ticks skipped. The three rendered player panels matched
their corresponding saved provider-mock inputs pixel for pixel.

Full Python discovery exited with code 0. Its summary was
`Ran 602 tests in 557.555s` and `OK (skipped=6)`. The passing rerun used the
corrected Git command environment. All verification through this point used
offline fixtures.
