# Phase 2D spectator baseline — December 21, 2026

Captured before the Phase 2D presentation changes, on main `910799d` with the
six existing, uncommitted room-picker spectator improvements copied from the
`codex/offline-room-picker` worktree. The original worktree was not changed.

The offline measurement injects a public broadcast phase over an initial Raised
Span snapshot, releases SPECTRA and FLUX readiness during the wait, and releases
PYRA after ten seconds. It then releases a public line. No provider is called.
The browser is headless Chromium 151 on Windows, viewport 1280 × 850, with
reduced motion disabled. This is one local sample, not a performance guarantee.

| Measurement | Baseline |
| --- | --- |
| Simulation tick before / after wait | 0 / 0 |
| Animation-frame interval, median / p95 / maximum | 16.7 / 16.7 / 16.8 ms (661 intervals) |
| Input timestamp to capture handler, median / p95 | 0.5 / 1.4 ms (8 clicks) |
| Input timestamp to two animation frames, median / p95 | 30.4 / 31.1 ms (8 clicks) |
| Readiness JSON decode to the next painted frame | 14.7 ms |
| Released speech JSON decode to the next painted frame | 11.2 ms |
| Idle sprite frame changes, SPECTRA / PYRA / FLUX | 22 / 22 / 22 |

The paint timings are browser animation-frame proxies rather than measurements
of physical display scanout. Input-to-paint waits for two animation frames after
the click; JSON-to-paint starts after the corresponding response is decoded. The
frame cadence also includes Playwright and screenshot overhead. Raw measurements
and three stage screenshots are retained locally under `runs/phase-2d/baseline/`.

For a comparable sample from a checkout with its browser dependencies installed:

```powershell
$env:PYTHON = '.\.venv\Scripts\python.exe'
node tools/browser/measure-inference.mjs runs/phase-2d/measurement.json
```

Compare using the same machine, browser, viewport, reduced-motion setting, and
scenario. The script uses a loopback offline session and a synthetic event stream;
it does not measure real model latency or real-world accessibility.
