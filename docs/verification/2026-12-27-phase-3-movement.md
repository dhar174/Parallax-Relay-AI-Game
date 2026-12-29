# Phase 3 offline verification · 27 December 2026

Review the uncommitted changes in `D:\projects\Parallax-Relay-AI-Game-phase-3` on
`codex/phase-3-movement-machinery`. HEAD and the integration baseline are
`39afef38e6dfd3d6fae1f746ac39646eac046fcc` (Phase 2D, #79).
See the [design](https://chatgpt.com/space/page_ec5dbace48f88191a61bf790933c69e8),
[stage guide](https://chatgpt.com/space/page_5412afafa2a88191bc103ef908b478ac)
and [worked crossing](../REALTIME_DEMO.md).

This is a local development rehearsal. All players were scripted, manual
or backed by offline HTTP fixtures. No provider traffic, paid trial,
evaluation claim, publication, acceptance or Phase 4 work is included.

## What to inspect first

Evidence paths in this note start at the ignored directory `runs/phase-3/`
unless identified as repository paths. Keep private journals, feeds, role
histories and entire browser output trees local.

| Stage | Reproduction and acceptance check | Observation and evidence |
| --- | --- | --- |
| 3A | Start one run tick before either Two Route lip or at the lip. Jump while driving. Compare normal braking, waiting and stopping at full speed. | All four jumps contact the face and launch on tick 1, land on tick 31 at y=128 with impact 11 and recover signed speed 16. Brake travels 24 units in 4 ticks, coast 120 in 16, stop zero in 1. See `test_mirrored_lip_and_previous_tick`, `test_stopping_traces_and_host_fallback` and `realtime.log`. |
| 3B | Try the exact 8-command, 12-point, 120-tick boundary and each independent overflow. Submit a valid WAIT beside an invalid and a missing plan. | Whole invalid submissions rejected. Full and compact histories retain the exact accepted program. At tick 16 WAIT still moves at −8, both fallbacks are at rest. All three releases began at tick 9. See `test_exact_budget_and_next_request`, `test_no_plan_is_not_wait_or_a_player_action` and the Chromium Phase 3 manual test. |
| 3C | Exercise each supported travel policy, speed gate, post-movement pickup, fall and decision clock. | ±8 allowed, ±9 blocked. A falling robot resets at rest in continuous mode. The delayed frozen sample remains identical. See `test_speed_gate_same_tick_crossing_and_pickup`, `test_neutral_decision_ticks_and_freeze`, `test_partial_motor_failure_and_ledge_fallback` and `matrix/summary.json`. |
| 3D | Compare three robots on common samples, vary facing and impact, inspect interrupted jumps. | 90 new cells in three 30-frame sheets. Registration checks use a four-pixel sole tolerance at the (128,239) pivot. All 18 Chromium samples at impacts 5, 14 and 24 kept the mirror, root and pivot, with increasing compression and recovery. See `contacts/reactions.json`, `contacts/candidate-land-*.png`, `stage-final/control.webm` and `stage-final/candidate.webm`. |
| 3E | Power the deck with a robot leaving the island on the same tick. Repeat with no energy after a vent and with a speeding operator. | Both directions have a complete supported deck on tick 1. Only the vent starts in the partial case. Neither effect starts on full failure. See `optimized/candidate-{left-cross,right-cross,left-partial,right-fail}-{before,contact,settled}.png`. |
| 3F | Verify old and new simulations, import their public recordings, check a sparse landing and reject a malformed replacement. | 21 bound simulations and 21 matching final browser worlds, including a window-limit result. The sparse case restored tick 51 after an airborne sample at tick 11. The invalid replacement left it usable. See `verify-records/`, `imports.json`, `presentation-final.log` and repository path `tools/browser/test-results/realtime/phase-3-dom.json`. |
| 3G | Test launch defaults, historical comparisons, role privacy, playback, accessibility and responsiveness. | See the room table, `guards.log`, `equivalence/equality.json`, timing samples and suite results below. |

The new default applies to direct offline realtime launches and the room
picker. The low-level classic settings factory remains available for
historical fixtures. Baseline turns and named experiment profiles keep their
old behavior. The trial constants worked without changing room geometry,
team resources, tick rate or the maximum number of windows. The new HUD and
wire contract describe the movement rules. Existing sensor artwork stays
separate from the spectator changes.

## Offline outcomes

The table gives elapsed simulation ticks, windows used and remaining team
resources. Times describe the fixed offline fixtures only. See the window
programs, per-role costs, checkpoint positions and speeds in
`matrix/summary.json` and public recordings under `matrix/<arm>/events.jsonl`
and `equivalence/<rules>-<view>/events.jsonl`.

| Fixture | Ticks | Windows | Energy / coolant | Stop |
| --- | ---: | ---: | ---: | --- |
| Classic Raised Span, including pre-change `legacy/events.jsonl` | 288 | 3 | 6 / 1 | checkpoint |
| Momentum Raised Span, fixed reactive and mock HTTP | 284 | 3 | 6 / 1 | checkpoint |
| Momentum Raised Span, adaptive | 200 | 3 | 6 / 1 | checkpoint |
| Classic Two Route left | 406 | 4 | 4 / 1 | checkpoint |
| Momentum Two Route left and right, fixed | 412 | 4 | 4 / 1 | checkpoint |
| Momentum Two Route left and right, adaptive | 147 | 4 | 4 / 1 | checkpoint |
| Extended travel left and right, unanimous | 229 | 10 | 4 / 1 | checkpoint |
| Relay left / right, unanimous | 700 | 12 | 2 / 1 left, 2 / 0 right | checkpoint |
| Suppressed callout and wrong route | 600 | 5 | 6 / 1 | window limit as expected |

The manual walkthrough (`walkthrough.json`) reached the shard on tick 160 and extraction on 286.
Changing PYRA's second jump offset to zero produced a deck landing on 159,
wall contact on 163 and extraction after recovery on 446.

For each movement version, the comparison used an unattended run, a browser
that disconnected after Start, ordinary motion and reduced motion. All four
runs matched on every simulation record after removing run IDs, 12 public
consequences without envelope timing and sequence, three releases including
dispositions and start ticks, final state and 18 role request receipts. The
receipts cover the prompt except for the fresh request ID, image bytes and
response contract. The private probe did not enter public events. The
fixture applied the same scripted delay with frozen physics. Wall-clock
timings varied. The two historical comparison readers accepted a compatible
24-call MockTransport fixture. The discussion reader rejected a settings
swap in memory. The window reader rejected a momentum recording.

## Performance

Both arms used Chromium 151.0.7922.34 at 1280 × 850. The control was a
separate export of the base revision. In each of three pairs the control
ran first. Every frozen sample stayed at tick zero for the ten-second wait.
The moving fixture plays a common sequence with three moving actors, active
speech and deck activation. It measures the renderer using a test-only
reference to the scene. The stage-only review clips add captions in the test harness and show the same
samples at a slowed cadence with the character labels hidden during the
movement sequence. These are renderer comparisons. The normal player and
recording paths are checked separately.

Each cell gives control → candidate p95 in milliseconds. Frame and input
counts are per run. The JSON outputs include medians, maxima and counts.
Time to two frames is a scheduling proxy for feedback.

| Sample | Frame interval | Click delay | Click to two frames |
| --- | --- | --- | --- |
| Frozen 1, 664 / 662 intervals, 8 clicks | 16.7 → 16.8 | 1.9 → 1.9 | 30.5 → 31.0 |
| Frozen 2, 663 / 665, 8 clicks | 16.7 → 16.7 | 1.7 → 1.6 | 31.5 → 31.3 |
| Frozen 3, 662 / 662, 8 clicks | 16.8 → 16.8 | 1.3 → 1.4 | 30.3 → 30.7 |
| Moving 1, 347, 8 clicks | 16.7 → 16.7 | 5.8 → 22.4 | 36.3 → 34.9 |
| Moving 2, 347, 8 clicks | 16.7 → 16.7 | 1.3 → 1.0 | 32.7 → 33.0 |
| Moving 3, 347, 8 clicks | 16.8 → 16.8 | 9.6 → 0.9 | 36.0 → 37.3 |
| Moving 1, 695, 32 clicks | 16.7 → 16.7 | 0.7 → 0.8 | 33.4 → 32.0 |
| Moving 2, 695, 32 clicks | 16.8 → 16.7 | 1.4 → 0.8 | 32.2 → 34.7 |
| Moving 3, 695, 32 clicks | 16.7 → 16.8 | 0.8 → 1.0 | 32.4 → 31.5 |

The first eight-click trial in `reel/stats.json` showed three elevated
candidate input maxima. The scene now reuses unchanged canvas scenery
between actor updates, invalidates it for camera, asset and world changes
and redraws active machinery. The repeat in `paired-moving/stats.json`
exceeded both 20% and 4 ms for input latency once in three pairs. The
32-click repeat in `optimized/stats.json` did so zero times. With eight
clicks p95 equals the maximum. The isolated 22.4 ms input sample and a
116.6 ms control frame occurred under concurrent offline checks. The exact
cause of individual stalls is unverified. No repeat crossed the two-pair
review threshold. Compare `paired/` and `paired-final/` for frozen waits.
The three new sheets total 3,345,618 bytes and load only for momentum games.

## Commands and receipts

PowerShell on Windows, Python 3.12.10, Node 24.22.3 and local Playwright 1.62.1.
The test process used the existing isolated interpreter
`C:\Users\darf3\.codex\worktrees\two-route-live\Parallax-Relay-AI-Game\.venv\Scripts\python.exe`
on PATH and as PYTHON, with GIT_CONFIG_COUNT=0, PYTHONDONTWRITEBYTECODE=1
and PLAYWRIGHT_BROWSERS_PATH=0. Global Git settings were unchanged.
Two further copies used the same dependency directory via local junctions.
The source and test files of both copies matched all 583 tracked or
nonignored new files before this note. See `final-hashes.txt` and
`picker-hashes.txt`. The baseline export matched the Git blobs of 192
files after newline normalization. No older worktree's browser captures or
workbench builds were reused as new results.

The following commands returned 0. The first twelve correspond in order
to `checks/0.log` through `checks/11.log`. The committed-diff script checked
the existing merge revision only.

```text
python -m pip check
python -m compileall -q parallax_relay tests scripts site
python -m parallax_relay.play --mock
python -m parallax_relay.play --mock --fast
python scripts/check_mock_runs.py
python scripts/check_rooms.py
python site/build_workbench.py
node --check site/web/app.js
node --check site/web/contracts.mjs
node --test --test-concurrency=1 tests/test_workbench_web.mjs
python tools/realtime_spectator/pack_art.py --check
python scripts/check_committed_diff.py
python -m unittest discover -s tests -p "test_realtime_*.py" -v
node --test --test-concurrency=1 tests/test_realtime_presentation.mjs
python -m parallax_relay.realtime --offline reactive --out runs/phase-3/legacy
python runs/phase-3/guards.py
python runs/phase-3/matrix.py runs/phase-3/matrix
node runs/phase-3/pair.mjs runs/phase-3/equivalence
node runs/phase-3/imports.mjs runs/phase-3/imports.json
python runs/phase-3/fixtures.py
node runs/phase-3/showcase.mjs runs/phase-3/reel
node runs/phase-3/repeat.mjs runs/phase-3/optimized
node runs/phase-3/same-sample.mjs runs/phase-3/paired-moving
node runs/phase-3/landings.mjs runs/phase-3/contacts
node runs/phase-3/clips.mjs
python runs/phase-3/walkthrough.py
node runs/phase-3/stage.mjs runs/phase-3/stage
node runs/phase-3/stage-final.mjs runs/phase-3/stage-final
node runs/phase-3/clips-final.mjs
python runs/phase-3/inventory.py
```

The legacy recording was created before the change. Local proof scripts
and their output paths above are retained with the ignored evidence.
Use fresh destinations for subsequent runs. The CLI verifier ran once per
directory in the following PowerShell expansion. The measurement helper
ran in the corresponding source root with an absolute path under each
sample directory, first `paired`, then `paired-final`.

```powershell
$paths = @(Get-Item 'runs/phase-3/legacy') + @(Get-ChildItem 'runs/phase-3/matrix','runs/phase-3/equivalence' -Directory)
foreach ($f in $paths) {
    python -m parallax_relay.realtime --verify-record $f.FullName
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
}
$workspace = $PWD.Path
foreach ($batch in 'paired','paired-final') {
    foreach ($i in 1..3) {
        foreach ($arm in 'control','candidate') {
            Set-Location $workspace
            if ($arm -eq 'control') { Set-Location runs/phase-3/control }
            $path = Join-Path $workspace "runs/phase-3/$batch/$arm-$i/measurement.json"
            node tools/browser/measure-inference.mjs $path
            if ($LASTEXITCODE) { exit $LASTEXITCODE }
        }
    }
}
Set-Location $workspace
```

| Suite | Counts, exit and evidence |
| --- | --- |
| Realtime Python | 180 passed, zero skipped, exit 0 in `realtime.log`. Includes the 12 tests in `tests/test_realtime_momentum.py`. |
| Presentation and import | 19 passed, zero skipped, exit 0 in `presentation-final.log`. |
| Workbench JavaScript | 77 passed, zero skipped, exit 0 in `checks/9.log`. |
| Art | 12 clips, 132 frames, 12 GIFs and 6 contact sheets checked in `checks/10.log`. |
| Turn-based controls | Both victories in 7 turns, 63 / 42 calls, 5 energy, all scores 100 in `checks/4.log`. |
| `python -m unittest discover -s tests -v` | 627 tests, 6 skipped because Windows link creation was unavailable, zero failures or errors, exit 0 in `suite2.log`. |
| `npm test --prefix tools/browser` | Worktree pass during development, 126 passed, zero skipped, exit 0 in `chromium.log`. The second run in `final/` passed 127 of 128, zero skips, exit 1 in `final-chromium.log`. Its single launcher timeout passed unchanged in isolation. The final isolated run passed all 128 tests, including the room picker, with zero failures, cancellations or skips and exit 0. See `serial-chromium.log` and `serial-exit.json`. All 583 source, fixture, test and asset paths matched the tested copy. The uncommitted implementation is ready for independent review. |
| `node --test --test-name-pattern='offline launcher switches rooms' tools/browser/realtime.test.mjs` | Unchanged focused retry from `picker/`, 1 passed, zero skipped, exit 0 in `picker.log`. This invokes `python -m parallax_relay.realtime --play --no-browser` and plays both choices, including Play again. |

### Failures investigated

- The first full Python run (`suite1.log`, exit 1, 623 tests, 4 errors,
  6 skips) found that older toy worlds lack a movement flag. Unversioned
  worlds use the classic writer. All 10 journal tests passed on focused
  rerun.
- The initial serial run `node --test --test-concurrency=1 tools/browser/realtime.test.mjs`
  passed 69 of 71, exit 1 in `first-browser.log`. Two Phase 2D cases used
  fixed positions from a different journal. The updated cases find the
  second broadcast and next state by event kind. Both passed. R4 saw one
  pending announcement, zero additions on pause and two deliveries after
  resuming. R5 kept both ticks at 56 across stale events and advanced to 57.
- The first manual browser check used a selector inside a collapsed panel.
  After correcting visibility and targeting, the complete case passed.
  Two added JS regressions each failed before correction, exit 1. An
  airborne side contact obscured launch and malformed movement metadata
  was accepted. The final JS run covers both.
- During concurrent measurement and suite runs the copied checkout's
  launcher test reached tick 648 after 36.156 seconds. Its first relay
  wait has a 35-second limit. The same test passed with identical hashes
  and the original timeouts at lower load. The two complete relay runs
  took 30.484 and 28.703 seconds. Treat this as a timing sensitivity
  when scheduling browser work.

- On the first stage clip a bank number overlapped an end brace on the
  powered route. The label now sits below the support. Both mirrored
  samples aligned all three deck numbers at the same vertical coordinate
  (`stage-final.log`). This was the only source edit after the first
  two hash inventories. A third copy in `serial/` matched all 584 files
  including the draft of this report. See `serial-hashes.txt`. The isolated
  rerun uses `npm.cmd test --prefix tools/browser` via `serial.ps1`. The two 1280 × 500 clips decoded in Chromium.
  The Phase 2D clip is 19.16 s and the Phase 3 clip is 18.48 s.

## Review boundaries and inventory

Accessibility evidence covers Chromium DOM changes, keyboard behavior,
compact layouts and reduced motion. No listening with a screen reader or
independent blind character recognition study was performed. Movement
personalities and the feel of contacts still need visual review. Results
cover the locked local environment. Other browser engines, supported
dependency ranges and hosted CI were not run.

- Modified docs include README, ARCHITECTURE, PROTOCOL, PROVENANCE,
  REALTIME_DEMO and RUNNING. This dated note is new.
- Under `parallax_relay/realtime/`, the modified modules are `__main__`,
  coordination, discussion, journal, observations, pacing, physics,
  players, server, session, settings, two_route and wire.
- The spectator changes cover pack_art.py, the animation manifest, web
  app.js, index.html, manual.js, replay.js, scene.js and new motion.js.
  Art additions are 90 PNG frames, three PNG sheets and three GIF previews.
- Tests include new test_realtime_momentum.py and modified
  test_realtime_presentation.mjs and tools/browser/realtime.test.mjs.
- 28 tracked modifications and 99 new files including this note. Nothing staged. The original room-picker worktree still shows its six local changes. The original project checkout retains its untracked plan directory and error log.
