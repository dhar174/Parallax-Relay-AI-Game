# Phase 2D manual readiness verification, 2026-12-27

The [Chromium job on df2e6e5](https://github.com/dhar174/Parallax-Relay-AI-Game/actions/runs/51002640090/job/157459187086)
failed the first submit-button assertion in `F5 stale manual readiness cannot seal a newer open slot`.
The job recorded the disabled button but did not capture the journal cursor.

## Reproduction and correction

In an isolated copy, the synthetic journal route delayed each nonempty update
after initial attachment by 300 ms in Node. The test advanced Chromium's
clock by 500 ms. That schedules polling without waiting for the response.
The probe saved the original assertion value and checked it again after event 7.

| Probe | Cursor at assertion | PYRA submit at assertion | PYRA submit after event 7 | Result |
| --- | --- | --- | --- | --- |
| Original test | 1 | Disabled | Enabled | 1 failed, exit 1 |
| Updated test, same delay | 7 | Enabled | Enabled | Both F5 tests passed, exit 0 |

Both F5 tests now wait for the exact journal cursor after advancing the
clock. Event 7 carries a stale window 1 fallback. The manual test requires
window 2 to be accepting a plan, PYRA to remain pending and submit to be
enabled. After event 8, the matching readiness must disable submit and
report a sealed plan for window 2. The delay and instrumentation were
confined to the probe. The application, simulation and CI settings are unchanged.

## Offline checks

The focused F5 and R5 browser run passed all 3 tests. All 14 timeline tests
passed. The first standalone workbench invocation lacked its generated
contract and exited 1. After building the workbench, all 77 tests passed.
JavaScript syntax checks, dependency checks, compilation and both mock CLI
modes passed. The mock checker confirmed two seven-turn victories with 63
and 42 calls respectively, five energy left and all scores 100. These
successful checks exited 0. No paid or live model calls were made.

The isolated Python, browser and focused checkouts matched all 483 tracked
files byte for byte at launch. The checks used Python 3.12.10 and Node
24.22.3. Generated logs and exit receipts remain local under the ignored
`runs/phase-2d/pr79-20261227-1222/` directory. The probe logs are `red.out`
and `green.out`. The normal runs use `focused`, `timeline`, `workbench-built`,
`py` and `browser` with `.out`, `.err` and `.exit` suffixes.

```powershell
node --check tools/browser/realtime.test.mjs
node --check tools/realtime_spectator/web/app.js
node --test --test-name-pattern='^(F5|R5)' tools/browser/realtime.test.mjs
node --test tests/test_realtime_presentation.mjs
python site/build_workbench.py
node --check site/web/app.js
node --check site/web/contracts.mjs
node --test --test-concurrency=1 tests/test_workbench_web.mjs
python -m pip check
python -m compileall -q parallax_relay tests scripts site
python -m parallax_relay.play --mock --out '..\cli-normal'
python -m parallax_relay.play --mock --fast --out '..\cli-fast'
python scripts/check_mock_runs.py
python -m unittest discover -s tests -v
# From tools/browser in the browser checkout
node --test --test-concurrency=1 ../../tests/test_realtime_presentation.mjs replay.test.mjs realtime.test.mjs
```

## Full suite results

| Suite | Result | Exit |
| --- | --- | --- |
| Python unittest discovery | 615 tests in 1,128.752 seconds, no failures or errors, six skips | 0 |
| Browser suite | 122 passed in 539.932 seconds, including both F5 tests and R5, no failures or skips | 0 |

Five Python skips required symlink creation and one required filesystem
link creation unavailable on this Windows host. The verbose Python log
includes asyncio timing notices. Browser stderr was empty. Browser
accessibility checks observed DOM behavior. No screen-reader listening
session was performed.
