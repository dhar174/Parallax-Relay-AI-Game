# Phase 2D independent-review remediation — 2026-12-21

- Worktree: `D:\projects\Parallax-Relay-AI-Game-phase-2d`
- Branch: `codex/phase-2d-spectator-inference`
- Base: `910799d64f0dbb57b79cba6c71a71c1c360ba48a`
- Evidence directory: `runs/phase-2d/remediation-20261221-2134/` (ignored local files).

This is implementation and verification evidence, not independent acceptance.
The source room-picker worktree and the earlier Phase 2D baseline and final
measurements are retained separately. All model activity in these checks used
offline fixtures; no paid or live provider calls were made.

## Findings

The original failing unit and browser runs are retained as `red-unit.log` and
`red-browser.log` in the evidence directory. The latter includes only offline
fixture dialogue and stays local. F7 was an evidence gap rather than a proven
input divergence; its original coverage receipt is `f7-original-coverage.json`.

| Finding | Original reproduction and cause | Correction and regression evidence |
| --- | --- | --- |
| F1 | In a real offline recording the event cursor stayed paused while the active speaker advanced after nine seconds. Replay and speech used separate clocks. | Replay pause now holds the speech clock, queue, scrolling and reaction progress without overriding the viewer's scrolling preference. Focused browser tests `F1 pausing a real recording`, `F1 replay pause preserves manual and reduced-motion speech preferences`, and `F1 every released recorded line plays once` passed. Ambient and idle decoration may continue. |
| F2 | A public `window_started` with `plans.PYRA = [null]` was accepted and failed during asynchronous playback. Only the envelope had been validated. | The importer validates supported public kinds, nested plans, roles, phases, timing, world and route geometry before replacement. Tests cover the original payload, private envelopes, malformed fields, hostile text, failed replacement, active manual play, and injected seek and asynchronous rendering failures. The importer accepted a real 139-event Raised Span, 131-event Two Route, and 171-event baseline recording. Imported manual requests do not create control slots. |
| F3 | Rebuilding the same cursor after refresh delivered the same public conversation to the live-region DOM again. Receipts were cleared with transient page state. Added tests also exposed an initial-pagination mode change and loss of multiple conversations accumulated during reconnect. | Conversation receipts are scoped by run and stored when delivered to the live region; queued visual speech retains its separate receipt. A first-attachment baseline distinguishes old transcript history from later missed conversations. Browser mutation-observer tests cover the original reproduction, paginated rollback, multiple conversations during reconnect, first attachment, a new run reusing sequence numbers, and storage failure in one page. This is DOM-level evidence; no NVDA or JAWS listening test was performed. |
| F4 | Removing early wall timestamps while retaining a later one collapsed a recorded ten-second phase. A single timestamp selected wall timing for the entire recording. A separate check found turn-based baseline ticks being misread as 60 Hz physics ticks. | Each event uses its wall time where present, with phase-duration and nominal physics-tick fallback for gaps; baseline turns do not invent a 60 Hz delay. Public order remains monotonic and unrecoverable or inconsistent timing is reported. Pure timeline tests and `F4 replay scheduler holds a recovered ten-second barrier through pause and resume` passed. |
| F5 | A same-phase readiness event after closure changed a finalized role card. The guard in the carried-over room-picker work did not test open/pending state, and manual readiness was outside the guard. | Only the first readiness event for an outstanding role in the open matching phase is applied. Stale closure and manual-slot windows are guarded. `F5 readiness after phase closure` and `F5 stale manual readiness` passed. |
| F6 | Seeking a finished recording to zero left a machine light and match-specific state visible. Reset preceded the new replay status and did not clear all room presentation. | Reset clears world, ambient effects, scenery, room metadata, readiness and results before reconstructing the selected prefix. `F6 seeking a completed real recording to zero` and `F6 switching room recordings` passed; the latter preserves an explicit camera choice. |
| F7 | The original comparison never captured complete assembled role requests and compared an absent `result.json.world` field. The original paired data did not establish a real difference. | Test-only offline instrumentation hashes the complete assembled prompt, PNG, wire contract and request settings at the reactive-agent boundary. In the full-discussion pair, all 18 request receipts for six phases across three windows match, including nine with released vote context; final worlds are read from populated public result events. A negative control detects changes to notes, PNG bytes and output limits. Separate deterministic fixtures cover blocked, underside, side-contact, fall and respawn with spectator sampling. |
| F8 | At 360 CSS pixels fixed thought badges intersected neighboring sprite and label rectangles. The first remediation placed a new status strip inside the controls and caused two doubled-text fullscreen checks to fail. | Badge positions now avoid visible sprites, labels, other badges and the stage boundary; a separate strip retains a per-role pending list when a mark cannot fit. Moving the strip outside the control group restored both doubled-text checks. Geometry tests passed for three room geometries, four widths and all room/follow cameras, with enlarged text, reduced motion, and native/fallback fullscreen checks. Before/after and room screenshots are in `screenshots/`. |

The F7 receipts contain hashes, public role/phase/window identifiers, and a
boolean indicating public vote context; private fixture text and images are not
written to the receipts. The sole
normalized prompt field is the randomly generated per-attempt `request_id`.
`request_sha256` also covers the PNG hash, wire contract, output-token limit,
image-inclusion flag and condition. The paired fixture's covered consequence
categories were cell collection, completion, exit unlock, landing, reroute,
shard collection, takeoff and venting. The additional contact fixture is a
separate engine-level sampling check, not a second paired browser game.

The replay importer permits public recordings up to 64 MiB, limits recorded
durations to seven days and route coordinates/spans to 200 tiles, and rejects
unknown event kinds. Those compatibility bounds are intentionally wider than
the current writer's settings; they are not proof of compatibility with every
future or unexamined historical format. A current offline full-discussion
recording with 145 public events, including three `votes` events, was also
accepted. `f2-votes-red.log` records the compatibility failure before that
public event kind was added. The browser also loaded genuine baseline and
full-discussion journals and reconstructed their final worlds; the focused
result is `f7-discussion-and-recording-compatibility.log`.

## Acceptance evidence and limits

| Phase 2D criterion | Evidence |
| --- | --- |
| Ten-second visual activity | The real offline delayed-callout browser test verified `elapsed_seconds >= 10`, unchanged world tick during the wait, changing sprite transform and no premature transcript. `screenshots/remediation-real-wait-{opening,middle,late,release,movement}.png` and `remediation-real-wait-states.json` show the actual sequence. Synthetic measurements and real fixture evidence are separate. |
| Equivalent simulation, collisions, observations, inputs and outcomes | Paired offline animated/reduced runs compare simulation histories, public consequences, role observations, released dialogue, private-note checkpoints, all 18 canonical request receipts, and populated final worlds and outcomes. The deterministic contact sampling test covers additional contact categories separately. |
| Private and unreleased content | Public phase/readiness events drive the presentation; unreleased dialogue stays out of the transcript during the delayed fixture. Imported hostile dialogue is rendered as text. Machinery attention uses public geometry and proximity; the underlying robot position and authoritative facing remain separate from the decorative pose. |
| Shared offline, replay and live-event presentation | The same viewer consumes public event streams and imported recordings. Browser tests exercise late readiness, replay pause/seek, reconnect, cursor rollback, and successful and failed in-flight journal/status replies. These are offline fixtures, not live-provider runs. |
| Reduced motion and content cues | Reduced motion, manual speech pause, static readiness, camera views, enlarged text, the per-role status strip and native/fallback fullscreen were exercised in Chromium. Actual assistive-technology listening and a complete fullscreen geometry matrix remain separate checks. |

## Performance samples

Three final-worktree samples used Chromium 151.0.7922.34, headless 1280 × 850,
no-preference motion, and the same synthetic ten-second frozen Raised Span
broadcast as the earlier comparison. The tick remained 0 throughout; individual
JSON, screenshots, raw frame intervals and click measurements are retained in
`measurement-final-1/`, `measurement-final-2/`, and `measurement-final-3/`.

| Sample | Frame count | Frame median / p95 / max (ms) | Click count | Input delay median / p95 / max (ms) | Input to two frames median / p95 / max (ms) |
| --- | ---: | --- | ---: | --- | --- |
| 1 | 658 | 16.7 / 16.8 / 16.8 | 8 | 0.5 / 1.5 / 1.5 | 29.6 / 31.2 / 31.2 |
| 2 | 659 | 16.7 / 16.8 / 16.8 | 8 | 0.6 / 1.2 / 1.2 | 30.1 / 32.1 / 32.1 |
| 3 | 659 | 16.7 / 16.7 / 16.8 | 8 | 0.5 / 1.3 / 1.3 | 28.8 / 30.5 / 30.5 |

Readiness decode-to-next-frame was 14.4, 3.4 and 4.5 ms; speech was 13.7,
7.5 and 7.3 ms. No frame interval reached 25 ms in these samples. Three
intermediate samples, taken before the final status-strip and reconnect edits,
are retained separately in `measurement-1/`, `measurement-2/`, and
`measurement-3/`:

| Sample | Frame count | Frame median / p95 / max (ms) | Click count | Input delay median / p95 / max (ms) | Input to two frames median / p95 / max (ms) |
| --- | ---: | --- | ---: | --- | --- |
| 1 | 655 | 16.7 / 16.8 / 33.4 | 8 | 0.6 / 1.3 / 1.3 | 30.0 / 31.7 / 31.7 |
| 2 | 658 | 16.7 / 16.7 / 33.4 | 8 | 0.5 / 1.2 / 1.2 | 30.0 / 31.2 / 31.2 |
| 3 | 656 | 16.7 / 16.7 / 33.5 | 8 | 0.5 / 1.2 / 1.2 | 30.5 / 31.8 / 31.8 |

Intermediate readiness decode-to-next-frame was 6.5, 13.6 and 16.4 ms; speech
was 8.1, 10.8 and 13.1 ms. The roughly two-frame maximum recurred in all three
intermediate samples, with one, one and two intervals of at least 25 ms; it did
not recur in the final samples. With only eight clicks per sample, p95 is the
maximum and these measurements do not establish statistical equivalence.
`requestAnimationFrame` measures scheduling proxies, not physical display paint
or scanout. The earlier retained baseline and implementation samples remain
unchanged under `runs/phase-2d/`.

## Verification and final inventory

Final-worktree offline verification used Python 3.12.10 from the specified
virtual environment, Node.js 24.22.3, and `GIT_CONFIG_COUNT=0` for subprocesses:

| Command or check | Actual result |
| --- | --- |
| `python -m pip check` | Passed; no broken requirements. |
| `python -m unittest discover -s tests -v` | Exit 0: 615 tests, six skipped. The skips concern unavailable filesystem symlink creation on this host. |
| `python -m compileall -q parallax_relay tests scripts site tools/browser/audit_reactive.py` | Exit 0. |
| `python -m parallax_relay.play --mock` and `--mock --fast` | Both won in seven turns with five energy and all role scores 100; 63 and 42 calls respectively. Fresh explicit output directories were used. |
| `python scripts/check_mock_runs.py` | Passed both normal and fast mock checks. |
| `node --test tests/test_realtime_presentation.mjs` | Passed all nine timeline and import checks; also included in the browser suite. |
| `npm test --prefix tools/browser` | Exit 0: 109 passed, zero failed, cancelled or skipped. |
| Workbench build, JavaScript syntax and `node --test --test-concurrency=1 tests/test_workbench_web.mjs` | Fresh isolated build and byte-identical test copy passed 77 checks. Production modules were accessed through junctions to this worktree. |
| `git diff --check` | Exit 0; Git emitted line-ending conversion warnings. |

The browser suite itself invokes `site/build_workbench.py`, which regenerated
the ignored `build/workbench/dist/` directory. Its prior generated contents
were not retained. The suite also wrote named generated screenshots and receipts
in ignored `runs/visual-proof/`; any previous versions at those same paths were
not retained. The separate isolated workbench check did not overwrite the
existing build directory. The original source worktree remained on
`codex/offline-room-picker` at `652f3d4a1e7b2ca28bc9c435f629b7135b9ea1cc`
with the same six carried-over tracked modifications observed at intake.

No NVDA, JAWS, or other screen-reader listening test, live-provider call, or
complete fullscreen-by-viewport geometry matrix was performed. Old-format
missing-wall-time cases were exercised with synthetic timeline fixtures; an
independently retained historical journal with every wall timestamp absent was
not identified. The generated test outputs include private offline fixture data
and remain ignored and local. No paid calls, commits, pushes, merges, or later
phase work were performed. The implementation is ready for independent
re-review, not self-accepted.

The first combined browser run recorded 96 passes and three failures. Two
doubled-text fullscreen failures were caused by the added status strip and
passed after the layout correction; a workbench keyboard file-chooser timeout
passed when rerun separately. `full-browser.log`, `post-layout-focused.log`,
and `workbench-import-retry.log` retain those results. A subsequent pagination
failure and correction are retained in `pagination-retry.log` and
`f3-pagination-fixed.log`. The final suites are reported in the table above.
The multiple-conversation reconnect reproduction and correction are retained
in `f3-multiple-reconnect-red.log` and `f3-multiple-reconnect-fixed.log`;
`f3-first-attachment.log` verifies that old history is not announced on a
later same-tab refresh.
The next broad browser run recorded 101 passes and one readiness-test failure:
the assertion ran before its synthetic journal update had been observed. The
test now waits for the requested journal sequence before checking the same
behavior; both readiness checks passed in `f5-sync-fixed.log`. That broad run
overlapped subsequent JavaScript changes and is not final-worktree evidence.
Another broad run timed out in two replay-pause tests. The focused reproduction
identified a virtual-clock stall during resumed replay; future fractional event
delays now round up to a whole millisecond. Both pause tests then passed against
the retained 139-event recording that had reproduced the stall, as recorded in
`f1-clock-investigation.log` and `f1-original-recording-fixed.log`. Independently,
a paginated live poll was reproduced scheduling 80 zero-delay timers in 300 ms
after recording activation. The poll now stops scheduling while recording mode
is active; `f2-poll-spin-red.log` and `f2-poll-spin-fixed.log` retain the
reproduction and the successful isolation checks.

### Evidence index

All paths below are relative to `runs/phase-2d/remediation-20261221-2134/`:

- Original failures: `red-unit.log`, `red-browser.log`,
  `f7-original-coverage.json`, `f2-votes-red.log`, `f4-baseline-red.log`,
  `f3-multiple-reconnect-red.log`, `f1-clock-investigation.log`, and
  `f2-poll-spin-red.log`.
- Focused corrections and additional coverage: `f3-multiple-reconnect-fixed.log`,
  `f3-first-attachment.log`, `f3-pagination-fixed.log`, `f5-sync-fixed.log`,
  `post-layout-focused.log`, `workbench-import-retry.log`,
  `f1-original-recording-fixed.log`, and `f2-poll-spin-fixed.log`.
- Genuine public writer output: `recorded-public-events.jsonl`,
  `legacy-baseline/events.jsonl`, `two-route/events.jsonl`, and
  `discussion/events.jsonl`. The surrounding run directories also contain
  private fixture files; keep them local and do not share them without review.
- Paired fixture request receipts: `f7-animated-request-hashes.jsonl` and
  `f7-reduced-request-hashes.jsonl` for the original reactive comparison, and
  `f7-discussion-animated-request-hashes.jsonl` and
  `f7-discussion-reduced-request-hashes.jsonl` for full discussion. Source
  paired run artifacts are under `tools/browser/test-results/realtime/` in this
  worktree, in `motion-comparison-1nYjQt/` and `motion-comparison-eUyNla/`.
- Original and corrected narrow layouts, three room geometries, reduced motion,
  fullscreen modes, and real-wait stages: `screenshots/`. The individual
  synthetic ten-second responsiveness samples and raw timings are under
  `measurement-final-1/`, `measurement-final-2/`, and `measurement-final-3/`,
  with intermediate samples in `measurement-1/`, `measurement-2/`, and
  `measurement-3/`.
- Mock summaries and records: `mock-normal.log`, `mock-fast.log`,
  `mock-check.log`, `mock-normal/result.json`, and `mock-fast/result.json`.
- Environment and suites: `pip-check.log`, `compileall.log`, `workbench-node.log`,
  `full-python*.log`, `full-browser*.log`, and their exit receipts where present.
  The workbench Node check used a fresh generated build and a byte-identical test
  copy in `workbench-isolated/`; its junctions point to the real source folders.

### Final changed-file inventory

Tracked modifications:

- `docs/REALTIME_DEMO.md`
- `parallax_relay/realtime/server.py`
- `tools/browser/package.json`
- `tools/browser/realtime.test.mjs`
- `tools/realtime_spectator/web/app.js`
- `tools/realtime_spectator/web/index.html`
- `tools/realtime_spectator/web/manual.js`
- `tools/realtime_spectator/web/scene.js`
- `tools/realtime_spectator/web/style.css`

Untracked files:

- `Phase 2D independent review.md` (the user-supplied review)
- `docs/verification/2026-12-21-phase-2d-baseline.md`
- `docs/verification/2026-12-21-phase-2d-independent-review-prompt.md`
- `docs/verification/2026-12-21-phase-2d-remediation.md`
- `docs/verification/2026-12-21-phase-2d-spectator.md`
- `tests/test_realtime_contact_equivalence.py`
- `tests/test_realtime_input_audit.py`
- `tests/test_realtime_presentation.mjs`
- `tools/browser/audit_reactive.py`
- `tools/browser/measure-inference.mjs`
- `tools/realtime_spectator/web/replay.js`

The six user-carried room-picker paths are `docs/REALTIME_DEMO.md`,
`tools/browser/realtime.test.mjs`, and `app.js`, `index.html`, `scene.js` and
`style.css` under `tools/realtime_spectator/web/`. The user-supplied review and
the earlier baseline and Phase 2D verification documents were preserved.
