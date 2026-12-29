# Phase 3 review fixes · 28 December 2026

The candidate is in `D:\projects\Parallax-Relay-AI-Game-phase-3` on
`codex/phase-3-movement-machinery` at
`39afef38e6dfd3d6fae1f746ac39646eac046fcc`. This pass follows the
[27 December verification report](2026-12-27-phase-3-movement.md). The
implementation, regressions and this note are uncommitted.

Generated evidence is under `runs/phase-3/review-fixes-20261228/` unless stated otherwise.
The original evidence and test results are retained. All checks use local
fixtures, local Chromium, or offline mock transports.

| Finding | Correction and regression | Observed before and after |
| --- | --- | --- |
| Airborne BRAKE took effect after landing | Consume the rejected command's whole slot and use neutral control until the next command. Verify both directions, a fresh supported BRAKE, and host AUTO_BRAKE in `test_airborne_brake_is_rejected_for_its_whole_command`. | In both directions, the pre-fix speed magnitudes were 16, 12, 8 and 4. The corrected player trace is 16, 15, 14 and 10. Host AUTO_BRAKE still gives 16, 12, 8 and 4. See `before-python.log` and `after-python-versioned.log`. |
| Running interrupted recovery in the same command | Keep the active reaction while grounded samples continue the same movement. Existing interruption and reduced-motion rules still apply. `Phase 3 review replay keeps recovery during the same run` uses the file picker and a controlled browser clock. | Before, all three went straight to run at the next moving sample. After, all three land at tick 10, continue moving at tick 13, hold their poses on pause, then show recovery and return to run. Seeking through the contacts reconstructs the poses silently. See `before-browser.log`, `after-browser.log` and `phase-3-review-running.json` under the focused browser results. |
| Sparse recordings skipped confirmed impacts | Adopt consequence poses before checking cue eligibility when a same-tick full sample is absent. Apply each role's contact while retaining the full-state precedence rule. `Phase 3 review replay uses confirmed sparse landings` imports three contacts on the same tick without a state row for that tick. | Before, the first role showed run rather than land. After, all three land at the recorded roots and produce the same recovery sequence as the complete case. See `phase-3-review-sparse.json` and the paired PNGs. |
| Classic settings depended on Pydantic 2.12 | Use a wrap serializer supported by the declared range. `test_classic_settings_dump_without_conditional_field_support` emulates the missing Field option. | Before, the classic dump gained `momentum: false`. After, classic dictionary and JSON forms omit the field, and Phase 3 forms keep `momentum: true` and round-trip. The installed version is 2.14.3. The pre-2.12 result is emulated. No older package was available in the local caches. |

## Simulation compatibility follow-up

Octavia reproduced a pre-fix simulation that failed at tick 39 after the
original correction. New simulations now record movement revision 2 in the
header and hashed state. The verifier selects the previous brake behavior for
local momentum simulations with an omitted revision, and rejects unsupported
revisions. The public motion format retains its existing version.

- `test_recording_replays_the_saved_brake_rule` checks both trajectories and an unknown revision.
- Octavia's original 41-tick pre-fix witness now verifies through the CLI with bound identity. See `retained-pre-fix-airborne-verify.json`.
- The 21 retained recordings verified with bound identities. The new 54-tick corrected recording separately verifies airborne rejection, neutral coasting on landing and a later grounded brake. See `retained-records-final.log`, `authority-versioned.json` and `versioned-cli-verify.json`.

## Independent re-review

- **Octavia Stone, Terra Max.** Confirmed the airborne command, host fallback, legacy and revised journal verification, and settings dumps. Three focused tests passed. She independently reproduced the old journal mismatch before revisioning, reverified all 21 retained records and the affected witness, and found no remaining confirmed issue in her scope. Older Pydantic behavior was emulated.
- **Mara Flint, Terra Max.** Confirmed in ordinary Chromium replay with the genuine left-route
  public journal. At ticks 391 and 393 all three actors still showed
  landing while their roots advanced. At tick 396 SPECTRA began a newly
  commanded brake. PYRA and FLUX continued through recovery at tick 399,
  and all three were running by tick 408. Removing the tick-391 full
  sample still delivered all three landing reactions. A conflicting
  consequence could not override a same-tick full state, and historical
  seek restored the root without a fresh reaction. Pause settled in one
  repaint and held without ongoing drift. Mara captured the impact and
  recovery in `runs/phase-3/mara-rereview-8678fa00-aefb-49c9-a7c7-0efeba9a5d3b/`.
  The actors overlap in that genuine sequence. The separate synthetic
  regression shows the individual poses with room between them. Mara
  repeated the genuine replay against the final code and confirmed the
  opposite-RUN interruption at the first available authoritative
  sample. The three-tick state cadence can delay that sample by one or
  two ticks. Her final observations and recovery screenshot are in
  `runs/phase-3/mara-final-review-3efff672-66c9-4793-a0d4-4d3824ed4b79/`. The scoped visual re-review passed.

## Offline verification

The exact commands, working directories and exit statuses are recorded by
`verify-qualified.ps1` and `verify-final-reviewed.ps1` in
`qualification/*-exit.json`. The browser and workbench use isolated
snapshots in `final-reviewed/` and `offline/` with SHA-256 inventories.
The workbench snapshot predates the last spectator-only command boundary
fix. Its Python and workbench sources match the final candidate. The
Python suite runs from the actual worktree using Python 3.12.10 and
process-local Git configuration.

- Pre-fix focused Python, `python -m unittest discover -s tests -p test_realtime_momentum.py -k airborne_brake -k classic_settings -v`, exited 1. Both tests reproduced their findings, with three failing assertions including the two travel directions.
- Post-fix same command with `-k saved_brake_rule` added passed three tests, exit 0 in `after-python-versioned.log`.
- `node --test --test-concurrency=1 --test-name-pattern='Phase 3 review replay' tools/browser/realtime.test.mjs` failed both tests before and passed both after, exits 1 and 0. Earlier browser output `browser-full.log` was stopped after the independent review prompted journal revisioning. The qualification run uses the final candidate.
- The additional Chromium regression uses two released RUN commands
  with opposite directions. The old viewer kept SPECTRA in land after
  the new command began. The corrected replay switched SPECTRA to run
  while still facing right, with x308 and y0. PYRA and FLUX kept their
  existing land reactions. See `boundary-before.log` (exit 1) and
  `boundary-after.log` (exit 0, three passed). Two superseded broad
  browser snapshots were stopped on discovery of these review changes.
  Their partial logs are retained.
- Full browser suite passed 131 tests with 0 skipped. Exit 0 in `qualification/browser-final.log`.
- Full Python suite passed 624 tests with 6 skipped. Exit 0 in `qualification/python-full.log`.
- Focused realtime Python suite passed 183 tests with 0 skipped. Exit 0 in `qualification/realtime-python.log`.
- Presentation unit suite passed 19 tests with 0 skipped. Exit 0 in `qualification/presentation.log`.
- Workbench web suite passed 77 tests with 0 skipped. Exit 0 in `qualification/workbench-node.log`.
- Dependency check, compilation, room catalog, art, both offline mock games, workbench build and both JavaScript syntax checks exited 0. The mock contract confirms 7 turns, 63 normal and 42 fast calls, 5 energy and all scores 100.
- Git whitespace checks passed and no files are staged. The worktree contains 28 modified files and 100 untracked files, including the existing Phase 3 assets and both dated notes.
- All four findings passed their scoped re-reviews. The verified changes are ready for owner approval.

No screen-reader listening was performed. The generated observations are
DOM-level checks. Acceptance and publication are pending owner approval.
