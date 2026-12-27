# Phase 2D keyboard folder import verification, 2026-12-27

Both F5 readiness tests passed in the [Chromium job on e6b67ba](https://github.com/dhar174/Parallax-Relay-AI-Game/actions/runs/52147607107/job/161250817795).
The job passed 121 of 122 tests and exited 1. The separate test
`built workbench imports actual legacy v2 and new v3 directories and JSON`
timed out waiting 3,000 ms for a file chooser.

## Reproduction and correction

A local Chromium probe opened fresh pages against the built workbench
and real loopback companion. On attempt 5 the original sequence timed out
with exit 1. DOM listeners recorded focus, Enter and click on the import
button, then a click on the directory input. The workbench had completed
its initial status render and retained focus through activation.

Playwright enables file chooser interception asynchronously. The old test
registered the listener immediately before sending Enter to the page. Both
keyboard import tests now register the listener before the locator resolves
and focuses the named button for Enter. They also check that the chooser
belongs to the directory input before loading the committed example.
The delayed-status regression still verifies that the original button loses
focus during initialization. The timeout, production code, fixtures and CI
configuration are unchanged.

The updated helper completed 60 consecutive keyboard imports on fresh pages,
each reaching the final state, with exit 0. This exercises the observed
failure window without establishing a failure rate on other machines.
The first attempt to extract the helper into a standalone probe omitted its
assertion import and exited 1. The corrected probe included that import.

Local evidence stays under ignored `runs/phase-2d/pr79-chooser-20261227-1759/`.
The original probe used `node tools/browser/chooser-probe.mjs` in the
`probe` copy and the corrected probe used `node tools/browser/chooser-verified.mjs`.
Their logs use the names `stress` and `stress-verified` with `.out`, `.err` and
`.exit` suffixes. The focused browser run used the following command.

```powershell
node --test --test-name-pattern='^(built workbench imports|workbench readiness)' tools/browser/replay.test.mjs
```

## Offline results

All three verification copies matched the 484 tracked files byte for byte
before launch. The checks used the [manual readiness commands](2026-12-27-phase-2d-manual-readiness.md#offline-checks)
with the focused command above and an additional
`node --check tools/browser/replay.test.mjs`. Both full suites ran without
local recording overrides.

| Check | Result | Exit | Log name |
| --- | --- | --- | --- |
| Focused keyboard import and delayed status | 2 passed | 0 | `focused` |
| Full browser suite | 122 passed in 542.853 seconds, including both keyboard imports and both F5 readiness tests, no skips | 0 | `browser` |
| Python unittest discovery | 615 tests in 1,108.676 seconds, no failures or errors, six skips | 0 | `py` |
| Replay timeline | 14 passed | 0 | `timeline` |
| Workbench build and Node suite | Build succeeded and 77 tests passed | 0 | `build-checks`, `workbench` |
| Normal and fast mock runs and outcome checks | Both won in seven turns with 63 and 42 calls, five energy left and all scores 100 | 0 | `cli-normal`, `cli-fast`, `mock-check` |

The dependency, compilation and JavaScript syntax checks also exited 0.
Five Python skips required symlink creation and one required filesystem
link creation unavailable on this Windows host. The Python log includes
asyncio timing notices. Browser stderr was empty. Accessibility checks
covered DOM behavior without a screen-reader listening session. No paid
or live model calls were made.
