# Phase 2D re-review corrections — 2026-12-22

The six re-review findings were reproduced and corrected in the existing
uncommitted Phase 2D implementation. The branch remains
`codex/phase-2d-spectator-inference` at base
`910799d64f0dbb57b79cba6c71a71c1c360ba48a`. The earlier Phase 2D reports,
F7 equivalence evidence and performance measurements are retained.

The evidence below is local and ignored under
`runs/phase-2d/rereview-20261222-0325/`; it is not a new acceptance decision.
The browser and Python suites used separate local Git clones whose 481 source
files were verified byte-for-byte against the implementation worktree. Their
generated workbench builds, screenshots, run records and temporary files stayed
inside that new evidence directory. The existing source worktree was not edited.

| Finding and pre-fix trigger | Correction | Named regression and observed result | Evidence |
| --- | --- | --- | --- |
| R1: seeking to a first-conversation line and resuming re-announced historical lines. | Replay queues only dialogue events encountered after the seek. Historical transcript entries remain visible and later visual and DOM deliveries retain journal order. | `R1 seeking within a real conversation announces only later lines`: positions 10, 11, 12 and 13 retained all three transcript lines; delivered sequence lists were `[11,12]`, `[12]`, `[]`, `[]` in both channels. | [Before](../../runs/phase-2d/rereview-20261222-0325/red-browser.log), [focused result](../../runs/phase-2d/rereview-20261222-0325/r1-visual-browser.log), [safe DOM observations](../../runs/phase-2d/rereview-20261222-0325/isolated-worktree/tools/browser/test-results/realtime/r1-seek-observations.json) |
| R2: incomplete `RUN` and malformed nested source metadata passed import. | Validate action kind and required parameters for realtime and baseline plans, plus source fields used by rendering; unsupported or malformed actions are rejected before activation. The formatter also avoids guessing a missing direction. | `R2 imported plans require supported action-specific parameters`; `R2 nested source metadata is validated before activating a recording`; `R2 and R6 rejected imports leave the previous recording usable`. Ten rejected payloads left the previous transcript and playback usable. | [Before](../../runs/phase-2d/rereview-20261222-0325/red-timeline.log), [timeline results](../../runs/phase-2d/rereview-20261222-0325/timeline-final.log), [safe rejection observations](../../runs/phase-2d/rereview-20261222-0325/isolated-worktree/tools/browser/test-results/realtime/r2-r6-rejections.json) |
| R3: a 403 followed by a different run ID reused dialogue sequence numbers but suppressed the new run's bubbles. | Bind visual and announcement receipts to the new run identity before consuming its events; same-run rollback keeps its receipts. | `R3 403 reacquisition binds visual and DOM speech receipts to the new run`: one simulated 403, two status acquisitions, no reload, three ordered visual roles and one announcement per run. Existing cursor-rebuild tests cover same-run deduplication. | [Before](../../runs/phase-2d/rereview-20261222-0325/red-browser.log), [safe DOM observations](../../runs/phase-2d/rereview-20261222-0325/isolated-worktree/tools/browser/test-results/realtime/r3-reacquisition-observations.json) |
| R4: a second queued live-region announcement was published during explicit replay pause. | Pause suspends the recording announcement timer; resume drains the queue, seek clears it, and natural completion permits already released announcements to finish. | `R4 replay pause holds queued DOM announcements and seek discards them`: no new publication during pause, two in order after resume, none from the old queue after seek, and both delivered after natural completion. | [Before](../../runs/phase-2d/rereview-20261222-0325/red-browser.log), [safe DOM observations](../../runs/phase-2d/rereview-20261222-0325/isolated-worktree/tools/browser/test-results/realtime/r4-pause-observations.json) |
| R5: stale window-1 readiness changed the dashboard tick from 50 to 0 during window 2. | Reject stale readiness and closure before applying their presentation metadata. | `R5 stale readiness and closure do not alter the real window-two display`: dashboard and stage remained at tick 50; phase, readiness, announcement and manual visibility stayed fixed; the next real progression reached tick 51. The existing manual-slot regression remains. | [Before](../../runs/phase-2d/rereview-20261222-0325/red-browser.log), [safe DOM observations](../../runs/phase-2d/rereview-20261222-0325/isolated-worktree/tools/browser/test-results/realtime/r5-stale-observations.json) |
| R6: a 400-tile deck, an eight-day tick-derived schedule and contradictory phase timing escaped the documented bounds. | Enforce the 200-tile deck span and seven-day final schedule; retain wall-time precedence and warn on material phase/wall disagreement. | `R6 deck spans enforce the 200-tile limit`; `R6 rejects derived replay schedules over seven days`; `R6 reports material disagreement between phase duration and wall anchors`. The tests cover exact and over-limit values, phase-derived timing and slight regressions. | [Before](../../runs/phase-2d/rereview-20261222-0325/red-timeline.log), [timeline results](../../runs/phase-2d/rereview-20261222-0325/timeline-final.log), [safe rejection observations](../../runs/phase-2d/rereview-20261222-0325/isolated-worktree/tools/browser/test-results/realtime/r2-r6-rejections.json) |

The final [focused Chromium run](../../runs/phase-2d/rereview-20261222-0325/focused-final.log)
passed 10 tests with no failures or skips, exit 0. It includes both successful
and failed in-flight live-poll isolation, same-run speech deduplication, the
manual-slot guard, and the enhanced R1–R6 checks. Its safe DOM observations are
also retained under `python-worktree/tools/browser/test-results/realtime/`.

Direct wall time remains authoritative. Regressions up to 50 ms are tolerated;
phase anchors and elapsed duration differing by more than 250 ms or 5% of the
duration, whichever is larger, produce a notice. The importer rejects excessive
playable duration and malformed geometry before replacing the previous viewer.
The running guide documents supported actions and diagnostics.

The retained public [Raised Span](../../runs/phase-2d/remediation-20261221-2134/recorded-public-events.jsonl),
[Two Route](../../runs/phase-2d/remediation-20261221-2134/two-route/events.jsonl),
[baseline](../../runs/phase-2d/remediation-20261221-2134/legacy-baseline/events.jsonl)
and [full-discussion](../../runs/phase-2d/remediation-20261221-2134/discussion/events.jsonl)
journals all passed parsing and timeline reconstruction. Their final ticks were
194, 129, 7 and 194; the discussion journal had three public vote events. See
the [safe summary](../../runs/phase-2d/rereview-20261222-0325/prior-public-journals.json).
The browser compatibility regression also generated fresh offline baseline,
Two Route and full-discussion journals and reconstructed their final worlds.

The failed pre-fix executions were intentional: the timeline run exited 1 with
five failing new checks, and the browser run exited 1 with four failing new
checks. A later strengthening of the R1 visual observer initially confused a
line repeated verbatim in a later conversation with the historical event; its
test was corrected to observe the relevant queue before later conversations,
and the corrected focused run passed without a production change.

## Offline verification

| Check | Actual result | Evidence |
| --- | --- | --- |
| Full Python unittest discovery | 615 tests, 0 failures, 6 skips; exit 0 in 1,211.669 s. Five skips required symlink creation and one required filesystem link creation unavailable in this environment. The verbose stderr also contains asyncio slow-callback notices. | [stdout](../../runs/phase-2d/rereview-20261222-0325/python-suite.stdout.log), [stderr and test summary](../../runs/phase-2d/rereview-20261222-0325/python-suite.stderr.log), [exit](../../runs/phase-2d/rereview-20261222-0325/python-suite.exit) |
| Full browser suite, including replay/import timeline tests and workbench browser checks | 119 tests passed, 0 failures or skips; exit 0 in 517.522 s. | [stdout](../../runs/phase-2d/rereview-20261222-0325/browser-suite.stdout.log), [stderr](../../runs/phase-2d/rereview-20261222-0325/browser-suite.stderr.log), [exit](../../runs/phase-2d/rereview-20261222-0325/browser-suite.exit) |
| Focused R1–R6 and recovery browser checks | 10 passed, 0 failed or skipped; exit 0. | [focused log](../../runs/phase-2d/rereview-20261222-0325/focused-final.log) |
| Standalone replay/import timeline tests | 14 passed, 0 failed or skipped; exit 0. | [timeline log](../../runs/phase-2d/rereview-20261222-0325/timeline-final.log) |
| Workbench Node import/configuration tests and JavaScript syntax checks | 77 tests passed, 0 failures or skips; exit 0. Both JavaScript syntax checks exited 0. | [Node log](../../runs/phase-2d/rereview-20261222-0325/workbench-node.log) |
| Dependency and compilation checks | `pip check` reported no broken requirements; `compileall` exited 0. | Actual command output and exit status were inspected. |
| Normal and fast mock CLIs and outcome checker | All exited 0. Each won in 7 turns with 5 energy and scores of 100; normal used 63 calls and fast used 42. | [checker log](../../runs/phase-2d/rereview-20261222-0325/mock-check.log), [normal exit](../../runs/phase-2d/rereview-20261222-0325/cli-mock-normal.exit), [fast exit](../../runs/phase-2d/rereview-20261222-0325/cli-mock-fast.exit) |
| `git diff --check` | Exit 0; Git emitted LF/CRLF conversion warnings. | Final worktree check. |

The checks used Node 24.22.3 and the requested Python 3.12.10 interpreter at
`C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe`.
`GIT_CONFIG_COUNT=0` was set for the test processes, and temporary paths and
the compilation cache were directed to the new ignored evidence directory.
The separate browser and Python clones were checked against 481 source files
byte-for-byte before and after the suites; the new verification document was
the only source file added after those snapshots.

The exact commands and output redirections for the long-running suites are in
the [continuation checkpoint](../../runs/phase-2d/rereview-20261222-0325/checkpoint.md).
The other test commands were as follows; the Python and workbench commands ran
from `python-worktree/`, the standalone timeline command from the implementation
worktree, and the full browser command from `isolated-worktree/tools/browser/`:

```powershell
& 'C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe' -m pip check
& 'C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe' -m unittest discover -s tests -v
& 'C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe' -m compileall -q parallax_relay tests scripts site
& 'C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe' -m parallax_relay.play --mock --out '..\cli-mock-normal'
& 'C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe' -m parallax_relay.play --mock --fast --out '..\cli-mock-fast'
& 'C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe' scripts/check_mock_runs.py
& 'C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe' site/build_workbench.py --help
node --check site/web/app.js
node --check site/web/contracts.mjs
node --test --test-concurrency=1 tests/test_workbench_web.mjs
node --test tests/test_realtime_presentation.mjs
node --test --test-name-pattern='^(R[1-6]|F5 stale manual|inference presentation follows|opening a recording ignores|a successful stale|pending successful and failed)' tools/browser/realtime.test.mjs
node --test --test-concurrency=1 ../../tests/test_realtime_presentation.mjs replay.test.mjs realtime.test.mjs
git diff --check
```

The build script does not parse `--help`: that invocation generated the isolated
`python-worktree/build/workbench/dist` and exited 0. The contract, fixture and
HTML were read back. The complete browser suite independently built its own
workbench in the other isolated clone.

## Final changed-file inventory

All files below were uncommitted at handoff. This includes the pre-existing
Phase 2D implementation, carried-over room-picker work and independent review
documents, in addition to this correction pass:

```text
 M docs/REALTIME_DEMO.md
 M parallax_relay/realtime/server.py
 M tools/browser/package.json
 M tools/browser/realtime.test.mjs
 M tools/realtime_spectator/web/app.js
 M tools/realtime_spectator/web/index.html
 M tools/realtime_spectator/web/manual.js
 M tools/realtime_spectator/web/scene.js
 M tools/realtime_spectator/web/style.css
?? Phase 2D independent review.md
?? Phase 2D remediation independent rereview.md
?? docs/verification/2026-12-21-phase-2d-baseline.md
?? docs/verification/2026-12-21-phase-2d-independent-review-prompt.md
?? docs/verification/2026-12-21-phase-2d-remediation.md
?? docs/verification/2026-12-21-phase-2d-spectator.md
?? docs/verification/2026-12-22-phase-2d-rereview-corrections.md
?? tests/test_realtime_contact_equivalence.py
?? tests/test_realtime_input_audit.py
?? tests/test_realtime_presentation.mjs
?? tools/browser/audit_reactive.py
?? tools/browser/measure-inference.mjs
?? tools/realtime_spectator/web/replay.js
```

The original `codex/offline-room-picker` source worktree retained the same six
modified repository files. Its existing Python environment was used for tests;
no global Git configuration was changed. No paid or live model calls were made,
and no commit, push, PR, merge or later-phase work was performed. The public
journals and DOM summaries above are local evidence; other generated run files
can contain fixture-private data and remain in the ignored directories.

Accessibility claims here cover browser DOM mutations and visual presentation;
no actual screen-reader listening test was performed. The six filesystem-link
skips and the earlier F7 contact-fixture and performance limitations remain.
Within those limits, the uncommitted implementation is ready for independent
re-review. Independent acceptance and Git publication remain separate decisions.
