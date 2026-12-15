# Phase 2B · Campaign failure investigation and illustrated replay check

December 14, 2026 · Windows · Python 3.12.10

## Original failures

The initial full suite on `f5a3552` with local pacing changes ran 573 tests
in 677.503 seconds and exited 1 with one error, one failure and six skips.
The two affected campaign tests ran consecutively. Neither failure reached
its target assertion about the campaign design.

- **Frozen source.** During the second worksheet build, Python raised
  `MemoryError` while serializing a synthetic request in the budget calculation.
  Windows Resource Exhaustion Detector event 2004 at 22:11:02 UTC during the
  run showed 46,428,372,992 bytes committed against a 46,535,499,776-byte limit.
  That left about 102 MiB of system commit capacity. A Node process accounted
  for 29.23 GiB. The event does not establish which job launched that process.
  System memory pressure is the strongest explanation for this error.
- **Assignment and baseline counts.** The preparation subprocess exited 2
  before the test could read its receipt. The original CLI gave one message
  for filesystem, validation and receipt errors. A direct Python memory error
  would have escaped that handler. Other tests invoking the same fresh-directory
  preparation passed before and after this failure. Transient resource pressure
  could affect source or environment collection, but the original log cannot
  identify the underlying exception.

Both tests passed in separate processes on the original unchanged pacing
checkout before any fixes or Git integration. Neither failure reproduced.
There was no evidence of a pacing dependency in the failing worksheet path.

## Resolution and regression checks

After fast-forwarding the pacing branch to PR #71 (`fb7301d`), all six local
pacing files had identical hashes. The [preparation CLI](../../scripts/prepare_campaign.py)
now reports a safe error category, including whether the source, environment
or another part of the receipt changed. No raw exception text is printed.
The receipt comparison, clean-source requirement, exposure calculations and
budgets are unchanged. [Regression tests](../../tests/test_campaign_preparation.py)
inject memory, filesystem and validation errors and reject mismatched receipts.
Both diagnostic tests failed before the change and passed afterward.

| Independent test | Original checkout | Merged graphics and diagnostics |
|---|---:|---:|
| Frozen check rejects a dirty source | Pass, 21.924 s | Pass, 17.324 s |
| Approved assignments and every baseline | Pass, 16.013 s | Pass, 12.879 s |

The isolated reruns used the repository interpreter, one process at a time.

```bash
python -m unittest discover -s tests -p test_campaign_preparation.py -k test_frozen_check_rejects_dirty_source_without_spending_authority -v
python -m unittest discover -s tests -p test_campaign_preparation.py -k test_preparation_counts_approved_assignments_and_every_baseline -v
python -m unittest discover -s tests -p test_campaign_preparation.py -k test_cli_diagnoses -v
python -m unittest discover -s tests -p 'test_*pacing.py' -v
```

## Full recheck before session integration

On the merged graphics checkout with the pacing experiment and campaign
diagnostics, `python -m unittest discover -s tests -v` exited 0. It ran 581
tests in 652.051 seconds with six filesystem-link skips and no errors or
failures. Both previously failing campaign tests and both offline real-time
provider checks passed. The log and exit receipt are under
`runs/phase2b-pr71-verification/`.

## Recheck with illustrated inputs

All 13 focused pacing tests passed. A separate offline audit captured the
inputs at the recorded-player boundary for all four policies on the historical
right-route schedule and the scripted left-route schedule. Across 168 requests,
each role received a valid 850 × 295 illustrated PNG in the expected optical,
thermal or circuit format. All three roles shared one sample tick per window.
The three images were distinct and each role's PNG hash matched across
broadcast and commitment.

All eight physics replays matched their [pre-upgrade results](2026-12-14-adaptive-pacing.md),
including the complete final snapshot and tick. Six quiet ticks still saved
47 simulation ticks on the recorded right route and 277 on the scripted left.
These runs used the existing decisions with timing sleeps disabled. They do
not measure inference latency or model decisions on the new artwork. The
historical recording still contains its original schematics. Live pacing
remains fixed. No provider calls were made.

## Offline session and spectator integration

The [adaptive launcher](../REALTIME_DEMO.md#try-adaptive-action-windows)
now runs the six-tick policy through the real session loop. It is opt-in.
The browser reads the host checkpoints and never advances the simulation.

| Illustrated offline session | Fixed ticks | Adaptive window lengths | Adaptive ticks | Idle time removed at 60 Hz |
|---|---:|---|---:|---:|
| Two Route, right callout | 406 | 22, 7, 54, 46 | 129 | 277 ticks (4.617 s) |
| Raised Span, reactive | 288 | 50, 96, 48 | 194 | 94 ticks (1.567 s) |

Each pair of paced browser runs had the same accepted programs, consequences
by window and action offset, and final replay snapshot after excluding the
absolute tick. No time after victory counts as a saving. The controls are
local scripted or reactive players. These numbers describe simulation time
for those decisions and say nothing about new model response times.

In Two Route the team sampled together at ticks 0, 22, 29 and 83. Venting and
rerouting occurred on tick 23. The team took off at 84 and landed at 114.
SPECTRA collected the shard at 122. All 12 saved role PNGs in that run and
nine in Raised Span matched the private observation hashes. The left route
also extracted at tick 129 in the unpaced integration test.

Chromium checks exercised the motor, jump and landing, the three illustrated
player inputs, mobile layout, restart, reload and a fullscreen follow camera.
A first capture showed an idle name tag covering an overlapping character.
The label placement now reserves robot frames before positioning bubbles.
A regression that failed on the original placement passed after this change.
Robots can still share a physical location and partially cover one another.
Queued public dialogue can remain on screen as the faster simulation advances.

Run the focused checks from the repository root with the locked environment
and the local browser test dependencies installed.

```bash
python -m unittest discover -s tests -p test_adaptive_pacing.py -k AdaptiveSessionTests -v
node --test --test-name-pattern="adaptive|two-route spectator" tools/browser/realtime.test.mjs
```

Screenshots from the visual check are local under
`runs/phase2b-adaptive-integration/proof/`.

The audit and process receipts are local under
`runs/phase2b-pr71-verification/`. The original failing log remains at
`runs/phase2b-suite-20261214.log`.

## After offline session and spectator integration

The sequential recheck under `runs/phase2b-adaptive-integration/` exited
successfully for both commands. The browser suite ran 25 tests with 25 passes
and no skips in 130.28 seconds. Python ran 584 tests in 738.65 seconds with
578 passes and six Windows link-related skips. Both campaign preparation
regressions passed. Checked both exit receipts against the log footers and
line counts. `git diff --check` passed.
