# Phase 2D remediation — independent re-review

**Verdict: Changes requested before independent acceptance.**

The remediation is a substantial improvement. The original visual pause failure is fixed, the complete role-input comparison is considerably stronger, the original malformed-action crash is addressed, and the ten-second inference presentation works in an independently generated offline match.

I found **six remaining actionable findings**, including three medium-severity correctness issues involving accessibility delivery, recording validation, and reconnect behavior. None of the findings establishes a change to authoritative physics or a disclosure of private model reasoning.

The implementation is close enough that I recommend a focused correction pass within Phase 2D. I do not recommend starting a later phase or redesigning the presentation architecture.

---

## 1. Remaining findings

| ID | Severity | Status | Finding |
|---|---|---|---|
| R1 | **Medium** | Confirmed | Seeking and resuming can re-announce historical dialogue |
| R2 | **Medium** | Confirmed | Recording validation accepts malformed actions and reports invented movement information |
| R3 | **Medium** | Confirmed | Reacquiring a session after a 403 can suppress visual speech from a new run |
| R4 | **Medium** | Confirmed | Accessibility announcements continue advancing while recording playback is paused |
| R5 | **Low** | Confirmed | Stale readiness and closure events can overwrite the displayed simulation tick |
| R6 | **Low** | Confirmed | Recording duration, route-span and timing-consistency checks do not fully implement their documented bounds |

I have numbered these separately from F1–F8 so the implementation owner can preserve the original review history.

### R1 — Medium | Seeking can re-announce earlier dialogue

**Related to F1, F3 and F6. Confirmed with the retained real 139-event recording.**

**Locations**

- [app.js:309–320 — announceGroup](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L309)
- [app.js:348–382 — dialogue grouping](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L348)
- [app.js:526–531 — phase closure](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L526)
- [app.js:700–716 — seekReplay](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L700)
- [REALTIME_DEMO.md:102–104 — documented seek behavior](D:/projects/Parallax-Relay-AI-Game-phase-2d/docs/REALTIME_DEMO.md#L102)

The historical seek correctly reconstructs the transcript without immediately showing prior speech bubbles. However, the reconstructed dialogue group retains its earlier lines, and the subsequent nonhistorical event can announce the entire group again.

**Independent reproduction**

I used the owner's retained [recorded-public-events.jsonl](D:/projects/Parallax-Relay-AI-Game-phase-2d/runs/phase-2d/remediation-20261221-2134/recorded-public-events.jsonl).

The first public conversation is recorded as follows.

| Event | Kind | Recorded wall time |
|---:|---|---:|
| 9 | Ready | 1.453 s |
| 10 | Dialogue | 1.469 s |
| 11 | Dialogue | 1.469 s |
| 12 | Dialogue | 1.484 s |
| 13 | Phase closed | 1.500 s |
| 14 | Next phase opens | 1.500 s |

I sought to event 12 and resumed playback.

| Observation | Immediately after seek | After resuming |
|---|---|---|
| Recording position | 12 of 139 | 14 of 139 |
| Current visual speaker | None | None |
| Accessibility announcement length | 0 | 252 characters |
| Historical lines present in announcement | 0 | All three |

I separately sought to event 10. The visual queue correctly resumed with PYRA, while the accessibility announcement included all three lines, including SPECTRA's historical line.

**Impact.** A user navigating recordings with a screen reader can receive dialogue that predates the selected recording position. The discrepancy is particularly important because the viewer promises silent historical reconstruction.

**Suggested remedy**

Track the event sequence of each dialogue line eligible for accessibility delivery. On a seek, preserve historical lines in the transcript and exclude them from subsequent announcements. When a seek lands inside a conversation, announce only newly encountered lines.

**Required regression**

Use real recording positions 10, 11, 12 and 13, or equivalent positions identified dynamically. Observe the live-region mutations after playback resumes and verify that no historical line is announced again.

---

### R2 — Medium | The recording validator accepts malformed actions and invents movement information

**Related to F2. Confirmed in Chromium.**

**Locations**

- [replay.js:53–58 — validatePlan](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/replay.js#L53)
- [replay.js:82–87 — window_started validation](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/replay.js#L82)
- [app.js:400–406 — describeAction](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L400)
- [wire.py:17–22 — realtime command definitions](D:/projects/Parallax-Relay-AI-Game-phase-2d/parallax_relay/realtime/wire.py#L17)

The original `[null]` action crash is addressed. The new validation still treats all meaningful action parameters as optional, regardless of action kind.

**Independent reproduction**

I supplied a legitimate recorded match and initial state followed by a `window_started` event containing the following plan.

```json
{
  "plans": {
    "PYRA": [
      {
        "kind": "RUN"
      }
    ]
  }
}
```

The viewer accepted the recording and reported:

> Loaded public events. Player input images are not included.

The released-plan display then showed:

> PYRA · Run right for undefined ticks

No direction or duration had been supplied.

The formatter defaults to right when the direction is anything other than `-1`. Similar problems are possible for incomplete `MOVE` commands and unsupported action names.

**Impact.** A damaged recording can display a movement direction that the recording never specified. This undermines the requirement that presentation accurately represent publicly released actions and avoid misleading indications of intent.

I found another validation weakness in nested source metadata. A malformed nested source object passed validation and reached the rendering-failure recovery path. The previous recording remained available, but the failure was discovered during rendering instead of during pre-activation validation.

**Suggested remedy**

Implement action-kind-specific validation for supported realtime and baseline commands.

- Require a meaningful supplied direction and duration for `RUN`.
- Validate jump offsets against duration where present.
- Validate baseline `MOVE` parameters separately.
- Preserve legitimate legacy representations and legitimate nullable unused fields.
- Reject unsupported action kinds or explicitly render them as unavailable.
- Validate nested source fields that are consumed by the presentation.

Avoid interpreting a missing direction as a known direction.

**Required regression**

Add the exact missing-field reproduction above, invalid direction, zero duration, invalid jump offsets, unknown action kinds and incomplete baseline movement commands. Assert that rejection happens before replacement and that the current recording remains usable.

**Security distinction.** I found no execution of model-supplied JavaScript or HTML. This is a validation and presentation-integrity issue.

---

### R3 — Medium | A new run can lose visual speech after session reacquisition

**Related to F3. Confirmed with an offline simulated HTTP status and journal endpoint.**

**Locations**

- [app.js:385–398 — visual speech receipt](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L385)
- [app.js:624–628 — run-change handling](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L624)
- [app.js:857–867 — status reacquisition](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L857)
- [app.js:884–892 — HTTP 403 recovery](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L884)
- [realtime.test.mjs:2029–2061 — existing new-run regression](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/browser/realtime.test.mjs#L2029)

The in-memory `deliveredSpeech` set is keyed by event sequence. `applyPage()` clears it when the run ID changes.

However, the status reacquisition path assigns the new `runID` before calling `applyPage()`. As a result, the latter sees the new ID on both sides of the comparison and leaves the old delivered sequence numbers in memory.

**Independent reproduction**

1. Attached to run A containing the first 12 events of a real public journal.
2. Observed its three released messages.
3. Rebuilt the cursor from event 9 through event 12 and verified ordinary deduplication.
4. Returned a simulated HTTP 403 from the journal endpoint.
5. Supplied a new valid status for run B.
6. Supplied run B's journal with the same legitimate sequence numbers.

The observed result was:

| Property | Run A | Run B after reacquisition |
|---|---|---|
| Connection | Connected | Connected |
| Transcript entries | 3 | 3 |
| Accessibility announcement | Delivered | Delivered |
| Visual speaker | SPECTRA | No one speaking |

The automatic visual conversation was suppressed for the new run.

The existing new-run browser test performs a full page reload. Reloading discards the JavaScript set and therefore misses this particular transition.

**Impact.** If a viewer reacquires a replacement session on the same origin without a full document reload, valid new public messages can be silently treated as already delivered.

The normal room-picker replacement flow typically reloads the viewer. I reproduced this through the supported reconnect/error-handling path with simulated responses, rather than through a normal room-picker restart.

**Suggested remedy**

Bind both visual and accessibility delivery state to the run identity at a single well-defined transition point. Clear run-specific in-memory state before overwriting the previous run ID, or key the receipts by both run and sequence.

**Required regression**

Exercise a 403 followed by a successful status reacquisition and new run ID without reloading the document. Verify that genuinely new visual and accessibility speech is delivered exactly once, while same-run recovery still suppresses duplicates.

---

### R4 — Medium | Accessibility announcements continue during replay pause

**Related to F1 and F3. Confirmed with a compressed public-event timing fixture.**

**Locations**

- [app.js:281–292 — announcement timer](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L281)
- [app.js:309–320 — announcement queue](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L309)
- [app.js:691–698 — pauseReplay](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L691)
- [scene.js:343–361 — corrected visual pause behavior](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/scene.js#L343)

The new replay pause logic correctly holds the visual speech clock. The accessibility queue still drains using an independent 600 ms timer.

**Independent reproduction**

I used the real recorded public event payloads with compressed early wall timestamps so multiple conversations became available before the announcement timer finished delivering them. I left a later event scheduled in the future and paused playback.

| Property | Immediately after pause | 1.3 seconds later |
|---|---|---|
| Recording position | Event 110 of 139 | Event 110 of 139 |
| Visual speaker | SPECTRA | SPECTRA |
| Playback button | Play recording | Play recording |
| Live-region content length | 252 characters | 214 characters |

A later conversation reached the live region while the recording was paused.

This is a synthetic timing reproduction. I did not establish that the retained normal-speed Raised Span journal independently produces sufficient announcement backlog.

**Impact.** A viewer who pauses a recording to review a conversation may continue receiving later announcements. The visual and accessibility presentations can diverge.

**Suggested remedy**

Suspend pending recording-related live-region delivery while recording playback is paused. Resume it without replaying previously delivered material. Keep the live-session reconnect queue behavior separate.

The browser cannot necessarily retract speech already being read by an external screen reader. The application can control whether it publishes additional queued announcements to the DOM.

**Required regression**

Queue at least two conversations, pause after the first is delivered, and verify that advancing browser time causes no further nonempty live-region mutation until resume.

---

### R5 — Low | Ignored stale events still overwrite the displayed tick

**Related to F5. Confirmed in Chromium.**

**Locations**

- [app.js:494–499 — generic event tick update](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L494)
- [app.js:526–539 — stale phase and readiness guards](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L526)
- [manual.js:177–184 — manual slot guard](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/manual.js#L177)

The updated readiness handler correctly rejects stale events for the readiness cards and manual editor.

The generic event handler updates the displayed tick before reaching those checks.

**Independent reproduction**

I used the first 43 genuine journal events, reaching a broadcast in window 2 at tick 50. I appended a stale readiness event from window 1 with tick 0 and a new increasing journal sequence.

The viewer reported:

| Component | Observed result |
|---|---|
| Authoritative stage tick | 50 |
| Displayed dashboard tick | 0 |
| Current thinking roles | Correctly unchanged |

**Impact.** A rejected late event can make the spectator appear to have moved backward in time.

There was no change to authoritative simulation state.

**Suggested remedy**

Validate phase-bound events before applying any of their presentation metadata. Alternatively, derive the main displayed tick from accepted world or authoritative progression events and prevent stale readiness metadata from overwriting it.

Extend the stale-event regression to check the dashboard tick, stage tick, status text, readiness content and manual editor together.

---

### R6 — Low | Compatibility limits and timing diagnostics are incompletely enforced

**Related to F2 and F4. Confirmed with direct timeline and import tests.**

**Locations**

- [replay.js:30–48 — route geometry checks](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/replay.js#L30)
- [replay.js:60–65 — recorded timestamp limits](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/replay.js#L60)
- [replay.js:118–172 — timeline reconstruction](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/replay.js#L118)
- [Remediation evidence:40–46 — compatibility bounds](D:/projects/Parallax-Relay-AI-Game-phase-2d/docs/verification/2026-12-21-phase-2d-remediation.md#L40)

The report describes seven-day duration limits and 200-tile route coordinate/span limits.

The validator enforces individual timestamp and coordinate bounds, but some derived values escape those limits.

| Independent test | Observed result |
|---|---|
| Route deck from −200 to +200 tiles | Accepted a 400-tile span |
| Missing wall time with tick advancement representing eight days | Reconstructed 691,200,000 ms with no warning |
| Phase reporting ten seconds elapsed but wall anchors only 30 ms apart | Accepted a 30 ms phase with no inconsistency warning |

For the last case, preferring direct event wall timestamps is a reasonable documented policy. The missing diagnostic is the issue.

**Impact.** Malformed or inconsistent recordings can produce unusually long waits, unreasonable geometry or silently contradictory timelines despite the advertised compatibility checks.

**Suggested remedy**

- Apply the span limit consistently to deck geometry.
- Validate the final reconstructed schedule against the intended duration limit.
- Detect material contradictions between recorded phase durations and available wall-time anchors.
- Preserve valid slight concurrent timestamp regressions.
- Document whether the duration limit applies only to individual metadata fields or to the playable recording as a whole.

---

## 2. Disposition of the original F1–F8

| Original finding | Re-review assessment | Remaining work |
|---|---|---|
| **F1 — Replay speech continues during pause** | **Original visual defect fixed** | R4 covers pending accessibility announcements. |
| **F2 — Malformed recording crash** | **Original crash fixed; partial remediation** | R2 and R6 address incomplete semantic validation and derived bounds. |
| **F3 — Repeated accessibility speech after cursor rebuild** | **Original reconstruction case fixed** | R1 and R3 cover seek and new-session transitions. |
| **F4 — Mixed timing collapses inference waits** | **Original reconstruction case fixed** | R6 covers inconsistent timing and derived duration bounds. |
| **F5 — Readiness changes after phase closure** | **Original readiness-card defect fixed** | R5 covers the remaining stale tick side effect. |
| **F6 — Seeking to zero retains stale room state** | **Fixed in the exercised cases** | R1 is a related historical dialogue reconstruction issue. |
| **F7 — Incomplete role-input equivalence evidence** | **Substantially resolved** | Retain the stated limitations of the separate contact fixture. |
| **F8 — Overlapping thinking cues** | **Original geometry problem substantially resolved** | Visual attribution and comprehensive matrix coverage remain areas for refinement. |

### F1 — Visual pause and remaining reading time

The original failure no longer reproduced.

I played the retained 139-event recording, paused during the first public conversation and advanced nine seconds.

| Observed property | Immediately after pause | Nine seconds later |
|---|---|---|
| Recording position | Event 14 of 139 | Event 14 of 139 |
| Current speaker | SPECTRA | SPECTRA |
| Playback button | Play recording | Play recording |
| Current phase activity | Waiting for action plans | Waiting for action plans |

After resuming, the queue advanced to PYRA.

The separation between `speechUserPaused` and `speechReplayPaused` is appropriate. The reaction calculation now uses the speech clock, while breathing and ambient effects use presentation time. This matches the documented behavior.

I also observed that after the last recorded event, the released speech queue continues to drain. By the end of the extended playback check, the viewer showed no active speaker. This is a reasonable treatment of already-released dialogue.

The fractional-delay scheduling correction using `Math.ceil()` is also appropriate. My real-journal playback proceeded through the end without the previously reported virtual-clock stall.

### F2 and F4 — Current and legacy-compatible recordings

I independently loaded the retained public recordings in Chromium.

| Recording | Events | Final displayed tick | Observed result |
|---|---:|---:|---|
| Raised Span | 139 | 194 | Timed playback reached completion |
| Turn-based baseline | 171 | 7 | Loaded and reconstructed final state |
| Full-discussion recording | 145 | 194 | Loaded with votes and reconstructed final state |
| Two Route | 131 | 129 | Loaded and reconstructed final state |
| Fresh independent delayed Two Route | 226 | 406 | Loaded and exercised the actual delayed broadcast |

The baseline distinction is implemented correctly in the timeline unit test. Untimed baseline turns do not generate artificial 60 Hz physics delays.

The original `[null]` action rejection, private event rejection, public-vote handling and missing-middle timing reconstruction tests passed in my focused Node run.

The application also guards successful and failed status and journal requests after recording activation. The final poll scheduling guard prevents the previously reported zero-delay activity from continuing in recording mode.

The remaining concern is the incomplete validation documented under R2 and R6.

### F3 — Reconnect deduplication

The original ordinary cursor reconstruction no longer repeated visual bubbles or the delivered accessibility announcement in my simulated journal check.

The implementation now distinguishes:

- Conversations queued for visual playback.
- Conversations actually placed into the DOM live region.
- First-attachment history.
- Conversations accumulated during recovery.
- Run-specific accessibility receipts.

Those distinctions improve the design significantly.

I inspected the owner's pagination, multiple-conversation, first-attachment, unavailable-storage and refresh regressions. The remaining defects arise in different transitions, particularly intentional seeking and in-document session reacquisition.

The documented limitation when browser storage is unavailable is reasonable. In-memory receipts cannot persist across a full page reload.

**Accessibility qualification remains DOM-level.** I did not perform an NVDA, JAWS or comparable listening test.

---

## 3. F7 — Independent assessment of the equivalence proof

This is the strongest part of the remediation.

### Request instrumentation

Relevant files:

- [audit_reactive.py:18–34 — canonical receipt construction](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/browser/audit_reactive.py#L18)
- [audit_reactive.py:37–55 — verified offline boundary](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/browser/audit_reactive.py#L37)
- [realtime.test.mjs:1448–1478 — paired-run comparisons](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/browser/realtime.test.mjs#L1448)
- [test_realtime_input_audit.py](D:/projects/Parallax-Relay-AI-Game-phase-2d/tests/test_realtime_input_audit.py)
- [test_realtime_contact_equivalence.py](D:/projects/Parallax-Relay-AI-Game-phase-2d/tests/test_realtime_contact_equivalence.py)

The instrumentation wraps the actual offline `ReactiveAgent.respond` boundary. It constructs a receipt from the assembled request and delegates to the original controller.

It covers:

- The canonical assembled prompt.
- The observation PNG hash.
- The wire contract.
- Output-token limits.
- Image-inclusion settings.
- Experimental condition.
- Role, phase and window identity.
- Presence of public vote context.

The documented exclusion of the randomly generated request ID is justified for the tested deterministic controller.

The dedicated negative-control test also establishes that changing private notes, observation image bytes or the output limit changes the receipt while changing only the random request ID does not.

### Independent retained-data comparison

I independently checked the two referenced paired-run directories, comparing their safe request receipts, simulation histories and relevant public journal records.

| Evidence | Original reactive pair | Full-discussion pair |
|---|---:|---:|
| Animated request receipts | 18 | 18 |
| Reduced-motion request receipts | 18 | 18 |
| Expected role/phase/window coverage | Complete | Complete |
| Matching canonical request receipts | Yes | Yes |
| Public votes events | 0 | 3 |
| Receipts with public vote context | Not recorded by the earlier receipt format | 9 in each run |
| Matching simulation histories | Yes | Yes |
| Matching relevant public journal records | Yes | Yes |
| Final tick | 194 | 194 |
| Final world contains all three robots | Yes | Yes |

The full-discussion pair supplies the stronger evidence. It closes the original concern that vote-dependent request construction might be unexercised.

I also verified that the updated browser test explicitly checks for a populated public result world before comparing it. This corrects the earlier comparison of two absent `result.json.world` properties.

### Contact-sampling limitation

The separate contact test passed independently. It covers:

- Falling.
- Respawning.
- Underside contact.
- Side contact.
- A blocked interaction.

Its `inspect=True` path obtains a detached spectator snapshot and deliberately clears the copied robots before comparing authoritative traces.

That establishes that this detached snapshot operation does not mutate engine state or commands. It does not exercise actual Chromium presentation, animation, reduced-motion settings or every browser-side contact rendering path.

The remediation report accurately acknowledges this distinction.

**F7 verdict: Sufficient for the bounded offline Phase 2D equivalence claim**, provided the handoff retains the distinction between the paired browser matches and separate engine-level contact fixtures.

I observed no change to production physics or coordinator semantics introduced by these tests.

---

## 4. Real ten-second offline inference wait

I generated a fresh independent offline Two Route recording using the specified Python environment.

```powershell
& $python -m parallax_relay.realtime `
  --offline two-route `
  --viable-route right `
  --first-callout-delay 10 `
  --phase-timeout 20 `
  --out runs/phase-2d/review-2d-65e97b
```

The destination was verified to be absent and Git-ignored before use.

### Independent authoritative result

| Measurement | Actual result |
|---|---:|
| Process exit code | 0 |
| Completed | Yes |
| Stop reason | Checkpoint |
| Final simulation tick | 406 |
| Final window | 4 |
| Public journal events | 226 |
| First broadcast opening wall time | 0.531 s |
| SPECTRA readiness | 0.250 s elapsed |
| PYRA readiness | 0.265 s elapsed |
| FLUX readiness | **10.078 s elapsed** |
| First broadcast closure | 10.109 s elapsed |
| Simulation tick during the broadcast | **0** |

The first public dialogue events occurred after FLUX's delayed readiness. The first subsequent commit phase opened at tick zero.

Independent evidence:

- [Public event journal](D:/projects/Parallax-Relay-AI-Game-phase-2d/runs/phase-2d/review-2d-65e97b/events.jsonl)
- [Final public result](D:/projects/Parallax-Relay-AI-Game-phase-2d/runs/phase-2d/review-2d-65e97b/result.json)

### Independent browser playback of that recording

I loaded the newly generated recording into the actual spectator modules and sampled scene presentation at one-second virtual-time intervals.

During the wait I observed:

- Ten distinct FLUX sprite transforms over ten samples.
- FLUX remained the outstanding participant.
- The displayed simulation tick remained zero.
- No dialogue appeared prematurely.
- The visible pending-role strip correctly identified FLUX.
- After release, the transcript contained the two genuine public lines.

This provides independent confirmation that the recording retains a real delayed phase and that its replay preserves the wait while presentation remains active.

I did not independently watch that fresh match through a concurrently attached live spectator. The owner's retained browser tests provide the concurrent-view evidence, and my fresh test independently covers the offline engine and subsequent browser playback.

---

## 5. F8 — Visual assessment and accessibility

### Corrected narrow layout

The new placement logic reserves rectangles for sprites, labels and already placed badges. When no candidate fits, the independent pending-role strip keeps the information available.

The following is the owner's retained corrected narrow capture.

![Corrected narrow-screen thinking cues](D:/projects/Parallax-Relay-AI-Game-phase-2d/runs/phase-2d/remediation-20261221-2134/screenshots/remediation-F8-after.png)

The original direct badge overlap is substantially improved. The labels remain readable for the starting cluster.

### Actual delayed inference

**Late wait**

![Actual offline delay with FLUX still thinking](D:/projects/Parallax-Relay-AI-Game-phase-2d/runs/phase-2d/remediation-20261221-2134/screenshots/remediation-real-wait-late.png)

**Public release**

![Released public speech and pending commit](D:/projects/Parallax-Relay-AI-Game-phase-2d/runs/phase-2d/remediation-20261221-2134/screenshots/remediation-real-wait-release.png)

These captures convey a useful distinction between one robot having an outstanding reply and the next synchronized phase being open while earlier public speech is displayed.

The public release and subsequent commit indicators can coexist without implying that the commit itself has been disclosed.

### Enlarged text and reduced motion

![Reduced-motion enlarged-text room capture](D:/projects/Parallax-Relay-AI-Game-phase-2d/runs/phase-2d/remediation-20261221-2134/screenshots/remediation-F8-reduced.png)

### Fullscreen

![Narrow native fullscreen spectator capture](D:/projects/Parallax-Relay-AI-Game-phase-2d/runs/phase-2d/remediation-20261221-2134/screenshots/remediation-fullscreen-native.png)

The separate status strip is particularly useful in fullscreen, where other dashboard information is unavailable.

### Remaining visual observations

These are refinements and coverage limitations, rather than additional acceptance-blocking findings.

- Closely grouped robots still overlap each other in the actual Two Route simulation. The engine permits overlapping robots, and the presentation appropriately preserves their authoritative positions.
- Some displaced ellipsis badges appear close to machinery. In the late-wait capture, the FLUX badge is visually associated with the right-hand console almost as strongly as with FLUX.
- When a complete `thinking` label is already visible, the additional ellipsis sometimes contributes visual clutter.
- The saved narrow before/after images are visually similar. They offer limited independent evidence of the original geometry failure. The placement implementation and geometry assertions provide stronger evidence.
- The attention effect still mirrors much of the sprite. A spectator could interpret some reversals as movement preparation. The authoritative facing remains separately preserved, and the documentation explains that the effect is decorative.

I would consider suppressing redundant ellipses where the complete role-specific thinking label is already visible. This is an optional visual refinement.

### Geometry-test coverage

The main geometry regression at [realtime.test.mjs:1851–1887](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/browser/realtime.test.mjs#L1851) exercises:

- Three initial room geometries.
- Four viewport widths.
- Four camera selections.
- Enlarged text.
- Additional reduced-motion checks.

The nested geometry loop covers 48 room/width/camera combinations.

An important limitation is that the test asserts badge intersections against visible sprites and labels. It does not establish that every text label remains unobstructed against every other stage element, or that all these combinations were exercised under both fullscreen mechanisms and both motion settings.

The saved screenshots are representative samples. The owner accurately disclosed the missing comprehensive fullscreen matrix.

**F8 verdict: The original specific defect is sufficiently addressed.** I would retain the remaining attribution and comprehensive geometry observations as follow-up quality work.

---

## 6. Privacy, simulation and intent boundaries

**No confirmed privacy or simulation-boundary defect was found.**

The production Python diff remains limited to serving the new replay module in [server.py:18](D:/projects/Parallax-Relay-AI-Game-phase-2d/parallax_relay/realtime/server.py#L18).

I found no corresponding changes to:

- Authoritative physics.
- Collision resolution.
- Role observation generation.
- Actual provider request construction.
- Coordination barriers.
- Command admission.
- Simulation outcomes.

The presentation clock, ambient effects, attention and badge placement remain browser-side.

### Attention source

[scene.js:405–429](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/scene.js#L405) selects machinery from public world geometry and uses the current publicly displayed speaker for teammate attention.

The implementation does not consult private notes, unreleased speech, model reasoning or sealed command plans.

The proximity heuristic remains a simplified proxy for machinery that is visible and relevant to each role. I did not find a demonstration that it reproduces the exact visibility semantics of every role-specific observation in every room.

I would preserve that qualification.

### Imported data

I found no evidence that imported recording contents can execute markup or JavaScript through the reviewed presentation paths.

Imported manual requests are excluded from actual manual-slot creation, and the successful recording activation disables ordinary start and room-selection controls.

The remaining import concerns relate to structural validation and accurate interpretation of malformed data, as documented under R2 and R6.

---

## 7. Independent performance evidence assessment

I recalculated the reported median, nearest-rank p95, maximum and sample counts from the stored individual frame intervals and input observations for **all six remediation measurement samples**.

Every recalculated aggregate matched its stored summary.

### Recalculated measurements

| Sample | Frame count | Frame median / p95 / max | Clicks | Input delay median / p95 | Input to two frames median / p95 |
|---|---:|---|---:|---|---|
| Intermediate 1 | 655 | 16.7 / 16.8 / 33.4 ms | 8 | 0.6 / 1.3 ms | 30.0 / 31.7 ms |
| Intermediate 2 | 658 | 16.7 / 16.7 / 33.4 ms | 8 | 0.5 / 1.2 ms | 30.0 / 31.2 ms |
| Intermediate 3 | 656 | 16.7 / 16.7 / 33.5 ms | 8 | 0.5 / 1.2 ms | 30.5 / 31.8 ms |
| **Final 1** | **658** | **16.7 / 16.8 / 16.8 ms** | **8** | **0.5 / 1.5 ms** | **29.6 / 31.2 ms** |
| **Final 2** | **659** | **16.7 / 16.8 / 16.8 ms** | **8** | **0.6 / 1.2 ms** | **30.1 / 32.1 ms** |
| **Final 3** | **659** | **16.7 / 16.7 / 16.8 ms** | **8** | **0.5 / 1.3 ms** | **28.8 / 30.5 ms** |

All six samples retained tick zero before and after the measurement scenario.

The intermediate samples contained one, one and two frame intervals of at least 25 ms, respectively. The final samples contained zero such intervals across **1,976 observed frame intervals**.

### Relationship to the earlier measurements

| Metric | Original baseline | Original implementation | Final remediation samples |
|---|---:|---:|---:|
| Median frame interval | 16.7 ms | 16.7 ms | 16.7 ms |
| Maximum frame interval | 16.8 ms | 33.4 ms | 16.8 ms in each |
| Maximum sampled input delay | 1.4 ms | 17.6 ms | 1.2–1.5 ms |
| Maximum input-to-two-frames | 31.1 ms | 42.6 ms | 30.5–32.1 ms |

The original high input-delay observation did not recur in the three final samples. The two-refresh-period frame interval recurred in intermediate measurements and did not recur in the final three.

That is encouraging local evidence.

### Limits of the claim

The following limitations still apply:

1. The final input sample comprises 24 clicks spread across three runs. Each run's p95 is its slowest click.
2. All samples use the same synthetic frozen Raised Span scenario.
3. The interval measurements include browser automation and screenshot overhead.
4. The input target is a specific speech-control interaction.
5. Readiness and dialogue feedback use animation-frame scheduling proxies.
6. The original baseline lacks the same retained individual-observation detail available in the remediation samples.
7. Three final runs cannot establish a causal explanation for the disappearance of elevated intervals.
8. These measurements do not establish statistically equivalent performance, physical display scanout latency or provider responsiveness.

**Performance verdict: Adequate evidence for this bounded Phase 2D review.** I would not require another broad measurement campaign to address the remaining correctness findings.

Raw final samples:

- [Final measurement 1](D:/projects/Parallax-Relay-AI-Game-phase-2d/runs/phase-2d/remediation-20261221-2134/measurement-final-1/measurement.json)
- [Final measurement 2](D:/projects/Parallax-Relay-AI-Game-phase-2d/runs/phase-2d/remediation-20261221-2134/measurement-final-2/measurement.json)
- [Final measurement 3](D:/projects/Parallax-Relay-AI-Game-phase-2d/runs/phase-2d/remediation-20261221-2134/measurement-final-3/measurement.json)

---

## 8. Verification actually performed

### Independent executions

| Check | Actual result |
|---|---|
| Implementation branch and base verification | Matched the requested branch and full base SHA |
| Tracked diff and untracked implementation inspection | Completed |
| Repository instructions, approved plan, original review and remediation evidence | Inspected |
| `node --test tests/test_realtime_presentation.mjs` | **9 passed, 0 failed**, exit 0 |
| Focused Python contact-equivalence test | **1 passed**, exit 0 |
| Focused Python input-audit negative-control test | **1 passed**, exit 0 |
| Actual delayed offline Two Route match | **Completed**, exit 0, tick 406, four windows |
| Fresh delayed-match browser replay | Passed the measured wait, readiness and release checks |
| Real 139-event pause and resume | Original nine-second visual pause failure no longer reproduced |
| Real recording seek at a conversation boundary | **Reproduced R1** |
| Malformed action import | **Reproduced R2** |
| Simulated ordinary cursor rollback | Original repeated-announcement behavior no longer reproduced |
| Simulated 403 and new run | **Reproduced R3** |
| Paused recording with announcement backlog | **Reproduced R4** |
| Stale readiness with an older tick | **Reproduced R5** |
| Geometry, duration and inconsistent timing probes | **Reproduced R6** |
| Genuine baseline, Two Route and discussion recording imports | Loaded and reconstructed populated final ticks |
| Retained paired request receipts and histories | Matching in both inspected pairs |
| Six remediation raw timing samples | Recalculated aggregates matched |
| Saved desktop, narrow, reduced-motion, wait and fullscreen imagery | Visually inspected representative captures |
| Whitespace diff check | Exit 0 with Git line-ending warnings |
| Final worktree inventories | Preserved the implementation and original source change inventories |

### Owner verification evidence inspected

I inspected the retained final-suite logs and exit receipts.

| Owner-reported check | Evidence observed |
|---|---|
| Complete Python suite | 615 tests, six skips, retained exit 0 |
| Complete browser suite | 109 passed, zero failed or skipped, retained exit 0 |
| Real delayed-callout browser checks | Both recorded as passing |
| Geometry and fullscreen checks | Recorded as passing |
| Workbench verification | Owner reports 77 checks in an isolated build |
| Mock checks | Owner reports expected normal and fast outcomes |

I did not independently rerun the entire browser suite because the existing suite writes shared named screenshots and rebuilds generated workbench contents. The remediation report documents that behavior. I used separate in-memory Chromium probes and the fresh ignored offline recording to preserve existing evidence.

I also did not independently repeat the complete Python suite, all mock runs, workbench suite, actual screen-reader listening, or an exhaustive fullscreen-by-viewport matrix.

### Worktree preservation

The implementation remains on:

```text
codex/phase-2d-spectator-inference
910799d64f0dbb57b79cba6c71a71c1c360ba48a
```

The final tracked and untracked source inventory matched the initial inspection.

The original `codex/offline-room-picker` worktree retained its six existing modified files.

My only newly generated match evidence is under the fresh ignored directory:

[Independent review artifacts](D:/projects/Parallax-Relay-AI-Game-phase-2d/runs/phase-2d/review-2d-65e97b/)

That directory includes ordinary local offline recording artifacts. Its public event journal and result are linked above. Private fixture contents have not been disclosed.

I made no source edits, commits, pushes, PRs, merges, paid calls, live model calls or global configuration changes.

---

## 9. Phase 2D acceptance assessment

Against the [approved Phase 2D plan](D:/projects/Parallax-Relay-AI-Game/docs/realtime-improvement-plan/phase-2d-spectator-during-inference.md):

| Acceptance criterion | Independent assessment |
|---|---|
| Continuous, legible activity during a ten-second simulated inference delay | **Met** |
| Identical authoritative states, collisions, observations, role inputs and outcomes for identical commands | **Met within the documented offline fixture scope** |
| Unreleased speech and private reasoning remain private | **Met within inspected scope** |
| Thinking and attention reflect public events and visible context | **Substantially met**, with the documented visibility heuristic limitation |
| Shared offline, replay and public live-event presentation | **Substantially met**, with remaining recovery and accessibility inconsistencies |
| Correct late-reply, seek and reconnect behavior without repeated speech | **Not fully met** — R1, R3 and R5 |
| Reduced motion preserves meaningful readiness content | **Met within tested visual and DOM scope** |
| Playback pause preserves conversation progression | **Not fully met** — R4 |
| Imported recordings are validated, inert and accurately represented | **Partially met** — R2 and R6 |
| Before/after responsiveness evidence | **Met as bounded local measurement evidence** |

## 10. Recommended disposition

I recommend **one focused remediation pass before independent acceptance**, in this order:

1. **Unify recording accessibility delivery with seek and pause semantics** — R1 and R4.
2. **Complete semantic recording validation and consistent compatibility limits** — R2 and R6.
3. **Bind visual speech receipts to the actual run transition** — R3.
4. **Prevent rejected stale metadata from changing the displayed tick** — R5.

The owner should retain the existing passing F1–F8 regressions, add targeted reproductions for R1–R6, rerun applicable offline checks and supply a short evidence update.

The current findings do not justify reopening the physics design, altering the model discussion policy, expanding the campaign, or commissioning another general performance investigation.

**Phase 2D is substantially implemented and demonstrably improved. Independent acceptance remains pending the identified correctness fixes.** No push or merge is authorized by this review.