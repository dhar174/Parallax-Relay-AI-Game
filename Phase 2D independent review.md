# Phase 2D independent review

**Verdict — changes requested before acceptance.** The implementation substantially improves the spectator experience during inference, and the separation from the authoritative simulation is convincing. I found reproducible defects in replay pausing, recording import, accessibility-related speech deduplication, legacy timing reconstruction, and replay state restoration. I also found a gap in the verification of complete role-input equivalence.

The owner should address these within Phase 2D before moving on.

## 1. Findings

### F1 — High | Pausing a recording does not pause the speech queue

**Confirmed in Chromium using a real recorded offline match.**

- [app.js, line 628](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L628)
- [scene.js, line 333](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/scene.js#L333)
- [scene.js, line 347](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/scene.js#L347)

`pauseReplay()` stops the recording event scheduler. The speech queue continues to use its independent, advancing `speechTime()` clock and timer.

**Reproduction**

I loaded the retained 139-event `animated/events.jsonl` recorded by the motion-comparison test, started playback, paused during the first released conversation, then advanced Chromium's clock by nine seconds.

| Observed property | Immediately after pause | Nine seconds later |
|---|---|---|
| Recording position | Event 14 of 139 | Event 14 of 139 |
| Playback button | Play recording | Play recording |
| Current speaker | SPECTRA | PYRA |
| Phase | Collecting action plans | Collecting action plans |

The spectator changed speakers while the recording remained paused.

**Impact.** A viewer who pauses to read a line or inspect the current conversation can lose that line. The displayed speaker and corresponding attention reactions continue to progress independently of the paused recording. The existing browser test pauses before dialogue is released, so it misses this case.

**Suggested remedy.** Make replay pause suspend speech progression as well as event progression. Preserve the viewer's independent scrolling preference and reduced-motion preference when playback resumes. Ambient breathing and environmental motion can remain active if that is the intended artistic behavior.

Add a regression that pauses halfway through an active multi-message conversation, advances beyond its entire reading duration, and verifies the speaker, message, queue position and scrolling offset remain unchanged.

---

### F2 — High | A malformed imported recording can terminate playback with an uncaught exception

**Confirmed in Chromium.**

- [replay.js, lines 6–26](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/replay.js#L6)
- [app.js, lines 507–510](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L507)
- [app.js, lines 654–669](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L654)

The importer checks the recording envelope, sequence ordering, run identity and existence of a match event. It does not sufficiently validate the payloads consumed by the existing spectator renderer.

**Reproduction**

I used valid recorded match and initial-state events, followed by a `window_started` event with otherwise valid envelope fields and the following payload.

```json
{
  "plans": {
    "PYRA": [null]
  },
  "dispositions": {
    "PYRA": "ok"
  }
}
```

The file passed the import checks. During playback Chromium reported:

```text
TypeError: Cannot read properties of null (reading 'kind')
    at app.js:510:39
    at Array.every
    at eventRow
    at applyPage
    at replayStep
```

The failure occurs asynchronously, outside the file-input handler's `try` block.

**Impact.** A damaged or manually constructed recording can leave the viewer in a partially applied replay with its scheduler interrupted. The same general risk exists for other event payloads and nested world structures that the renderer assumes are valid.

I found **no evidence of JavaScript execution from imported model text**. This finding concerns malformed-data handling and availability.

**Suggested remedy.**

- Validate event-specific fields and nested structures before activating an imported recording.
- Reject malformed actions, invalid worlds and unsupported private event kinds with a useful diagnostic.
- Handle errors during both replay stepping and seeking.
- Keep the existing viewer usable if a replacement recording fails validation.
- Include the failing event sequence or line number in the diagnostic, without displaying arbitrary private payloads.

The current validation tests primarily exercise envelope errors. Add structurally valid envelopes with malformed nested payloads.

The unchecked `action.kind` expression originated in the carried-over status presentation. Phase 2D introduces the new file-import route that makes this assumption reachable from arbitrary local recordings.

---

### F3 — Medium | Cursor reconstruction can repeat speech through the screen-reader announcement channel

**Confirmed at the DOM level in Chromium. Actual speech synthesis was not tested.**

- [app.js, lines 280–286](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L280)
- [app.js, lines 350–362](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L350)
- [app.js, lines 546–566](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L546)
- [index.html, line 111](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/index.html#L111)

Bubble deduplication and accessibility announcements use separate tracking mechanisms.

The new `deliveredSpeech` set and session-storage receipt protect the bubble queue. `resetPage()` clears `announced`, which tracks the live-region announcements.

**Reproduction**

Using the real recorded public events behind a simulated journal endpoint, I performed the following sequence.

1. Connected at event 9.
2. Delivered the three public dialogue events through event 12.
3. Verified the polite live region received a 252-character announcement.
4. Simulated disconnect and reconnect.
5. Refreshed the same tab.
6. Rebuilt the journal at event 9, then restored events through event 12.

The visual bubbles correctly stayed silent after reconstruction. The `aria-live` region received the **same 252-character announcement again**, with exact string equality.

**Impact.** Users of assistive technology can receive duplicate public speech after a cursor rebuild, even though the visual deduplication tests pass. This leaves the plan's reconnect requirement incomplete.

**Suggested remedy.** Track accessibility delivery by run and stable public message or group identity across reconstruction. Preserve the receipt when rebuilding the same run, clear it when changing runs, and keep intentional recording seeks separate.

Extend the reconnect test with a `MutationObserver` on `#announcements` and assertions for both visual and accessibility delivery.

---

### F4 — Medium | Partially missing wall-time metadata collapses otherwise recoverable inference waits

**Confirmed with synthetic partial-timing input in Chromium.**

- [replay.js, lines 29–59](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/replay.js#L29)
- [test_realtime_presentation.mjs, line 25](D:/projects/Parallax-Relay-AI-Game-phase-2d/tests/test_realtime_presentation.mjs#L25)

`replayTimes()` chooses the wall-time path for the entire recording if **any** event contains a valid `wall_seconds`. Events without wall time inherit the last known timestamp. This bypasses the phase-duration and tick-based reconstruction path for the whole file.

**Reproduction**

I retained a real recorded phase's elapsed-time metadata, removed the wall times from its early events, and supplied a later event with a valid wall timestamp. After only 100 ms of playback, the viewer had already processed the early conversation through event 14, including its released speech.

A phase with a ten-second elapsed time would be affected in the same way if its wall-time fields were missing and a later event provided a wall timestamp.

**Impact.** A mixed-format or partially populated historical recording can present replies and barrier-released dialogue immediately, despite containing enough elapsed-time information to reconstruct a substantial wait.

The existing legacy unit test passes for a recording where all wall times are absent. That is a useful case, but it does not cover this one.

**Suggested remedy.** Reconstruct missing intervals using available phase durations and tick progression, anchored to recorded wall times where possible. Preserve monotonic event order. If mixed-timing recordings are deliberately unsupported, identify that condition explicitly and warn the viewer.

I did not establish that a historical production writer emitted this particular mixed format. The reconstruction defect is reproducible, while the prevalence of affected recordings remains unknown.

---

### F5 — Medium | A late readiness event can overwrite a closed phase's final readiness

**Confirmed in Chromium with a stale event. The underlying readiness check predates Phase 2D.**

- [app.js, lines 488–498](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L488)
- [manual.js, lines 177–184](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/manual.js#L177)
- [Carried-over app.js, lines 465–470](C:/Users/darf3/.codex/worktrees/two-route-live/Parallax-Relay-AI-Game/tools/realtime_spectator/web/app.js#L465)

The readiness handler checks window and phase identity without checking whether the phase is still open. Closing a phase clears `awaitingReplies`, but retains `phase` and `windowNumber`.

**Reproduction**

I supplied the recorded sequence for a completed broadcast, followed by an additional same-window, same-phase `ready` event reporting a SPECTRA fallback.

The resulting display contained:

- `No team replies pending.`
- SPECTRA's readiness card changed to `◇ Fallback`.

The thinking indicator remained cleared, which is correct. The finalized readiness content nevertheless changed.

Additionally, `manual.ready()` is called outside the phase/window guard. An unrelated stale readiness event could affect an active manual editor if one is present.

**Impact.** A spectator can be given an incorrect account of how a completed barrier resolved. The existing stale-event test does not cover a late event with matching identities immediately after closure.

**Suggested remedy.** Accept readiness updates only for an open, matching phase and an outstanding role. Apply the relevant identity checks before forwarding readiness to manual controls. Add cases for a second readiness result, a post-closure result, and a stale manual response.

The normal coordinator appears to constrain which events it emits. I did not reproduce this from the normal offline coordinator itself.

---

### F6 — Medium | Seeking to event zero retains the previous match's status and ambient effects

**Confirmed in Chromium using a complete real recording.**

- [app.js, lines 546–569](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L546)
- [app.js, lines 636–651](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/app.js#L636)
- [scene.js, lines 240–263](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/scene.js#L240)
- [scene.js, lines 732–742](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/scene.js#L732)

**Reproduction**

I played the real 139-event recording to completion, verified its checkpoint result at tick 194, and then moved the recording-position slider to zero.

| Element | Observed after seeking to zero |
|---|---|
| Recording position | Event 0 of 139 |
| Match activity | Match ended |
| Scene heading | Raised Span |
| Visible machine lights | 1 |
| Current speaker | No one speaking |

`resetPage()` updates match status before `seekReplay()` changes `status` to `idle`. Applying an empty event selection does not trigger another status refresh. Separately, scene reset leaves the ambient elements visible, and painting returns early when no world exists.

**Impact.** The viewer can display an ended match and floating machine effects before the recording has begun. The stale descriptive state can also confuse someone switching between different room recordings.

**Suggested remedy.** Establish the new replay state before resetting dependent UI, explicitly reset ambient elements and room-dependent descriptions, then update match status regardless of how many events the seek selected.

Test end-to-zero, end-to-initial-match, and switching between recordings of different rooms.

---

### F7 — Medium | The automated comparison does not establish complete role-input equivalence

**Confirmed verification gap. I found no evidence that animation actually changes role inputs.**

- [realtime.test.mjs, lines 1436–1463](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/browser/realtime.test.mjs#L1436)
- [coordination.py, lines 246–258](D:/projects/Parallax-Relay-AI-Game-phase-2d/parallax_relay/realtime/coordination.py#L246)
- [session.py, lines 375–382](D:/projects/Parallax-Relay-AI-Game-phase-2d/parallax_relay/realtime/session.py#L375)
- [Phase 2D verification report, lines 37–53](D:/projects/Parallax-Relay-AI-Game-phase-2d/docs/verification/2026-12-21-phase-2d-spectator.md#L37)

The automated paired-match test compares simulation records, consequences, observation records and selected result fields. This provides useful coverage.

However, the actual request construction also incorporates phase, released messages, role-local history, private notes, prior rejection information, settings and potentially other discussion context.

The automated comparison does not directly compare these assembled requests. It also reads `result.world` from `result.json`, although the retained result file does not contain that property. Comparing two absent values adds no final-world coverage. Fortunately, the simulation and public result records provide independent evidence of the final world.

**Independent evidence from the retained pair**

I read both recorded matches and compared their relevant records after excluding run identifiers, sequence numbers and wall timestamps.

| Record category | Animated | Reduced motion | Equivalent |
|---|---:|---:|---|
| Simulation records | 196 | 196 | Yes |
| Public consequences | 12 | 12 | Yes |
| Role observations | 9 | 9 | Yes |
| Released dialogue | 9 | 9 | Yes |
| Private-note checkpoints | 3 | 3 | Yes |
| Public result with world | 1 | 1 | Yes |

These records support the owner's equivalence claims for the measured fixture. The additional dialogue and private-note comparisons are particularly useful.

**Remaining gap.** Complete equality of the role requests cannot be established from those records alone. The consequence comparison also does not explicitly demonstrate every collision category.

**Suggested remedy.** Capture canonical offline requests at the fixture boundary for each role, phase and window. Compare their meaningful prompt contents, observation image hashes, role-local context and generation settings, excluding intentionally unique request identifiers and nondeterministic timing.

Add explicit assertions that the intended collision cases occurred. Compare final worlds using a record that actually contains them.

---

### F8 — Low | Narrow-screen thinking badges can conflict with speech labels and neighboring sprites

**Confirmed geometry overlap. The severity of visible obstruction varies with the scene.**

- [scene.js, lines 610–614](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/scene.js#L610)
- [scene.js, lines 680–714](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/scene.js#L680)
- [style.css, line 99](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/style.css#L99)

The new thought badge has a fixed minimum width and is positioned relative to the sprite. Bubble placement does not reserve space for it.

At a 360-pixel viewport with the recorded Raised Span starting positions, Chromium reported the following rounded bounding boxes.

| Element | X | Y | Width | Height |
|---|---:|---:|---:|---:|
| SPECTRA badge | 89 | 703 | 17 | 16 |
| PYRA sprite | 98 | 712 | 21 | 21 |
| PYRA badge | 113 | 703 | 17 | 16 |
| FLUX sprite | 122 | 712 | 21 | 21 |
| SPECTRA thinking label | 21 | 687 | 127 | 19 |

The label overlaps the badge area, and each of the first two badges extends into its neighbor's sprite bounds. Sprite transparency means these bounding-box intersections do not necessarily obscure the entire visible character.

**Impact.** A closely grouped team can become harder to read, especially when the ellipsis duplicates an existing visible `thinking` label. Enlarged text and follow-camera cropping require additional checks.

**Suggested remedy.** Reserve the badge rectangle during bubble placement, suppress redundant badges when the complete thinking label is visible, or move the badge to a collision-aware anchor. Retain the independent badge for docked speech, where it is particularly useful.

Add browser assertions for intersections with visible badge content using actual initial positions and clustered robot positions.

## 2. Visual and behavioral assessment

### The long inference wait

The visual direction is appropriate for Phase 2D. It preserves the illustrated room and draws attention to the robots without presenting speculative strategy as an authoritative decision.

I inspected the retained baseline/final measurements, the implementation, and the existing stage captures.

**Final measurement — opening of the broadcast**

![Phase 2D final measurement showing three robots waiting for replies](D:/projects/Parallax-Relay-AI-Game-phase-2d/runs/phase-2d/final/inference-start.png)

**Synthetic delayed-reply fixture — PYRA still thinking**

![Phase 2D inference capture with PYRA still thinking](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/browser/test-results/realtime/phase-2d-inference.png)

**Reduced-motion mobile fixture**

![Reduced-motion narrow spectator showing readiness content](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/browser/test-results/realtime/phase-2d-reduced-mobile.png)

The captures support the following assessment.

- Pending roles are distinguishable at a glance.
- The labels provide meaningful content independently of motion.
- Sprite orientation, blinks, posture changes, lights and environmental effects provide a reasonable visual vocabulary for waiting.
- The small ambient effects fit the existing room style.
- Character-specific effects are subtle. The shared body movement is more prominent than the individual cooling, scanning and antenna details.
- The duplicated thinking labels and ellipsis marks feel slightly crowded when the team is together.

The implementation has enough visual activity to justify continuing with this design. I would refine the overlapping cues before final acceptance.

### Attention and intent

The machinery lookup in [scene.js, lines 388–413](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/scene.js#L388) uses public positions and fixed proximity thresholds. Attention to a speaking teammate is based on the currently displayed public message.

Neither path consults a sealed plan, model reasoning or an unreleased response.

There are two artistic limitations worth retaining for review.

- Gaze is implemented largely by mirroring the entire sprite. A whole-body reversal can resemble a movement commitment, particularly when it differs from authoritative facing.
- Machinery proximity is a heuristic. The implementation does not directly establish that a candidate is represented in that particular role's current visual projection.

I found no confirmed leak of a private route choice or model intent through these cues. I would describe machinery visibility across all room variants as **partially verified**.

### Reduced motion and accessibility

The implementation correctly separates several content cues from decorative motion.

- Pending, ready and fallback states have readable text.
- A status region describes per-role readiness.
- Thinking marks remain available in reduced motion.
- The visual speech queue honors the existing reduced-motion scrolling behavior.
- The recording controls use standard buttons, a labeled file input and a labeled range control.

The outstanding accessibility concerns are the duplicate live-region delivery in F3, the potential for frequent playback-position announcements from the `<output>` element, and the narrow-screen overlap in F8.

I did not perform an actual NVDA or JAWS listening session. I also did not independently complete a full keyboard, 200% text, native fullscreen and fallback fullscreen matrix during active inference.

## 3. Simulation, privacy and event boundaries

### Authoritative simulation

**Assessment — strong evidence of separation.**

The only tracked Python implementation change is the addition of `replay.js` to the served web-file allowlist in [server.py, line 18](D:/projects/Parallax-Relay-AI-Game-phase-2d/parallax_relay/realtime/server.py#L18).

I found no Phase 2D modifications to the physics engine, collision resolution, role observation generation, coordination logic, provider serialization or authoritative command execution.

Presentation time is derived from browser `performance.now()`. The sprite transformations and gaze data are applied to presentation elements. They do not write the calculated visual direction back to authoritative robot positions or facing.

The retained comparison in F7 independently supports this interpretation.

### Public and private data

**Assessment — no confirmed privacy disclosure.**

I inspected the dialogue-rendering path, readiness handlers, attention logic and recording importer.

- Released text is inserted through text-content operations.
- The thinking indicator is based on phase and role readiness.
- A ready event does not disclose the role's response text.
- Gaze does not select a target from sealed commands.
- Recording playback disables normal start/restart controls and switches to the spectator view.
- The normal private journal format lacks the required public event envelope and is rejected by the importer.

The importer still needs more specific validation, as described in F2. Its current validation should not be described as establishing that every accepted record is public and structurally safe.

### Reconnect and playback

| Scenario | Assessment |
|---|---|
| Ordinary disconnect and reconnect | Visual speech remained continuous in my Chromium check. |
| Same-tab refresh | Previously queued visual speech was suppressed, and the transcript was restored. |
| Cursor rollback and reconstruction | Visual speech stayed deduplicated. The accessibility announcement repeated. |
| Real recording played to completion | Passed in my Chromium check, reaching event 139 and tick 194. |
| Seek during a recording | Reconstruction is supported. Seeking to zero leaves stale presentation state. |
| Pause before message release | Covered by the owner's synthetic test. |
| Pause during displayed speech | Failed in my independent check. |
| Entirely untimed legacy recording | The focused unit test passed using phase duration and tick reconstruction. |
| Partially timed legacy recording | Failed to preserve recoverable waits. |
| In-flight polling during recording load | Success and failure paths contain replay guards. The owner's test explicitly exercises an outstanding failed poll. I did not independently reproduce both races. |

One further behavioral distinction is relevant. The speech receipt is written when a message is **queued**. Refreshing while the first message of a batch is still on screen suppresses the other already-queued messages too. The transcript retains them, and the documentation explicitly describes queued-message suppression. I consider this an owner-visible design decision rather than a separate confirmed violation of the current plan.

## 4. Timing and verification evidence

### Before and after

I inspected the actual retained measurement JSON files and the measurement script.

- [Baseline measurement](D:/projects/Parallax-Relay-AI-Game-phase-2d/runs/phase-2d/baseline/measurement.json)
- [Final measurement](D:/projects/Parallax-Relay-AI-Game-phase-2d/runs/phase-2d/final/measurement.json)
- [Measurement script](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/browser/measure-inference.mjs)
- [Baseline report](D:/projects/Parallax-Relay-AI-Game-phase-2d/docs/verification/2026-12-21-phase-2d-baseline.md)
- [Final verification report](D:/projects/Parallax-Relay-AI-Game-phase-2d/docs/verification/2026-12-21-phase-2d-spectator.md)

The retained values agree with the published tables after rounding.

| Metric | Before | After | Assessment |
|---|---:|---:|---|
| Wait duration captured | 10,528 ms | 10,490 ms | Comparable |
| Displayed tick | 0 → 0 | 0 → 0 | Stable |
| Frame intervals | 661 | 658 | Comparable sample sizes |
| Median frame interval | 16.7 ms | 16.7 ms | Unchanged |
| p95 frame interval | 16.7 ms | 16.7 ms | Unchanged |
| Maximum frame interval | 16.8 ms | 33.4 ms | One sample reached approximately two refresh periods |
| Median input delay | 0.5 ms | 0.6 ms | Small difference |
| p95 input delay | 1.4 ms | 17.6 ms | Higher slowest click |
| Median input-to-two-frames | 30.4 ms | 29.9 ms | Small difference |
| p95 input-to-two-frames | 31.1 ms | 42.6 ms | Higher slowest sample |
| Readiness decode-to-frame | 14.7 ms | 15.6 ms | Single observation per condition |
| Speech decode-to-frame | 11.2 ms | 13.5 ms | Single observation per condition |
| Idle frame changes per robot | 22 | 22 | Same existing atlas cadence |

### Significance of the 33.4 ms frame interval

At approximately 60 Hz, 33.4 ms corresponds to two refresh periods. It is consistent with a missed animation-frame opportunity. A visible hitch is possible.

The unchanged median and p95 indicate that the supplied sample does not demonstrate sustained frame degradation. The summary alone cannot establish precisely how frequently elevated intervals occurred or whether they coincided with screenshots, layout work, asset activity or Playwright interaction.

There is a real potential performance cost worth measuring later. The new scene loop can wake approximately every 100 ms during idle presentation, compared with the former approximately 500 ms idle-frame scheduling.

### Significance of the 17.6 ms input delay

With eight clicks, the reported nearest-rank p95 is the maximum observed click. The final slowest input was approximately one refresh interval later than the baseline slowest input.

This is useful evidence of a possible responsiveness issue. It is insufficient to establish a persistent regression or distribution-level change.

The owner's report appropriately acknowledges that limitation.

### Measurement limitations

There are several additional qualifications.

1. The readiness and speech measurements finish in a `requestAnimationFrame` callback. The callback runs before the browser paints the corresponding frame. These are scheduling proxies for visible feedback.
2. The input measurement observes a click on the speech-pause control. It does not establish responsiveness of every spectator interaction.
3. The synthetic journal keeps the tick at zero by construction. That measurement alone cannot demonstrate that the authoritative simulation remained unchanged.
4. The retained JSON contains aggregate statistics. It does not preserve the complete array of frame intervals or individual click samples for independent reanalysis.
5. The unchanged count of 22 sprite changes measures atlas background-position changes. It does not quantify the added posture, attention, blink or ambient activity.
6. The baseline and final metadata support comparable conditions. I could not independently establish the exact historical source-tree contents at baseline capture from the summary JSON alone.

**Performance verdict.** I would retain these numbers as valid local observations with the existing qualifications. I would not block Phase 2D solely on the 33.4 ms and 17.6 ms values. I would also avoid claiming that responsiveness has been proven equivalent.

## 5. Acceptance against the approved plan

Reference: [Approved Phase 2D plan](D:/projects/Parallax-Relay-AI-Game/docs/realtime-improvement-plan/phase-2d-spectator-during-inference.md).

| Acceptance criterion | Verdict | Basis |
|---|---|---|
| A simulated ten-second inference delay has continuous, legible activity | **Substantially met** | Retained wait evidence, visual captures, animation implementation and focused inspection support the design. Narrow-screen overlap remains. |
| Identical authoritative states, collisions, observations, role inputs and outcomes | **Partially verified** | The retained paired match provides strong equivalence evidence. Complete constructed role requests and explicit collision coverage remain unverified. |
| Unreleased speech and private reasoning stay private | **Met within inspected scope** | No private-response dependency or direct disclosure found in the new presentation path. |
| Thinking and gaze reflect public status and visible context | **Mostly met** | Public phase and speaker context are used. Late same-phase readiness and comprehensive role-specific machinery visibility need attention. |
| Offline, replay and live presentation share behavior | **Partially met** | Shared rendering and event handling exist. Playback pause and timing reconstruction have reproducible defects. Live-provider behavior was intentionally untested. |
| Test late replies, seek and reconnect without repeated speech | **Not fully met** | Visual deduplication works in tested scenarios. Accessibility announcements can repeat, closed-phase readiness can change, and seek-to-zero retains stale state. |
| Reduced motion preserves meaningful content | **Mostly met** | Textual readiness and static indicators are present. Actual assistive-technology behavior and crowded layouts remain incompletely qualified. |

## 6. Worktree attribution

I verified the implementation worktree's branch and HEAD.

| Property | Observed |
|---|---|
| Implementation branch | `codex/phase-2d-spectator-inference` |
| Implementation HEAD | `910799d64f0dbb57b79cba6c71a71c1c360ba48a` |
| Tracked modified files | 8 |
| Untracked implementation/evidence files | 5 |
| Source worktree branch | `codex/offline-room-picker` |
| Source worktree HEAD | `652f3d4a1e7b2ca28bc9c435f629b7135b9ea1cc` |
| Source worktree modified files | 6 |

The source worktree is based on a different commit, so I distinguished carried-over behavior using its working files and diff rather than assuming the two HEADs were identical.

The five untracked files were included in the review.

- [Baseline evidence](D:/projects/Parallax-Relay-AI-Game-phase-2d/docs/verification/2026-12-21-phase-2d-baseline.md)
- [Final evidence](D:/projects/Parallax-Relay-AI-Game-phase-2d/docs/verification/2026-12-21-phase-2d-spectator.md)
- [Presentation unit tests](D:/projects/Parallax-Relay-AI-Game-phase-2d/tests/test_realtime_presentation.mjs)
- [Measurement script](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/browser/measure-inference.mjs)
- [Replay implementation](D:/projects/Parallax-Relay-AI-Game-phase-2d/tools/realtime_spectator/web/replay.js)

The attribution matters especially for F2 and F5. The hold-status interpretation and insufficient readiness guard were present in the carried-over work. Recording import and the new inference presentation make those assumptions relevant to Phase 2D acceptance.

## 7. Checks actually performed

All review activity was offline.

| Check | Actual result |
|---|---|
| Initial `git status --short --branch` | Confirmed requested branch, eight tracked modifications and five untracked files |
| HEAD verification | Matched supplied base SHA |
| Source worktree status and diff inspection | Confirmed six existing modified files |
| Repository `AGENTS.md` and approved plan | Read |
| Tracked implementation and untracked implementation/evidence inspection | Completed |
| `node --test tests/test_realtime_presentation.mjs` | **3 passed, 0 failed**, exit 0 |
| Python inspection through the supplied virtual environment | Successfully instantiated the offline initial world and independently compared retained paired recordings |
| Retained paired-recording comparison | All six compared record categories matched |
| Chromium playback of real recorded public events | Reached event 139 of 139 and checkpoint completion at tick 194 |
| Chromium pause during released speech | **Reproduced F1** |
| Chromium malformed recording | **Reproduced F2** with an uncaught exception and nonzero probe exit |
| Chromium reconnect, same-tab refresh and cursor rollback | Visual deduplication passed. **Reproduced F3** for the live region |
| Chromium partial timing metadata | **Reproduced F4** |
| Chromium post-closure stale readiness | **Reproduced F5** |
| Chromium seek-to-zero | **Reproduced F6** |
| Chromium 360-pixel viewport geometry | **Confirmed F8** |
| Retained baseline/final JSON and screenshot inspection | Published values matched retained summaries |
| `git diff --check` | Exit 0, with Git's existing LF-to-CRLF warnings |
| Final implementation worktree status | Same tracked and untracked file inventory as the initial inspection |

The independent Chromium checks used the existing Playwright installation, the implementation's actual browser modules and artwork, an in-memory offline endpoint, and retained recordings. I used controlled browser time for the replay reproductions.

An initial browser harness attempt failed because it looked for runtime artwork in the spectator artwork directory. I corrected the in-memory routing to use the repository's actual runtime artwork directory before relying on the browser results.

### Remaining verification limits

I did not rerun the complete Python suite, full browser suite, workbench suite, mock campaign or measurement capture. Several of those commands generate files, screenshots, receipts or recording directories. I preserved the requested review-only boundary and inspected the existing evidence instead.

Consequently, the reported **613 Python tests with six skips, 76 browser checks and 77 workbench checks remain owner-reported results**. I have not independently certified those totals.

I also did not independently run a new ten-second wall-clock fixture, perform assistive-technology listening tests, exhaustively qualify every follow-camera and fullscreen combination, or test a live provider.

No credentials were used. No paid calls, file edits, commits, pushes, merges, configuration changes or later-phase work were performed.

## 8. Recommended disposition for the owner

**Keep Phase 2D open.** The implementation is worth retaining, and I see no reason to redesign its basic presentation architecture.

I would prioritize the remaining work in this order.

1. **Correct recording pause and malformed-input handling** — F1 and F2.
2. **Complete event and reconnect correctness** — F3 through F6.
3. **Strengthen the acceptance evidence** — F7, including direct offline request comparison and actual recorded playback assertions.
4. **Refine narrow-screen cue placement** — F8, followed by enlarged-text, follow-camera, fullscreen and accessibility review.

The main achievement is credible. The spectator can communicate that the robots are waiting, observing and reacting while the authoritative world remains stationary. The remaining defects concern how reliably that experience survives playback, recovery and accessibility use. Those are directly within the approved Phase 2D acceptance criteria.