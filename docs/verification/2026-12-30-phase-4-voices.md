# Phase 4D voice checkpoint · 2026-12-30 UTC

The owner accepted 4A–4C before this change and selected OpenAI for the first cloud adapter. The approved Phase 4D plan specifies the Realtime API with `gpt-realtime-2.1-mini`. Verification began on `codex/phase-4-text` based on `87d089672b58292e6e4f89f89cdc1bf6ee162b1d`.

Receipts under `runs/` and `tools/browser/test-results/` are local verification artifacts. The report records their results for repository readers.

## Review scope

The owner reviewed the walkthrough and accepted the 4A–4C visual checkpoint.
The owner then confirmed hearing the installed Windows voices in the local
walkthrough and approved 4D for offline use. This is hands-on confirmation of
audible playback on Dell. Structured intelligibility, speaker-output timing
and hands-on screen-reader listening remain open.

- **Optional device voices.** The spectator starts silent, selects specifically named local voices, and updates the list when the browser reports changes. Controls include enable, role assignments, preview, mute, volume, stop and manual reading. The reader and fullscreen stage expose mute and stop.
- **Optional OpenAI Realtime.** The offline launcher can offer a separately configured speech provider. The OpenAI adapter opens a short WebSocket session per utterance, with a single selected line and role voice. It checks the matching final transcript and completed response before returning PCM in a WAV container. The viewer discards audio that misses the active caption's deadline. A transcript match is a guard against substitutions and extra speech. It does not establish audio fidelity by itself.
- **Credentials and consent.** The trusted launcher accepts masked session-only entry or the dedicated `PARALLAX_SPEECH_OPENAI_API_KEY` variable. Player provider profiles and key references remain independent. A separate viewer opt-in is required for OpenAI, followed by a recording-instance opt-in for imported text. No full recording or private player data is serialized into a speech request. Per-launcher request and estimate limits reserve every dispatch. A viewer's canceled request holds its slot through transport settlement.
- **Qualification boundary.** This checkpoint tests the OpenAI protocol and playback with mocks. Actual provider latency, accuracy, retention configuration and billing require a separately authorized qualification. Existing live player launch profiles retain their current approval scope. Speech provider configuration is currently offered through the offline spectator launcher.

See the [spectator guide](../REALTIME_DEMO.md#optional-character-voices) for the controls and launcher flags.

## Provider comparison

Documentation checked December 30, 2026. These comparisons reflect documented capabilities and project fit. They contain no measured provider latency or listening claims.

| Candidate | Fit and qualification questions |
| --- | --- |
| Browser device voices | Default adapter. Uses selected voices reported as local with no provider credential or usage fee. Voice inventory, English pronunciation and start and stop latency depend on the device and browser. |
| OpenAI Realtime | Selected first cloud adapter. Offers stock voices and a response-specific output transcript, PCM and completion event. The backend sends one public line at a time and buffers audio until it can validate the transcript. The model card lists $0.60 per million input text tokens and $20 per million output audio tokens. Review the account's data controls and measured cost before any live run. [Model](https://developers.openai.com/api/docs/models/gpt-realtime-2.1-mini) · [Realtime guide](https://developers.openai.com/api/docs/guides/realtime-conversations) · [Data controls](https://developers.openai.com/api/docs/guides/your-data) |
| GPT-Live | A continuous, two-way voice session with duration-based billing. It can listen and speak at once and delegate tasks. It lacks Realtime's per-response completion event. Retain as an option for a future voice interaction feature. [Migration guide](https://developers.openai.com/api/docs/guides/live-migration) · [Cost guide](https://developers.openai.com/api/docs/guides/voice-latency-cost) |
| Google Gemini TTS | Compare its single-speaker mode on public technical callouts and guard against inline vocal tags. Verify per-line output, key scope, retention and current pricing before considering an adapter. [Speech guide](https://ai.google.dev/gemini-api/docs/speech-generation) |
| ElevenLabs | Compare stock-voice distinction and interruption with the same text. Check voice and output licensing, pricing, retention and cancellation. [TTS guide](https://elevenlabs.io/docs/overview/capabilities/text-to-speech) |
| Azure AI Speech | Compare language coverage, pronunciation, regional setup and interruption. Verify how SSML and regional credential scopes apply. [Speech guide](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/text-to-speech) |
| Piper | A local neural speech option that requires an engine and model install. Profile CPU contention with movement, and review the engine and each candidate voice's license. [Repository](https://github.com/OHF-Voice/piper1-gpl) |

OpenAI's [speech guide](https://developers.openai.com/api/docs/guides/text-to-speech) lists January 6, 2027 for shutdown of the three legacy Speech API models. The checkpoint has no legacy Audio API route.

## Deadlines

| Adapter | Automatic maximum start delay | Minimum caption time at start | Manual and preview maximum start delay |
| --- | ---: | ---: | ---: |
| Local device | 450 ms | 650 ms | 1,800 ms |
| OpenAI Realtime | 950 ms | 850 ms | 4,200 ms |

Start timing covers the request through playback's start notification. Realtime synthesis has a separate four-second transport deadline plus bounded socket closure. The playback completion allowance estimates duration from text length and is bounded between 3.5 and 30 seconds. These are the tested software cutoffs. Recorded physical audio latency remains unverified.

## Evidence

On Windows, the in-app browser reported three local voices. The assigned device voices were Microsoft David for SPECTRA, Microsoft Mark for PYRA and Microsoft Zira for FLUX. Early SPECTRA and PYRA previews timed out. The tool session could not capture system sound. The later walkthrough and the owner's listening confirmation are recorded separately from those early attempts.

### Windows preview follow-up

A Windows `System.Speech` probe rendered “Right bridge powered.” to a local WAV. Desktop Edge and headless Chromium both received native Web Speech start and end callbacks from Microsoft David. Starts arrived about 232 ms after dispatch. In a fresh, visible in-app walkthrough tab, SPECTRA, PYRA and FLUX each started and completed a preview. The same tab also started an automatic caption and a manual transcript read, and **Stop speech** canceled the reading. These checks used installed device voices. The earlier timeout did not reproduce in the fresh visible tab. The precise cause of the intermittent result was not isolated, and callback verification does not measure speaker output or intelligibility. No timeout, browser setting, or device voice was changed.

| Check | Result |
| --- | --- |
| Realtime WebSocket and trusted service tests | 9/9 passed against synthetic credentials and a mock transport. |
| Actual optional WebSocket client, loopback only | Passed with the locked client library and a local test server. The client read a checked 24 kHz WAV response and refused a redirect to a second loopback server. |
| Playback unit tests and dedicated Chromium voice tests | 11/11 passed. Covered deadline boundaries, priority, local-only filtering, late results, caption and transcript identity, recording consent, mute and stop in the modal and compact fullscreen, and zero external requests. |
| Repository Python 3.12.10 suite on the frozen verification copy | Exit 0. 639 tests, 633 passed and six Windows skips. [Python receipt](../../runs/phase-4/voice-review/python-verified.log) |
| Combined repository Chromium and presentation suite on the verification copy | Exit 0. 174/174 passed with zero skips, including both dedicated voice cases. [Browser receipt](../../runs/phase-4/voice-review/browser-verified.log) |
| Simulation comparisons | 8/8 matched after removing run IDs and wall-clock fields. Each run reached tick 200 with 158 public events, nine dialogue lines, 12 contacts, 202 simulation records and 18 player request hashes. [Comparison receipt](../../runs/phase-4/voice-review/simulation-comparison.json) |
| Workbench JavaScript tests | 77/77 passed. |
| Dependency, JavaScript syntax, Python compilation, normal and fast mock verification | Passed. The mock checker recorded victories in seven turns with 63 and 42 calls, five energy and all scores 100 in both modes. The optional WebSocket wheel installed in an isolated target with its release hash. |

The first full verification on D had saturated recording I/O and several timeouts. An early browser run also identified a compact layout regression from placing the full voice configuration inside the stage controls. The settings moved outside the stage, leaving active mute, stop and volume inside the fullscreen stage. The focused voice run verified the controls with an injected local engine. See the [compact fullscreen capture](../../runs/phase-4/voice-review/fullscreen-compact.png). The device-voice check is separate.

The first Python run on D reported a campaign worksheet source mismatch while the candidate was still changing. Its frozen copy on C passed the worksheet and the full suite. Before handoff, SHA-256 hashes confirmed the implementation and test files in that copy match the review worktree. The original worktree index and Git configuration were preserved.

### Caption and input response

Each row compares three playbacks of the same recording with speech disabled, a responsive fake engine, and a fake engine that never starts. Click samples measure the transcript reader click through two animation frames. The value pairs are milliseconds.

| Playback metric | Disabled | Responsive | Hanging |
| --- | ---: | ---: | ---: |
| Waiting scene, median first caption | 1,047.7 | 1,046.3 | 1,039.1 |
| Waiting scene, 95th-percentile frame interval | 16.8 | 16.8 | 16.8 |
| Waiting scene, 95th-percentile reader click | 36.2 | 39.2 | 32.6 |
| Crossing scene, median first caption | 638.3 | 644.9 | 637.1 |
| Crossing scene, 95th-percentile frame interval | 16.8 | 16.7 | 16.8 |
| Crossing scene, 95th-percentile reader click | 31.3 | 31.2 | 31.5 |

There were 21 or 22 click samples per row. These figures describe local headless runs under mixed system load. The 3 ms longer waiting click tail with the responsive fake engine and the differences in first-caption timing are small sample observations. No live synthesis or target-hardware latency conclusion follows from them. [Timing receipt](../../runs/phase-4/voice-review/pacing.json)

All speech synthesis verification stayed local or used mocks. There were no real provider credentials, provider synthesis calls, commits, pushes or merges.

To repeat the focused check from the checkout root, use the repository Python
environment, the installed browser dependencies, and process-only
`GIT_CONFIG_COUNT=0` on Windows.

```powershell
python -m unittest discover -s tests -p 'test_realtime_speech.py' -v
node --test --test-concurrency=1 tests/test_voice_playback.mjs tools/browser/voice.test.mjs
```

To repeat the local review on Dell, open the [walkthrough](http://127.0.0.1:48904/)
and expand **Character voices**. Choose local voices and use a fixed preview
before playing a scene. That local walkthrough does not expose cloud speech.

## Independent review fixes

| Finding | Correction and regression |
| --- | --- |
| Speech from a replaced room or run | The trusted server invalidates consent for the replaced run and cancels its pending work before publishing the replacement. A delayed mock covers both room switch and restart, stale previews and consent, preservation of an independent import, and retention of the request slot and estimate through settlement. |
| Overlap during a provider switch | The shared player waits for a local engine that still reports speech after cancellation. A fake driver holds the engine busy through a requested cloud preview, then reports idle so a fresh preview can play. |
| Automatic speech during a caption hold | Pausing captions cancels automatic speech. Stepping remains visual and held lines do not resume as an audio backlog. The browser regression checks stepping and verifies that an explicit manual read still works while captions are held. |
| OpenAI usage settlement | Complete, consistent usage from the matching completed Realtime response replaces the estimate under the budget lock. The calculation uses the dated model card, including cached input rates. Missing, partial, contradictory, stale and uncertain usage keeps the estimate. The attempt count is retained in either case. [OpenAI model rates](https://developers.openai.com/api/docs/models/gpt-realtime-2.1-mini) · [Realtime response events](https://developers.openai.com/api/reference/resources/realtime/server-events) |
| Opt-out when voices disappear | **Disable voices** remains enabled when the local catalog becomes empty. The browser regression disables speech with the catalog empty and verifies that the opt-out survives the voices returning. |

### Offline regression rerun

The current rerun uses a hash-checked copy of the candidate on C. The earlier
results in this report describe the pre-review candidate.

| Offline check | Result |
| --- | --- |
| Focused Python speech and JavaScript playback | 11 Python tests and 10 playback tests passed. |
| Focused Chromium voices | Exit 0. 3/3 passed. [Receipt](../../runs/phase-4/review-fixes/voice-focus.log) |
| Full Python 3.12.10 suite | Exit 0. 641 tests, 635 passed and six Windows skips. [Receipt](../../runs/phase-4/review-fixes/python.log) |
| Full Chromium, presentation and playback suite | Exit 0. 176/176 passed with zero skips. [Receipt](../../runs/phase-4/review-fixes/browser.log) |
| Workbench JavaScript | Exit 0. 77/77 passed after generating the build in the fresh checkout. The first invocation lacked the generated contract. [Receipt](../../runs/phase-4/review-fixes/workbench-verified.log) |
| Dependency, compilation and mock games | Exit 0. Normal and fast offline mocks won in seven turns with 63 and 42 calls, five energy and scores of 100. [Receipt](../../runs/phase-4/review-fixes/checks.log) |
| Loopback WebSocket | Exit 0. A real local socket exchanged synthetic events, produced a valid 24 kHz WAV and settled 473 microdollars from the mock usage receipt. [Receipt](../../runs/phase-4/review-fixes/loopback.log) |
| Simulation comparison | Exit 0. All eight speech and visibility cases matched at tick 200, with 158 public events, 202 simulation records and 18 player request hashes per case. [Receipt](../../runs/phase-4/review-fixes/simulation-comparison.json) |
| Matched playback probes | Exit 0. Across 18 replays, the 95th-percentile frame interval was 16.8 ms in all six scene and voice combinations. The 95th-percentile reader response was 30.6–32.1 ms. These are browser timings with simulated voices. [Receipt](../../runs/phase-4/review-fixes/pacing.json) |

Live Realtime speech still needs a separately authorized fixture run to measure
audible accuracy, latency, skips, provider usage and data controls. Combined
live-player speech also requires wiring speech into the supervised live launcher.
This review fix keeps the existing offline launcher scope.

## December 30 automatic cloud caption timing follow-up

The bounded Realtime run played the selected transcript line, but automatic
speech hit the former 950 ms start deadline while the provider was generating
audio. The revised automatic clock allows up to 3,000 ms from caption
activation and closes earlier when only 400 ms of the caption remain. The
player starts the media element muted and unmutes only after the start check.
It silences automatic speech at the caption deadline or an earlier handoff.
The playback controller does not extend the caption or wait on audio from the
game engine.

- In the focused Chromium test, mocked synthesis returned after 1,250 ms.
  The delayed SPECTRA audio played, then stopped before the next audible
  speaker. Raised Span reached the scripted checkpoint at tick 200. The test
  recorded no overlapping playback or audio belonging to a past speaker.
- The captions-only walkthrough used a local prerecorded WAV as synthetic
  provider output. After the change, Chromium played the automatic and
  transcript versions of the same line through to completion. The earlier
  rehearsal skipped the automatic version. Both rehearsals reached tick 200
  and matched all 158 public events and 202 simulation records after removal
  of run IDs and wall-clock fields. The 18 scripted player request metadata
  records also matched after removal of their timestamps. The revised
  walkthrough made zero external browser requests. [Walkthrough receipt](../../runs/phase-4/bounded-openai/local-rehearsal-20261230T143505Z-4ef49b10/viewer-receipt.json)
- The full Python 3.12 suite passed with 635 tests and six skips. The
  playback unit suite passed all 13 tests, including the start window,
  late media callbacks, and cancellation at the caption boundary.
- The full Chromium, presentation and playback run passed 179 of 180 tests,
  including all four voice browser cases. The recording-recovery test
  observed zero restored transcript rows at its assertion and passed on an
  isolated rerun. The full run returned exit 1.

This follow-up made no live requests. Provider latency and audible quality
with the revised timing remain unverified. A short caption can still end
before audio is ready.

### Bounded live follow-up with scripted players

One Chromium viewer ran scripted Raised Span on Dell with
`gpt-realtime-2.1-mini`. The probe allowed three automatic requests and
reserved up to $0.05 in local estimates. It sent no previews or transcript
reads. The scripted match completed at tick 200.

- SPECTRA’s first response arrived in 2.596 seconds and missed the media
  start deadline. The audio stayed muted.
- SPECTRA’s next request was canceled during session setup as the caption
  advanced. No audio started.
- SPECTRA’s last clip began unmuted browser playback at 1.376 seconds into
  its caption. Playback ran for 3.122 seconds and was muted at the handoff
  to PYRA. The browser logged no clip overlap or active audio for the wrong
  caption.

The run accounted for $0.011169, bringing the day's local estimate to
$0.040790. Complete usage on the two successful syntheses priced to
$0.003400 for this run. Provider invoice totals and acoustic output were
unverified. The playback evidence covers SPECTRA and a clean cut to PYRA.
Playback across two character voices remains unverified. [Speech receipt](../../runs/phase-4/bounded-openai/live-20261230T151731Z-b639f9f9/speech-receipt.json) · [Viewer receipt](../../runs/phase-4/bounded-openai/live-20261230T151731Z-b639f9f9/viewer-receipt.json)

### Designated viewer planning hold

The owner approved a bounded hold before movement for one starting viewer's
automatic planning speech. Public messages still pass through the player
barriers, and the players can commit while the viewer plays the released
lines. The timeline holds movement until playback has settled, subject to
the 20-second cap from the first release. Known failures fall back to text.
A timeout ends further holds for that run.

- A mocked OpenAI Chromium test played SPECTRA, PYRA and FLUX in order.
  All three clips ended at tick 0, with each clip stopped before the next
  started. Movement then began and the match reached tick 200.
  [Browser receipt](../../tools/browser/test-results/voice/planning-before-movement.json)
- The full HTML audio path also played three synthetic clips using a local
  WAV fixture. All three ended at tick 0 and movement began at tick 1.
  The observer reported zero overlapping clips and zero external browser
  requests. The previous ungated rehearsal and this gated rehearsal
  matched all 158 public events and 202 simulation records after removing
  run IDs and wall-clock fields. [Walkthrough receipt](../../runs/phase-4/bounded-openai/local-rehearsal-20261230T154532Z-3f639989/viewer-receipt.json)
- The host rejected an acknowledgement from another viewer and a duplicate
  acknowledgement. An unresponsive viewer timed out, and a late
  acknowledgement could no longer delay or release movement. The designated
  viewer could also release all outstanding lines immediately.
- Python 3.12 ran 643 tests with 637 passing and six skips. The focused
  JavaScript and Chromium voice suite passed all 55 tests. Five additional
  browser checks passed for offline launch, fullscreen, caption handoffs,
  and recording recovery. The standard and fast mock games both won.

The planning hold was exercised offline. Provider latency and voice
quality with this hold remain unverified.

### Bounded live test of the planning hold

One designated Chromium viewer started scripted Raised Span and made
three automatic `gpt-realtime-2.1-mini` requests. SPECTRA and PYRA both
finished at tick 0, with HTTP 200 playback acknowledgements. FLUX started
at tick 0 and played for 1.583 seconds before the 20-second hold expired.
The host recorded a timeout with two lines played and one outstanding, then
released movement at tick 1. The browser muted FLUX before it rendered
movement and observed no overlapping or wrong-caption audio. Raised Span
completed at tick 200. The full completion assertion failed because FLUX
did not finish. [Viewer receipt](../../runs/phase-4/bounded-openai/live-20261230T165207Z-644c7982/viewer-receipt.json)

All three synthesis responses contained complete usage. The run accounted
for $0.006225, bringing the day's recorded local estimate to $0.050125
out of the authorized $1.00. [Speech receipt](../../runs/phase-4/bounded-openai/live-20261230T165207Z-644c7982/speech-receipt.json)

### Planning speech completion after the start window

The host now allows new clips to start during a 35-second planning window.
It grants each ready line a separate completion window. That grant keeps
movement held while a healthy clip finishes, including after the planning
start window closes. A stalled player or an unreachable viewer still has
a bounded timeout.

- A Chromium test shortened the start window to five seconds and kept FLUX
  playing past it. The host held movement at tick 0 through the end of the
  line. The three clips played in order without overlap. Separate tests
  verified movement resumes when a clip never finishes and an obsolete
  grant cannot restart canceled audio.
- A second Chromium run used the real media element with synthetic audio
  and delays based on the bounded live trace. All three clips ended at
  tick 0, with zero overlap. Movement began at tick 1, 23.281 seconds after
  the first line was published, and the match reached tick 200. All 158
  public events and 202 simulation records matched the live run after
  removing run IDs and wall-clock fields.
  [Walkthrough receipt](../../runs/phase-4/bounded-openai/local-rehearsal-20261230T165901Z-ea8641cd/viewer-receipt.json)
- The focused JavaScript and Chromium checks passed all 57 tests, and
  five additional browser regressions passed. The full Python run
  recorded 638 passes, six skips, and one Windows loopback connection
  abort (WinError 10053). Isolated reruns passed all 16 spectator HTTP
  tests and all 10 workbench tests.

This correction was verified offline with no additional provider calls.

### Bounded live rerun after the playback completion fix

One designated Chromium viewer in scripted Raised Span made three automatic
`gpt-realtime-2.1-mini` requests. SPECTRA, PYRA, and FLUX played in order and
all finished at tick 0. The browser observed no overlap or audio from the
wrong caption. The host accepted all three completion acknowledgements,
recorded zero outstanding lines, and released movement at tick 1. That was
23.438 seconds after the first published line, beyond the former 20-second
cutoff. The scripted match reached tick 200. [Viewer receipt](../../runs/phase-4/bounded-openai/live-20261230T172321Z-43b433b9/viewer-receipt.json)

The three responses provided complete usage, which priced to $0.006441.
Today's recorded local estimate reached $0.056566 against the $1.00
authorization. [Speech receipt](../../runs/phase-4/bounded-openai/live-20261230T172321Z-43b433b9/speech-receipt.json)

### Pre-PR offline verification

The standard CI browser command now runs the voice playback unit and Chromium
integration tests. The full suite passed all 183 tests with Node 24.22.3.
The full Windows Python 3.12.10 suite completed with 639 passes and six skips,
with no recurrence of the earlier loopback failure. Dependency and compilation
checks passed, and both offline mock games won in seven turns.

The bounded live rerun verified the opening planning round only. The test
viewer muted automatic speech after the first movement to keep the run within
its three-request allowance. Later planning rounds are still unverified live.
The pre-PR checks made no additional provider calls.
