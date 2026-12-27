# Phase 2D spectator verification — December 21, 2026

This is local, offline evidence for the Phase 2D implementation. It does not
establish live-provider behavior or complete the later integrated responsiveness
review. The implementation worktree was based on `origin/main` `910799d` and
included the existing, uncommitted room-picker presentation changes copied from
the separate `codex/offline-room-picker` worktree. That worktree was left intact.

## Browser measurement

The [baseline](2026-12-21-phase-2d-baseline.md) was captured before changing
the presentation. The final sample used the same offline measurement script,
Windows host, headless Chromium 151, 1280 × 850 viewport and synthetic
ten-second broadcast with a late PYRA reply. Both samples kept the displayed
simulation tick at zero. Images and raw JSON remain local in
`runs/phase-2d/baseline/` and `runs/phase-2d/final/`.

| Measurement | Before | After |
| --- | --- | --- |
| Animation-frame interval, median / p95 / maximum | 16.7 / 16.7 / 16.8 ms | 16.7 / 16.7 / 33.4 ms |
| Input timestamp to capture handler, median / p95 | 0.5 / 1.4 ms | 0.6 / 17.6 ms |
| Input timestamp to two animation frames, median / p95 | 30.4 / 31.1 ms | 29.9 / 42.6 ms |
| Readiness JSON decode to the next painted frame | 14.7 ms | 15.6 ms |
| Released speech JSON decode to the next painted frame | 11.2 ms | 13.5 ms |
| Idle sprite frame changes, SPECTRA / PYRA / FLUX | 22 / 22 / 22 | 22 / 22 / 22 |

The input statistics use eight clicks per sample, so p95 is the slowest click;
the final sample had one higher input delay and a maximum frame interval of
33.4 ms. These individual samples are not enough to estimate a performance
distribution or establish a regression. The animation-frame measurements are
browser proxies, not physical-display timing. Further integrated measurement
and visual review remain part of the later planned work.

## Offline verification

- The complete Python suite ran 613 tests with six skips and exit code 0. All
  six skips were unavailable Windows filesystem-link creation. The test process
  used `GIT_CONFIG_COUNT=0` to avoid inherited empty Git configuration values;
  the initial run without that process-local setting had six Git-dependent
  errors. The three affected modules also passed individually with the setting.
- `npm test --prefix tools/browser` passed 76 checks, including the recorded
  timeline unit tests and Chromium spectator and replay checks. The workbench
  Node suite passed 77 checks after its local build was generated.
- A real offline Two Route fixture delayed FLUX's first broadcast for at least
  ten seconds. The phase stayed at the same tick, FLUX remained pending, room
  motion continued, and no dialogue appeared before release.
- Paired complete offline matches, one with animation and one with reduced
  motion, produced identical recorded simulation states and programs,
  consequences, role observation HUDs and image hashes, and outcomes. The
  same runs also had identical released dialogue and private-note checkpoints.
- Browser tests covered a late reply and fallback, a stale readiness event,
  public-speech attention, reconnect and same-tab refresh without repeated
  speech, replay pause and seek, a failed in-flight poll during replay loading,
  and reduced-motion readiness. The test used actual recorded public events as
  well as synthetic fixtures. Desktop and narrow reduced-motion stage images
  were inspected locally; the artistic result still needs the requested review.
- `pip check`, `compileall`, both normal and fast offline mock runs, and
  `scripts/check_mock_runs.py` passed. Both mock matches won in seven turns
  with five energy and scores of 100; they made 63 and 42 fixture calls.

No paid or live-provider run was made. Session-storage-disabled browsers retain
in-memory reconnect deduplication, but cannot preserve that receipt on refresh.
Recording import uses public `events.jsonl` only; older recordings without
wall-time metadata cannot reproduce timing that was never recorded.
