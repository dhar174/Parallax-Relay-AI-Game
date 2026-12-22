# Phase 2D independent re-review follow-up — 2026-12-22

- Worktree: `D:\projects\Parallax-Relay-AI-Game-phase-2d`
- Branch: `codex/phase-2d-spectator-inference`
- Base/HEAD: `910799d64f0dbb57b79cba6c71a71c1c360ba48a`

The three reported behaviors were reproduced before changing the spectator,
then corrected without changing authoritative simulation or role inputs. The
implementation and this report remain uncommitted. Prior F1–F8, R1–R6,
equivalence and performance evidence remains in place.

| Finding and original trigger | Correction | Named regression and actual result | Evidence |
| --- | --- | --- | --- |
| 1. A live viewer attached through Two Route dialogue events 10–11; after a poll failure, closure event 12 arrived during reconnect but the group was not announced. | Recovery compares the sequence at which a conversation became eligible for announcement with the first-attachment baseline. Existing run-scoped receipts still suppress duplicates. | `Follow-up 1 reconnect announces a conversation completed after attachment`: after baseline 11, closure 12 produced one ordered announcement containing both lines. A same-run rebuild produced no new announcement or visual speech; the later event 68/closure 69 produced the second announcement. | [Before](../../runs/phase-2d/followup-20261222-0611/red-reconnect.log), [after](../../runs/phase-2d/followup-20261222-0611/green-followups-first.log), [safe DOM counts](../../runs/phase-2d/followup-20261222-0611/browser-worktree/tools/browser/test-results/realtime/followup-reconnect.json) |
| 2. A delayed Raised Span file read completed after a newer Two Route selection and replaced the newer recording. | A selection generation gates file-read success, failure feedback and input cleanup, so only the latest selection can affect the viewer. | `Follow-up 2 latest recording selection wins against earlier reads`: Two Route run `7f4c456b-0251-4410-a21e-bfaffff394d0` remained active at event 1 of 226 after the older read resolved, and at event 12 of 226 after the older read rejected. Feedback and input-clear counts did not change; the retained recording was seekable. | [Before](../../runs/phase-2d/followup-20261222-0611/red-followups.log), [after](../../runs/phase-2d/followup-20261222-0611/green-followups-first.log), [safe selection observations](../../runs/phase-2d/followup-20261222-0611/browser-worktree/tools/browser/test-results/realtime/followup-file-selection.json) |
| 3. A valid Two Route prefix ended after two released dialogue events, before phase closure; natural EOF never queued their live-region announcement. | Natural EOF flushes the current group's newly encountered replay lines. Previously delivered groups and historical lines reconstructed by seeking remain silent. | `Follow-up 3 natural EOF announces only newly encountered released dialogue`: full playback of events 10–11 produced one ordered DOM delivery; seeking to 10 and resuming delivered only 11; a group closed before EOF was delivered once. Existing R4 coverage confirms explicit pause holds a pending announcement until resume. | [Before](../../runs/phase-2d/followup-20261222-0611/red-followups.log), [after](../../runs/phase-2d/followup-20261222-0611/green-followups-first.log), [safe EOF observations](../../runs/phase-2d/followup-20261222-0611/browser-worktree/tools/browser/test-results/realtime/followup-eof.json) |

The original public inputs were the [226-event Two Route journal](../../runs/phase-2d/review-2d-65e97b/events.jsonl)
and the [139-event Raised Span journal](../../runs/phase-2d/remediation-20261221-2134/recorded-public-events.jsonl).
The initial combined red run reproduced findings 2 and 3. Its first reconnect
test accidentally reused a preexisting same-tab baseline and passed; after the
test cleared that receipt and verified the intended baseline was 11, the
pre-fix reconnect failed as recorded in `red-reconnect.log`. No production
fix preceded that corrected reproduction.

The [focused regression run](../../runs/phase-2d/followup-20261222-0611/focused-regressions.log)
passed 33 tests with no failures or skips, exit 0. It includes the three new
regressions and existing seek, pause, natural-end, reconnect, first-attachment,
pagination, multiple-missed-group, same-tab, new-run, malformed-replacement and
successful/failed in-flight-poll checks. The standalone
[timeline suite](../../runs/phase-2d/followup-20261222-0611/timeline.log) passed
14 tests, exit 0. The [workbench Node suite](../../runs/phase-2d/followup-20261222-0611/workbench-node.log)
passed 77 tests, exit 0; both workbench JavaScript syntax checks passed.
`pip check` and `compileall` passed. The normal and fast mock CLIs and the
[mock outcome checker](../../runs/phase-2d/followup-20261222-0611/mock-check.log)
exited 0 with seven-turn victories, 63/42 calls, five energy and scores of 100.

All browser output, workbench builds, temporary files and mock results were
confined to the fresh ignored `runs/phase-2d/followup-20261222-0611/` directory.
The focused, full-browser and Python copies were created from the requested
base and overlaid with the uncommitted files; 482 source files were verified
byte-for-byte before the final report was added.

## Offline verification

| Check | Actual result | Evidence |
| --- | --- | --- |
| Full Python unittest discovery | 615 tests, 0 failures, 6 skips; exit 0 in 1,147.453 s. Five skips required symlink creation and one required filesystem link creation unavailable on this host. The verbose stderr contains asyncio slow-callback notices. | [stdout](../../runs/phase-2d/followup-20261222-0611/python-suite.stdout.log), [stderr and test summary](../../runs/phase-2d/followup-20261222-0611/python-suite.stderr.log), [exit](../../runs/phase-2d/followup-20261222-0611/python-suite.exit) |
| Full browser suite, including replay/import timeline and workbench browser checks | 122 tests passed, 0 failures or skips; exit 0 in 534.825 s. | [stdout](../../runs/phase-2d/followup-20261222-0611/browser-suite.stdout.log), [stderr](../../runs/phase-2d/followup-20261222-0611/browser-suite.stderr.log), [exit](../../runs/phase-2d/followup-20261222-0611/browser-suite.exit) |
| New finding regressions | 3 passed, 0 failed or skipped; exit 0. | [focused log](../../runs/phase-2d/followup-20261222-0611/green-followups-first.log) |
| Existing and new focused spectator regressions | 33 passed, 0 failed or skipped; exit 0. | [focused log](../../runs/phase-2d/followup-20261222-0611/focused-regressions.log) |
| Standalone replay/import timeline tests | 14 passed, 0 failed or skipped; exit 0. | [timeline log](../../runs/phase-2d/followup-20261222-0611/timeline.log) |
| Workbench Node import/configuration tests and JavaScript syntax | 77 tests passed, 0 failures or skips; exit 0. Both syntax checks exited 0. | [Node log](../../runs/phase-2d/followup-20261222-0611/workbench-node.log) |
| Dependency and compilation checks | `pip check` reported no broken requirements; `compileall` exited 0. | Actual output and exit status were inspected. |
| Normal and fast mock CLIs and outcome checker | All exited 0. Each won in 7 turns with 5 energy and scores of 100; normal used 63 calls and fast used 42. | [checker log](../../runs/phase-2d/followup-20261222-0611/mock-check.log), [normal exit](../../runs/phase-2d/followup-20261222-0611/cli-normal.exit), [fast exit](../../runs/phase-2d/followup-20261222-0611/cli-fast.exit) |
| `git diff --check` | Exit 0; Git emitted LF/CRLF conversion warnings. | Final worktree check. |

The checks used Node 24.22.3 and Python 3.12.10 from the existing source-worktree
environment at
`C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe`.
`GIT_CONFIG_COUNT=0` was set for test processes. Temporary paths and the
compilation cache were directed to the new ignored evidence directory. The full
suite copies were checked against all 482 pre-report source files before launch.
The edited spectator and tests were verified in the focused copy before its run;
all three copies matched those 482 source files byte-for-byte after the suites.

The exact environment, working directories and output redirections for both
long-running suites are in the [continuation checkpoint](../../runs/phase-2d/followup-20261222-0611/checkpoint.md).
The executable commands below show the test arguments; the Python and mock
commands ran in `python-worktree/`, the focused and workbench Node commands in
`browser-worktree/`, and the full browser command in
`full-browser-worktree/tools/browser/`:

```powershell
& 'C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe' -m pip check
& 'C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe' -m unittest discover -s tests -v
& 'C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe' -m compileall -q parallax_relay tests scripts site
& 'C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe' -m parallax_relay.play --mock --out '..\cli-normal'
& 'C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe' -m parallax_relay.play --mock --fast --out '..\cli-fast'
& 'C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe' scripts/check_mock_runs.py
& 'C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe' site/build_workbench.py
node --check site/web/app.js
node --check site/web/contracts.mjs
node --check tools/realtime_spectator/web/app.js
node --check tools/browser/realtime.test.mjs
node --test --test-concurrency=1 tests/test_workbench_web.mjs
node --test tests/test_realtime_presentation.mjs
node --test --test-name-pattern='^Follow-up' tools/browser/realtime.test.mjs
node --test --test-name-pattern='^(Follow-up|R[1-6]|F[1-6]|inference presentation follows|opening a recording ignores|a successful stale|pending successful and failed)' tools/browser/realtime.test.mjs
node --test --test-concurrency=1 ../../tests/test_realtime_presentation.mjs replay.test.mjs realtime.test.mjs
git diff --check
```

The standalone timeline and syntax checks also ran from the implementation
worktree. Focused Chromium runs used the two retained public recordings through
`PARALLAX_TEST_PUBLIC_RECORDING` and `PARALLAX_TEST_TWO_ROUTE_RECORDING`, as did
the full browser suite. The workbench build and its contract, fixture and HTML
were generated and read back in the focused browser copy; the full browser
suite used a separate fresh build directory.

## Final changed-file inventory

All files below remain uncommitted. They include the pre-existing Phase 2D
implementation, carried-over room-picker work and independent review documents,
as well as this correction pass:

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
?? docs/verification/2026-12-22-phase-2d-followup-corrections.md
?? docs/verification/2026-12-22-phase-2d-rereview-corrections.md
?? tests/test_realtime_contact_equivalence.py
?? tests/test_realtime_input_audit.py
?? tests/test_realtime_presentation.mjs
?? tools/browser/audit_reactive.py
?? tools/browser/measure-inference.mjs
?? tools/realtime_spectator/web/replay.js
```

The original `codex/offline-room-picker` source worktree retained the same six
modified repository files. No global Git configuration was changed; no paid or
live model calls, commit, push, PR, merge or later-phase work was performed.
The public journals and DOM summaries are local evidence; other generated run
files can contain fixture-private data and remain in the ignored directories.

The accessibility checks observe DOM mutations and visual presentation; no
actual screen-reader listening was performed. The six filesystem-link skips
and the [earlier equivalence and performance limitations](2026-12-22-phase-2d-rereview-corrections.md)
remain. The shared mem0ry4ai search service was unavailable (`Transport closed`);
the actual source, project instructions and retained evidence were inspected.
Within those limits, the uncommitted implementation is ready for independent
re-review. Acceptance and Git publication remain separate decisions.
