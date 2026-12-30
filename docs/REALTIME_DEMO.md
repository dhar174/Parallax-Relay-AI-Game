# Real-time development demo

Cross a retractable bridge with SPECTRA, PYRA, and FLUX. PYRA cools the motor so
FLUX can power the bridge. The robots must jump onto the raised far bank, where
SPECTRA retrieves the shard. The checkpoint completes when all three robots are
grounded in the extraction zone.

## Start a local match

Use the virtual environment from the repository setup and run from the checkout
root. [Dependency setup](../CONTRIBUTING.md#environment)

```bash
python -m parallax_relay.realtime --play
```

The launcher opens the room picker on Raised Span. Select **Relay Walk** for
the longer room while the game is ready or after a match ends. Each switch
creates a new match on the same browser URL. Both rooms use full discussion.
To open a fixed Raised Span session without the room picker, run
`python -m parallax_relay.realtime --offline reactive --spectate`.

If the browser does not open, open the printed `http://127.0.0.1:<port>/` URL and select **Start match**.
The scene is labeled **Raised Span**. The reactive offline controller chooses
commands from each robot's sampled observations and public dialogue. By default,
each window has one discussion round (broadcast, then commit), a ten-second
timeout per phase, and frozen physics while the robots discuss and commit. This
fixture exercises the scheduler and puzzle. Real-time model cooperation requires
separate evaluation.

The **Match status** strip above the stage shows the next team goal and names the
robot whose caption is on screen. It shows whose replies are pending,
which robots planned to hold, and any blocked action reported by the room.

The **Relay team** cards show readiness during each discussion phase. Pending
robots have thinking labels or marks, and a strip below the stage lists pending
roles. A mark is omitted where it cannot fit without covering another robot or
label. It clears when that role is ready, falls back, or the phase closes.
Only released public messages appear in the spectator. **Public dialogue** keeps
the complete released text in journal order as soon as the viewer receives it.

In an ordinary discussion, the stage presents each message in turn. Short lines
normally stay for two seconds. Longer lines have a six-second automatic limit.
The complete text is available in the reader, including text that does not fit
in a bubble. The match keeps running while captions play, so a caption can refer
to an earlier window. Its speaker and window or phase identify the line. When a
new discussion arrives before the previous one finishes, a busy queue can switch
to catch-up. **Earlier captions** groups the older lines by window and phase,
while the newest line stays active separately. Select an earlier line to read it.
A long line can move into history early during catch-up. **Earlier captions**
remains available after catch-up until the source or history is reset.

The robots may turn toward a visible nearby console or the teammate whose
released message is on screen. A listener's cue means the robot is paying
attention. It makes no promise about the next move. Turns, sensor lights, and room glows are presentation
cues and do not change the simulation. They continue on a presentation clock
while the default discussion clock freezes physics.

Below the stage, use **Text size** to adjust the text. **Pause captions** holds
the current caption. Released messages continue entering the transcript and the
match continues. While captions are held, **Next caption** advances the display
one line at a time. Select **Resume captions** to continue automatically. A
paused recording takes priority over caption advancement. Reduced motion removes
decorative transitions while captions advance. An explicit caption hold
stays in effect if the device's motion preference changes.

**Read current speech** opens the full active line. When no line is active,
**Read latest** opens the latest released line. In the reader, **Previous** and
**Next** follow journal order, and **Jump to latest** opens the newest line. A
selection stays put as new messages arrive. **Return to conversation** closes
the reader and returns focus to its opener or the nearest available control.
The same caption and text-size controls remain available in fullscreen.

Caption pauses do not stop accessibility announcements. The viewer tracks
caption delivery separately from announcements. On first attachment it announces
the latest conversation, and on reconnect it can announce newly released
conversations while earlier text remains in the transcript. Browser session
storage retains delivery receipts for a refresh in the same tab when available.
Otherwise receipts last for the current page. While the reader is open,
announcements use a live region inside the dialog.

**Public dialogue** and **Room events** show the discussion and physical
consequences. Use **Choose view → Player inputs** for each role's 850 × 295 PNG
from the start of the current decision window. All three feeds show the
platform heights and robot positions from that tick. **SPECTRA · Optical**
uses the room artwork and marks the shard. **PYRA · Thermal Bloom** shows
a numbered meter and heat halo for each motor on a dark purple field.
**FLUX · Circuit Relief** shows luminous arrows along powered connections
and battery symbols for available energy cells. In Two Route, CLOSED
identifies the viable circuit. The bridge supports crossing only after
power transfer. See the [sensor verification](verification/2026-12-15-restored-sensors.md). On a narrow screen, select
**Enlarge image** and scroll sideways to inspect the original image.

Live requests pair the PNG with the role's text HUD and discussion context.
The run's `feeds/` folder saves the exact sampled PNGs, and `private.jsonl`
records their hashes with the HUDs. The dashboard loads those saved images and
adds a readable description for the viewer. Select **Spectator view** to watch
the whole room.
Open **Released plans** to check the programs and their shared
start tick.

Select **Play again** after an automatic offline match to start a fresh
match on the same URL. During a match or in manual mode, **Restart Match**
returns the room to tick zero and clears manual drafts. Select **Start match**
when ready. Each new match gets its own recording directory. Press Ctrl+C in the launcher
to close the viewer. The offline modes use no provider credentials or calls.

### Watch a recorded match

Open **Watch a public recording** in the spectator, choose a real-time run's
`events.jsonl`, and select **Play recording**. The file is read locally in the
browser. Opening or playing the recording does not send its dialogue to a
provider. The text can leave the device if you share the recording. The same
room, phase indicators and caption controls are used for a recording and a
running match.

**Pause recording** holds replay time, the current caption, queued captions and
pending announcements. Decorative ambient and idle movement may continue.
Use **Play recording** to resume. If you paused
captions yourself, they stay held after recording playback resumes. At the end
of a recording, the final released group can finish unless you hold it.

Use **Recording position** to seek by event. Seeking restores the public state
and transcript at that point silently. After resuming, only later lines are
delivered. Successfully opening a recording treats it as a fresh local source
and clears the old reader selection, even if you reopen the same file. A
malformed or superseded selection leaves the current view in place.
Return to the current session with **Return to live view**. The current match
can continue while a recording is open.

Playback uses recorded public `wall_seconds` for events that have them. Missing
event times use recorded phase durations and nominal 60 Hz physics tick progress,
bounded by the next wall-time anchor where possible. Turn-based baseline ticks
are not treated as 60 Hz physics ticks. Dialogue with no wall time waits
for its recorded phase barrier. Event order is maintained for slightly out-of-order
timestamps; inconsistent or wholly unavailable timing produces a notice, and
unrecorded waits cannot be recovered. A wall timestamp up to 50 ms behind the
previous event is treated as a slight concurrent regression. When both phase
wall anchors are present, their interval and a recorded phase duration differing
by more than 250 ms or 5% of the duration (whichever is larger) produce an
inconsistency notice; direct wall times retain precedence.

The importer accepts the public event kinds
written by the current real-time and baseline journal writers, including older
public records with optional timing or released-plan fields absent. It validates
the public payloads before replacing the current view, rejects private journal
kinds and malformed records with a line number, and keeps imported content inert.
Supported released actions must have the parameters and ranges of the realtime
or baseline writer; unsupported kinds and incomplete or invalid movement are
rejected. Unused nullable parameters and older omitted unused fields are accepted.
Public recordings are limited to 64 MiB, route coordinates and spans to 200
tiles, and the entire reconstructed playback schedule to seven days. Invalid
geometry is reported as an invalid event; an excessive schedule is rejected
with a duration diagnostic before the current view is replaced.
Only the public event file is imported,
so player input images are unavailable in this view. Public event recordings are
still spectator material and can include released plans, dialogue, and world
state; review them before sharing. `private.jsonl` is not a replay input.

The [Phase 2D baseline](verification/2026-12-21-phase-2d-baseline.md) and
[verification](verification/2026-12-21-phase-2d-spectator.md) document a
repeatable, simulated ten-second wait and browser responsiveness measurements.
To watch a ten-second offline inference wait in a full match, use the existing
delayed-callout fixture:

```bash
python -m parallax_relay.realtime --offline two-route --spectate --viable-route right --first-callout-delay 10 --phase-timeout 20
```

The verified walkthrough includes Chromium captures of readiness, the jump,
extraction, and a failed manual crossing. [Screenshots and recording evidence](verification/2026-11-20-realtime-demo.md)

### Watch in fullscreen

In **Spectator view**, select **Fullscreen** below the stage. The game fills the
display area and keeps the camera, speech, and **Exit to dashboard** controls
visible. If your browser cannot enter native fullscreen, the same controls open
in an in-page **Game-only view**. Use **Exit to dashboard** or Escape to return.
Return to the dashboard for sensor feeds and manual match controls.

**Whole room** frames both banks and the exit. Choose **Follow SPECTRA**,
**Follow PYRA**, or **Follow FLUX** to see a closer view of that robot and the
nearby terrain. You can change cameras from either view. Your selection follows
you back to the dashboard, where **Whole room** also offers **Enlarge room** and
manual panning. The match keeps running through all of these changes.

In game-only and follow views, current speech has a fixed reading area above
the stage. The area can scroll on especially short screens. **Read current speech**
opens the full active message, and **Read latest** is available when no caption
is active. The camera and caption controls wrap as needed when you enlarge text.

## Optional character voices

Open **Character voices**, choose a local device voice for each robot, and
select **Enable voices**. The spectator starts silent. It only offers voices
the browser reports as local. If the device has fewer than three, the
assignments show which voices it shares. A missing voice leaves that role
silent. Use **Preview** to hear the fixed line for a role. The generated
voices are synthetic.

Automatic speech follows new active captions and cuts off when they hand off.
In the transcript reader, **Read aloud** speaks the full selected line.
For a supported scripted match, enable voices before selecting **Start match**
to make that viewer the planning speaker. The viewer reads released team
messages one at a time while the bots prepare their moves. Movement starts
after the plans are sealed and the reads finish. A failed or unavailable
voice leaves that line in text. The host accepts new playback for 35 seconds
from the first released line in a window. A line already admitted to play
can finish past that deadline. A separate watchdog releases movement if
that playback fails to finish, and unstarted lines remain in the transcript.
The designated viewer can release the hold by muting,
stopping, pausing captions, choosing a manual read or preview, or leaving
the viewer. If a disconnection prevents the release signal, the timeout
still applies. Other viewers' controls do not affect the match.

**Mute**, **Volume**, and **Stop speech** are available under the stage and in
the reader. Mute and zero volume stop current speech. Unmuting skips the
accumulated backlog. A device voice may apply volume changes to the next line.
Closing the reader stops manual speech. Pausing or seeking a recording
cancels current speech. **Pause captions** stops automatic speech, and
**Next caption** stays silent while captions are held. **Read aloud**
remains available during the hold. Playback and accessibility announcements
continue to work when voices are unavailable.

### OpenAI Realtime in the local launcher

The optional cloud integration uses the OpenAI Realtime WebSocket with
`gpt-realtime-2.1-mini`. It sends one eligible line or fixed preview through
the local backend. The backend compares the returned transcript with that
line before making audio available. Timeouts, a different transcript,
missing credentials and exhausted limits leave text available. Automatic
OpenAI speech can start within three seconds of caption activation while
more than 400 ms of that caption remain. Playback stops at the caption
deadline or an earlier handoff during ordinary viewing. The designated
planning viewer uses the full-line allowance. Use **Read aloud** to hear
the full line when the ordinary automatic
clip is late or cut short. The revised automatic timing has been tested
with offline fixtures. Actual service use requires approval for the
provider, model, credentials and limits.

For an authorized future run, install the optional locked dependency into
the local virtual environment and explicitly offer OpenAI in the offline
launcher. These flags configure speech only.

```bash
python -m pip install --require-hashes --only-binary=:all: -r requirements-speech.lock
python -m parallax_relay.realtime --play --speech-provider openai --speech-model gpt-realtime-2.1-mini --speech-max-requests 10 --speech-max-microdollars 100000
```

The prompt masks a session-only speech key. Alternatively, use
`--speech-key env` with `PARALLAX_SPEECH_OPENAI_API_KEY` set locally.
The player keys `OPENAI_API_KEY` and `GEMINI_API_KEY` stay with their
existing player profiles. The launcher shows the spectator only whether
a separate speech key is configured. The example reserves up to ten
attempts and an estimated $0.10 of speech use for the launcher session.
The launcher reconciles a complete, matching usage receipt and retains the
estimate when usage is uncertain. The estimate does not guarantee a provider
billing limit.

In the spectator, choose **OpenAI Realtime** and **Allow OpenAI for this
session**. Preview lines and released dialogue can then go to OpenAI and
incur charges. For a recording, also select **Allow this recording**.
The full recording stays in the browser. Only the selected released line
goes to the local backend for synthesis. Opening another recording
revokes its predecessor's permission. A failed import and seeking within the
same recording preserve its permission. A provider change or session close
revokes permission. Local voices require neither consent to send text nor a key.

## Walk through a manual crossing

```bash
python -m parallax_relay.realtime --offline manual --spectate
```

Open the printed URL and select **Start match**. The local controller supplies
the public dialogue while you choose the robots' commands. In **Manual controls**,
build the sequence for each role in the listed order. Use **Add command** and
**Remove command** to match the table. For each RUN choose **Right**, enter
**Duration (ticks)**, and leave **Jump at tick** blank unless the table gives
an offset. Offset zero jumps on the first tick of that RUN. During commitment,
select **Seal SPECTRA plan**, **Seal PYRA plan**, and **Seal FLUX plan** in
any order. The window starts once all three plans are sealed. Update the rows
before sealing the next window.

Each robot can seal 8 commands worth up to 12 action points in 120 ticks.
WALK costs 1 point per started 30 ticks and RUN costs 1 per started 15.
An optional jump adds 2. BRAKE and WAIT cost only time. EMERGENCY_STOP,
JUMP, VENT, REROUTE and COLLECT each cost 2 points and take one tick.
The editor shows slot, time and point totals.

At full speed WAIT takes 16 ticks and 120 subunits to coast to rest.
BRAKE 4 stops in 24 subunits. EMERGENCY_STOP stops immediately on ground.
An unfilled plan causes controlled braking when supported. Slow to walking
speed before operating a motor. Grounded pickups work at any speed.

| Window | SPECTRA | PYRA | FLUX |
|---|---|---|---|
| 1 | RUN 82, BRAKE 4 | VENT, RUN 34, BRAKE 4 | REROUTE, RUN 50, BRAKE 4 |
| 2 | RUN 35 with jump 0, BRAKE 4, COLLECT | RUN 67 with jump 16, BRAKE 4 | RUN 51 with jump 0, BRAKE 4 |
| 3 | RUN 50, BRAKE 4 | RUN 49, BRAKE 4 | RUN 32, BRAKE 4 |

With frozen decisions the windows start at ticks 1, 121 and 241. Venting
and power resolve before the first movement. SPECTRA collects at tick 160,
PYRA lands at tick 167 and the team reaches extraction at tick 286.

To see a failed approach, change PYRA's second jump from 16 to 0. PYRA
lands on the deck at tick 159 and meets the raised face at tick 163.
In window four, use WAIT 1 for SPECTRA and FLUX and give PYRA RUN right
83 with jump 0 followed by BRAKE 4. The team finishes on tick 446.

When watching a public recording, expand the recording picker to read
diagnostics about missing contact details. A confirmed landing without
an impact measurement uses the character's standard reaction. The stage
never invents an unseen landing between two poses.

## Watch the paced turn-based fixture

```bash
python -m parallax_relay.realtime --offline baseline --spectate
```

Open the printed URL and select **Start match**. The spectator shows the
turn-based fixture's public discussion and discrete tile updates. Use the
experiment workbench for turn-based configuration and replay imports. The
fixture demonstrates the event and display paths. [Workbench guide](WORKBENCH.md)

## Exercise the HTTP adapters locally

```bash
python -m parallax_relay.realtime --offline test --spectate
```

Open the printed URL and select **Start match** in the **Offline HTTP adapter
test** viewer. SPECTRA and PYRA use independent OpenAI adapters. FLUX uses the
Gemini adapter. A local MockTransport wraps the offline controller's replies in
provider response shapes. The run exercises the HTTP contract without provider
calls. The recording identifies this source as `offline_test_transport`.

Add `--latency historical --phase-timeout 20` to repeat the nine measured role
and phase delays from the November 15 turn-based smoke. This offline replay
uses historical timings to exercise the scheduler. Real-time provider latency
and the desired quick-play rhythm remain open playtest questions.

## Try adaptive action windows

```bash
python -m parallax_relay.realtime --offline two-route --adaptive --spectate
python -m parallax_relay.realtime --offline reactive --adaptive --spectate
```

Select **Start match**. The green strip below the room reports the last
completed window and the running total of idle ticks skipped. Choose **Player
inputs** to see each illustrated view at the actual sample tick. Restart keeps
adaptive mode and resets the counter. Omit `--adaptive` for the fixed schedule.

After every explicit command, including trailing waits, has elapsed, the team
can finish a window early. All three robots must be grounded and still for six
quiet ticks (100 ms at 60 Hz). The window needs a position change from its
start or a successful interaction. A team that only waits or makes blocked
attempts uses the whole window. The configured cap still applies in midair.
Victory stops play immediately and contributes no skipped ticks.

This option works with the frozen discussion clock in offline `two-route`,
`reactive`, `manual` and `test` sessions. Use a [comparison arm](#prepare-the-two-route-latency-comparison)
for supervised Two Route runs. The offline flag remains limited to frozen
physics sessions. The fixed-window tick numbers
in this guide apply when the option is omitted.

## Compare offline discussions

Use the same illustrated views and an adaptive, frozen clock for every arm.
Try the longer walk in the two-route development room.

```bash
python -m parallax_relay.realtime --offline two-route --adaptive --discussion public-state --compact --travel-vote neutral --spectate
```

The strip shows the current team decision and the number of discussions
skipped. Watch windows 6, 8 and 10. Each takes three fresh commitments
without a new broadcast. Window 7 shows the mandatory regroup. Restart
keeps the policy and resets the count. The room still ends at extraction.

- `--discussion every` runs one broadcast and one commitment per window.
- `--discussion unanimous` requires all three public votes to continue.
- `--discussion public-state` accepts neutral votes when the shared view
  shows a safe walk. A regroup vote always wins.
- `--compact` shortens older HUDs. The current HUD and PNG are unchanged.
- `--travel-vote continue|neutral|regroup` extends only the two-route fixture
  to ten windows. SPECTRA takes shorter steps after collection. PYRA casts
  the specified public vote when the exit opens. Omit this option to play
  the ordinary room.

Discussion trials require `--adaptive` with offline `two-route` or
`reactive`. The default trial timeout is 20 seconds per phase. Omit the
trial flags to retain the original protocol. Live profiles reject them.

To repeat the [six-arm comparison](verification/2026-12-14-phase2c.md),
supply local directories for successful, recorded Hydrogen Low matches and
a fresh output path. The script validates both schedules, runs the offline
fixtures, then writes `comparison.json` next to their journals. It never
contacts a provider. Keep the journals local.

```bash
python scripts/compare_discussions.py --span PATH_TO_RAISED_SPAN --routes PATH_TO_TWO_ROUTE --out runs/discussion-comparison
```

### Test the regroup checkpoints

Both circuits support a ten-window traversal fixture with a private PYRA
cue in window 7, a simulated FLUX broadcast timeout in window 8, and a
neutral PYRA vote in window 9. The cue adds a field to PYRA's offline HUD.
The standard sensor images and route geometry are used.

```bash
python -m parallax_relay.realtime --offline two-route --viable-route right --adaptive --discussion public-state --travel-checkpoints --spectate
python scripts/compare_regroup_checkpoints.py --out runs/regroup-comparison
```

In the spectator, window 7 regroups after a routine skip, window 8 honors
PYRA's request and window 9 regroups after the missing FLUX reply. Window 10
can skip with public-state continuation. Unanimous continuation needs three
affirmative votes and broadcasts again. Replace `public-state` with
`unanimous` or `every` to see the same walk under the other policy.

The comparison includes a quiet walk and a walk with checkpoints on each
circuit, both with full history. It verifies the released votes, matching
observations, shared starts, physics replay and extraction. Pass both
`--left-timings` and `--right-timings` with verified live recordings to
project decision time from past phase durations. The comparison runs
offline and keeps its journals under the requested output directory.

The [relay-walk comparison](RELAY_WALK.md) uses extended banks and a
physical service relay. Its offline HTTP rehearsal uses the bounded
comparison profile without starting a provider request.

## Compare offline timing

Use a twenty-second phase timeout to give slower broadcasts time to land when
evaluating public dialogue. In the FLUX recovery playtest, the historical
delay trace timed out FLUX's broadcasts at ten seconds and delivered all of
them at twenty. Both cutoffs produced the same recovery. [Offline timing and recovery results](verification/2026-11-22-raised-span-timing.md)

To compare the two cutoffs with the historical delay trace, launch the HTTP
fixture with one round and frozen physics. Repeat with `--phase-timeout 20`.

```bash
python -m parallax_relay.realtime --offline test --spectate --latency historical --communication-rounds 1 --clock freeze --phase-timeout 10
```

Add `--phase-timeout 20` to the reactive launch to give each phase the same
headroom without injecting the historical delays. Use `--communication-rounds 2`
to add a negotiation phase. The manual editor and HTTP fixture default to two
rounds, with phase timeouts of 120 and five seconds respectively.

Add `--clock continue` to a fixed offline reactive, test or manual launch to compare gravity
and contacts during discussion. Each role still uses one sample per window and
all plans start on a shared tick. Use `--window-ticks`, `--windows`, and
`--action-points` to vary those limits within 120 ticks and 12 points.

## Try the two-route development room

Two bridges lead from a starting island to raised exits. Only FLUX's circuit
image shows which bridge can be powered. PYRA must vent that motor, FLUX powers
it, and SPECTRA recovers its shard before the team can extract. The local
controllers follow an admitted FLUX callout. SPECTRA and PYRA try left if they
have no callout, then can reroute on a later broadcast.

```bash
python -m parallax_relay.realtime --offline two-route --spectate --viable-route right --first-callout-delay 15 --phase-timeout 20
```

Select **Start match** in the viewer. The first broadcast takes up to the
cutoff. The transcript, bridge status, and role views show the difference
between a published callout and a timed-out one. To repeat with a 10-second
cutoff, change `--phase-timeout` to `10`. The circuit can be `left` or `right`.
Only FLUX's first broadcast gets the injected delay. Later broadcasts use the
normal local response time. Omit `--spectate` for an unpaced physics run with
the same wall-clock response deadlines. The room uses one broadcast, sealed
commitment, a frozen discussion clock, and at most five 120-tick action windows.
See the [offline timing results](verification/2026-11-29-two-route-callout.md).

Add `--missing-callout hold-one-window` to hold SPECTRA and PYRA at the fork
when the first broadcast closes without a FLUX callout. In window 2 they
follow a fresh callout when available and try left otherwise. FLUX continues
to act from its circuit feed. Omitting the option keeps `guess-left`.
Use `--suppress-callout` to make FLUX silent in every window while it still
submits actions. This flag takes precedence over the injected delay.

Run the paced comparison across both policies, both routes, both cutoffs,
and the four callout conditions with a fresh, local output directory.

```bash
python scripts/compare_two_route_fallbacks.py --out runs/two-route-fallbacks
```

The runner records one case at a time and verifies each replay. `summary.json`
reports opening movement, motor approaches, callout admission, elapsed time,
and extraction or the terminal stop. Keep recordings and sampled feeds local.
See the [paced fallback comparison](verification/2026-11-30-two-route-fallbacks.md).

Add `--follow-flux` to try visual recovery. The opening still uses `guess-left`
unless you select `hold-one-window`. From window 2 until the bridge is powered,
the teammates give an admitted FLUX callout priority. During silence they follow
FLUX only when its `F` marker in their own sampled view is clearly inside one
motor's staging area. They wait when there is no clear motor cue.

```bash
python -m parallax_relay.realtime --offline two-route --spectate --viable-route right --suppress-callout --follow-flux --phase-timeout 10
```

Select **Start match** to run at normal pace. Add `--stop-flux-at-fork` to keep
FLUX between the motors while it stays silent. This exercises the ambiguous
position case through the same room and action clock. See the
[paced visual recovery comparison](verification/2026-11-30-two-route-follow-flux.md).

## Check the two-route provider profile

Run either check offline. Each constructs the matching opening observations,
quotes the first broadcast, and prints the supervised live command. No keys or
provider requests are needed for the check.

```bash
python -m parallax_relay.realtime --check --profile dev-two-route-hydrogen-v1 --viable-route right
python -m parallax_relay.realtime --check --profile dev-two-route-hydrogen-v1 --viable-route left
```

For one explicitly authorized match, verify provider access, current rates and
the local credentials first. Use the printed command for the approved side.
The launcher starts the match immediately and prints its loopback viewer URL.
The viewer cannot start or restart paid matches. Keep the recording private.

SPECTRA and PYRA use independent GPT-6 Luna contexts. FLUX uses Gemini 4 Hydrogen
with low thinking. Each sees its own illustrated PNG and physics HUD. Only FLUX's
image identifies the closed circuit. The models choose their own messages and
actions. Injected delays, silence, guesses, holding and visual fallback controls
are confined to the local controller experiment.

The profile allows five 120-tick windows at 60 Hz, one public broadcast then
sealed commitment with physics frozen, 20 seconds per phase, 30 total attempts
without retries, and 240 seconds overall plus up to five seconds of cleanup.
Each attempt has a 4,096 output-token limit and an 8,192 image-token accounting
reserve. The host reserves a full phase against the $1 local estimate before
dispatch. Provider billing can differ. The deadline or budget can stop play early.

On December 14, 2026, the standard input and output rates per million tokens
were $0.10 and $0.50 for [Luna](https://developers.openai.com/api/docs/models/gpt-6-luna.md)
and $1.50 and $7.50 for [Hydrogen](https://aistudio.google.com/docs/pricing#gemini-4-hydrogen).
The [offline transport regression](../tests/test_realtime_two_route_live.py)
uses synthetic replies for both circuits. It tests wiring and replay only.

## Prepare the Two Route latency comparison

Use the same clean checkout, circuit, model assignments, reasoning settings,
and illustrated feeds for all three arms in a block. The profile keeps five
windows, 30 attempts with zero retries, 20 seconds per phase, and 240 seconds
plus up to five seconds of cleanup. The $1 per-match local estimate includes
phase reservations. Provider billing can differ.

| Arm | Action window | History |
|---|---|---|
| fixed-full | Fixed 120 ticks | Full |
| adaptive-full | Six quiet ticks after settlement, with a 120-tick cap | Full |
| adaptive-compact | Six quiet ticks after settlement, with a 120-tick cap | Compact |

All three arms broadcast and commit every window. Comparing the first two
isolates action scheduling. Comparing the last two isolates the reduction
to older HUDs. The spectator shows the active pacing and saved player inputs.

Run these checks for each circuit and confirm the roster, feed, limits, and
opening reservation. They need no credentials and start zero calls.

```bash
python -m parallax_relay.realtime --check --profile dev-two-route-hydrogen-v1 --viable-route right --comparison-arm fixed-full
python -m parallax_relay.realtime --check --profile dev-two-route-hydrogen-v1 --viable-route right --comparison-arm adaptive-full
python -m parallax_relay.realtime --check --profile dev-two-route-hydrogen-v1 --viable-route right --comparison-arm adaptive-compact
```

For Phase 2C.9, revalidate provider access and rates and obtain live-run
approval before using the printed commands. The proposed pilot runs one block
per circuit, serially, with fresh destinations such as
`runs/pilot/right/fixed-full` and `runs/pilot/left/fixed-full`. Six matches allow up to 180
attempts and $6 in aggregate local estimates. Each command launches a single
match. Keep each sibling supervision receipt with its recording.

Generate a local JSON report with one recording per arm for the same circuit.

```bash
python scripts/report_latency_comparison.py --fixed-full runs/pilot/right/fixed-full --adaptive-full runs/pilot/right/adaptive-full --adaptive-compact runs/pilot/right/adaptive-compact
```

A decision pause starts when the coordinator receives the three sampled inputs
and ends when it returns or stops. Count each broadcast and commitment phase
once. The report separately shows per-role response latency and barrier
waiting, total and mean decision pause, simulated and skipped ticks, match and
supervisor wall time, attempts, timeouts, estimated cost and progress through
extraction. The report can show available measurements from stopped runs and
uses JSON null for unavailable measurements. It computes timing deltas only where
both arms have matching configurations, a clean source revision and verified
extraction. A smaller pause matters alongside preserved cooperation, successful
milestones and completion. A 25% reduction in mean pause is a pilot target.

## Verify a physics recording

Use the output directory printed by the launcher in place of `PATH`. Individual
launches create a fresh directory under `runs/`. An optional `--out` takes
a fresh directory path. The verification command reruns the recorded input
schedule and compares state hashes across simulation ticks. Check the stop
reason and the completion state in the output. The directory contains privileged
role recordings and sampled images, so keep it local. [Record formats](PROVENANCE.md#real-time-development-records)

```bash
python -m parallax_relay.realtime --verify-record PATH
```

## Proposed paid demonstration

The offline profile check reports the effective roster, limits, estimated
reservation for the opening broadcast, remaining estimated headroom, and the
proposed launch command. It uses the local proposal and makes no provider calls.

```bash
python -m parallax_relay.realtime --profile dev-bridge-live-v2 --check
```

| Setting | Proposed value |
|---|---|
| SPECTRA and PYRA | Independent OpenAI `gpt-6-luna` contexts |
| FLUX | Gemini `gemini-3.5-flash-lite` |
| Windows | At most seven, 120 ticks each, at 60 Hz |
| Discussion | Broadcast then commit, with physics frozen during both phases |
| Provider attempts | At most 42, one per role per phase, with no retries |
| Time | 20 seconds per phase, 240 seconds total, with up to five seconds of cooperative cleanup |
| Token limits for accounting | 4,096 output tokens and an 8,192 image-token reserve per attempt |
| Spend estimate | $1.00 maximum local estimate. Provider billing can differ. |

The `dev-bridge-live-v1` profile is still available for the original four-window,
36-attempt configuration with broadcast, negotiation, and commitment. In v2, the
overall deadline or budget can end the match before the seventh window.

The separate `dev-bridge-hydrogen-v2` profile selects Gemini 4 Hydrogen for
FLUX with low thinking. `dev-bridge-hydrogen-medium-v2` is the explicit
alternative if low thinking proves inadequate. Both use the v2 limits and
keep SPECTRA and PYRA on independent Luna contexts. Each match uses the
selected level throughout. Hydrogen's Standard rates are $1.50 input and $7.50
output per million tokens, including thinking on the output side.
[Google's Hydrogen rates](https://aistudio.google.com/docs/pricing#gemini-4-hydrogen)

See the [November 29 run with illustrated player inputs](verification/2026-11-29-raised-span-hydrogen-low-illustrated-feeds.md).

```bash
python -m parallax_relay.realtime --profile dev-bridge-hydrogen-v2 --check
python -m parallax_relay.realtime --profile dev-bridge-hydrogen-medium-v2 --check
```

The standard list rates checked on November 20 are $0.10 input and $0.50 output
per million tokens for Luna, and $0.30 input and $2.50 output per million for
Flash-Lite. Project access and acceptance of this exact game schema require the
authorized run. [OpenAI model and pricing](https://developers.openai.com/api/docs/models/gpt-6-luna.md)
· [Google standard pricing](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite)

The initial latency target is at least 90% of attempts within 15 seconds.
In the original historical-delay offline rehearsal, 24 of 27 attempts finished within
15 seconds (88.9%), below the 90% target. Each discussion and action cycle
took roughly 23–25 seconds. [Development-room timing trials](verification/2026-11-20-realtime-playtest.md)

The v2 offline rehearsal reproduced FLUX's fourth-window rejection and reached
team extraction in window seven. [November 25 v2 verification](verification/2026-11-25-raised-span-live-v2.md)

Any provider invocation requires separate explicit approval for one paid run
with this roster and these bounds. Revalidate model availability and the dated
prices and check credentials locally before that invocation. The profile reserves
a full phase before dispatch and retains estimates where usage is unknown.
The live worker stops dispatching at the supervisor's wall deadline.
Further paid attempts require their own approval. [Engine plan and acceptance criteria](REALTIME_ENGINE_PLAN.md)
