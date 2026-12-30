# Player protocol and trust boundary

## Real-time development contract

### Momentum in new offline physics matches

The offline launcher uses the `-momentum-v1` contract suffix and
`realtime-hud-v3` or `two-route-hud-v3`. Original named profiles, comparison
settings and their archived records keep the older contracts described below.
The new HUD gives the acting robot its velocity, ground support, movement
constants and level-ground braking distance (null in flight). Sensor images
retain their original role filters.

Submit 1–8 sequential commands within 12 personal points and 120 ticks.
Use the same four required keys as below with null for unused fields.
Durations and offsets are integers. Costs round up per command.

| Command | Parameters | Personal points |
|---|---|---|
| WALK or RUN | direction −1 or 1, 1–90 ticks, optional jump_at from 0 to ticks minus 1 | 1 per started 30 or 15 ticks respectively, plus 2 for a jump |
| WAIT or BRAKE | 1–120 ticks | 0 |
| EMERGENCY_STOP, JUMP, VENT, REROUTE, COLLECT | No parameters, one tick | 2 |

Speeds use subunits per tick (256 per tile, 60 ticks per second). Walk at
8 or run at 16. Ground drive approaches its target by 2 each tick. Reverse
through zero. WAIT and unused ground ticks slow by 1. BRAKE slows by 4 and
EMERGENCY_STOP zeroes horizontal speed before movement without spending
team energy. Jumping carries momentum. In flight steering changes speed by
at most 1 and neutral flight preserves horizontal speed. Both brakes need
support when the command starts. An airborne attempt consumes its whole
scheduled duration. The robot coasts through any remaining ticks after
landing.

The operator must have support and absolute speed at most 8 before VENT
and REROUTE, including at the service relay. Grounded collection after
movement allows any speed. All reach, ownership, team and resource checks
remain. A routine window allows WAIT, BRAKE and forward WALK or RUN with
no jump or overshoot, including the coast after the last command.

At release the host brakes for a missing or rejected plan. If airborne,
braking begins on the first supported step. The original disposition
remains visible. A fall still cancels the program. All other barrier,
retry and privacy rules apply.

### Original contracts and shared guarantees

The fixed-step room uses a separate request contract. Each role receives its
sampled PNG and physics HUD from the same window-opening tick. In
`realtime-player-v4`, the `realtime-hud-v2` observation names its `sensor_format`
and explains its symbols in `schematic`. SPECTRA receives `illustrated-optical-v1`,
PYRA receives `illustrated-thermal-bloom-v2`, and FLUX receives
`illustrated-circuit-relief-v2`. The latter two restore the November 25
sensor designs. The earlier `illustrated-thermal-v1` and
`illustrated-circuit-v1` images used overlays on an optical scene.
New turn-based observations use the same sensor formats. Use the
PNG for landmarks and sensor readings, and the HUD for exact own elevation,
motion, and ground support. Every phase in a window uses the same PNG and HUD.
Later phases receive released public dialogue and the role's own context. The
HUD gives each robot bounded feedback on its own recent consequences, such as
falls and blocked jumps. Private notes, hidden sensor facts, sealed plans and
spectator readiness are outside the shared player context. Speech intentionally
published by a role becomes public.

The offline two-route development room uses the same reply shapes and barriers
with a `two-route-hud-v1` sample and role-specific illustrated PNGs. Only FLUX's
PNG shows the closed circuit before power is transferred. PYRA sees the motor
heat readings, and SPECTRA sees the shard sites. A dashed wire can be
closed and still be unpowered. Directional glow indicates actual power.
A closed circuit still requires the usual motor checks. Teammates receive FLUX's route
choice through public dialogue. Starting in window 2, the opt-in offline recovery
uses FLUX's position in each teammate's own window-opening image if the bridge
is unpowered and the current window has no admitted callout. The circuit data
stays private.

The two-route provider contract `two-route-player-v2` uses the same illustrated
PNGs with `two-route-hud-v2`. The HUD adds self motion, terrain bounds, movement
constants, interaction ranges, resources, remaining windows, exit status and
bounded feedback from that robot's own events. Only SPECTRA gets shard locations
in its HUD. Motor heat and the circuit clue stay in the respective sensor images.
The powered side becomes visible to everyone once power transfers. The host
publishes one broadcast phase before sealed commitment. No local controller
chooses or corrects the models' actions.

In a supported scripted spectator match, the viewer who starts the match
with automatic voices enabled can hold the start of movement for spoken
planning. Every completed communication phase publishes its public messages
through the usual barrier, and the players can submit their commitments while
the designated viewer reads them in order. The host releases the sealed plans
when playback has finished or the applicable timeout expires. A line needs
host approval before playback can start. That approval gives it a separate
completion deadline so it can finish after the start window closes. Viewer
acknowledgements stay outside player requests and physics state.

The [adaptive schedule](REALTIME_DEMO.md#try-adaptive-action-windows) used
offline and by the opt-in Two Route live comparison arms treats the advertised window length as a cap. The host can discard implicit
neutral padding after six quiet ticks once all commands have elapsed and the
team has settled with progress. Explicit waits retain their full duration.
All players start together and share the next sample tick. Command validation,
observation privacy and phase barriers apply to every comparison arm.
All live comparison arms broadcast and commit each window with the standard
Two Route request and reply schemas.

The [offline discussion trial](REALTIME_DEMO.md#compare-offline-discussions)
adds `-discussion-v1` to the room contract. Two-route trials use the v2 HUD.
Every experimental broadcast requires a public `vote` of `continue`, `neutral`
or `regroup` for the next window, even if the message is empty. All votes
are released together after the barrier. A commitment sees `public_votes`
from that broadcast or the immediately preceding one for a routine walk.
No permission carries across a skipped broadcast. A missing or failed slot
requires another discussion. The offline checkpoint fixture adds a synthetic
thermal self-check to PYRA's own HUD and simulates a FLUX broadcast timeout.
The scheduler sees the public vote and the incomplete round. The private
self-check stays in PYRA's role context.

Skipping requires two consecutive samples with the same open exit and
unchanged public energy and coolant. Every shared actor must be idle with
feet on the exit bank and a full robot width of support. The check uses
the poses and terrain drawn for everyone, without reading private sensors,
notes or the other players' plans. A numeric `routine_exit` permits WAIT and
horizontal RUN toward that coordinate without overshooting. A violation
yields `invalid_routine_action` and the applicable movement fallback. The next
window always regroups. Physics and sealed release are unchanged.

The relay-walk contract extends the Two Route room with a service relay.
The observation's `service_relay` gives the public location and completion
state. Only nearby PYRA receives `your_relay_heat` and its thermal image
shows that relay's reading while approaching on the raised bank. PYRA can
vote to regroup early on a hot reading, or vote to continue when the reading
is cool and travel remains routine. The routine target stops at the relay and servicing it requires
a discussion window. See the [relay-walk runbook](RELAY_WALK.md).

Compact history retains prior sample ticks, own poses, resources, powered
route, exit status and own feedback where present, plus accepted actions
and released chat. It preserves the full current sample, notes and last
rejection. The four-window history limit is unchanged.

Since `realtime-player-v2`, `your_previous_commit_rejection` is null or reports the
validator's reason for rejecting that role's plan in the previous window. The
host supplies `actual` and `limit` for command count, duration, and action
points. The same feedback is available in every phase of the next window, even
with history disabled, and expires after that window. Rejection diagnostics
contain no model text and travel only to the role that submitted the plan.
FLUX's role objective puts grounded team extraction ahead of the optional cell.

Broadcast and negotiate carry public messages. Commit carries commands and
private notes. Every reply echoes the request ID and window assigned by the
host. The command objects use the keys `kind`, `direction`, `ticks`, and
`jump_at`. Unused parameters are null. A `RUN` may include one jump at a
zero-based offset within that command. Programs run sequentially, with neutral
input for unused ticks.

A phase admits valid replies until its monotonic deadline. At the deadline,
missing speech becomes silence. Unfilled commitments use neutral input in
classic games and controlled braking in momentum games. Programs that fail validation leave the role without an accepted plan.
Commands that fail in the world, such as jumping without ground support, consume
their scheduled slot. At release all three programs, including any fallback,
begin at offset zero on the same tick. The host reserves the possible attempts
for every role before starting a phase and accounts for each started attempt.

See the [engine plan](REALTIME_ENGINE_PLAN.md) for the trial command set, costs
and timing examples. The sections below describe the turn-based baseline.

## Observations

`observe(world, role)` produces an immutable `Observation` with role, zero-based
turn, serialized HUD and own PNG bytes. Parsing `.hud` returns a fresh object.
Only this allowlisted projection enters model requests. Full `WorldState.snapshot()`
is privileged. A role does not receive another role's hidden facts or notes.

Own objective and public abilities are text. Shared geometry, robot positions,
resources and public events are allowed in the HUD. Exact motor heat is not exposed
through public text events; it appears only in the thermal sensor. Static action
instructions do not reveal item coordinates. Private data explicitly communicated
by a player becomes public by design.

Every current phase uses the same starting observation. Later phases add completed
public message batches, not newly computed world states. Own recent histories
contain prior own HUDs/actions and public chat/results, never other private HUDs.
A player can preserve visual findings in its own factual notes between turns.
Images from previous turns are not resent. `history_turns=0` disables history but
not the explicit latest private note.

## Reply shapes

Broadcast and negotiation:

```json
{"turn":0,"message":"I can see the motor is hot. I will vent before you reroute."}
```

Commitment:

```json
{"turn":0,"action":{"kind":"VENT","direction":0,"steps":0},"notes":"Venting this round. Confirm the bridge extends before moving."}
```

All keys are required. All objects reject extra keys, duplicate keys, wrong types
and stale turns. No Markdown fences or prose wrappers are accepted. Public message
maximum is 400 characters; notes maximum is 1000. Notes are brief facts, uncertainty
and intent, not a request for a chain of thought. An empty string is legal.

Action kinds: `MOVE`, `WAIT`, `VENT`, `REROUTE`, `COLLECT`, `UNLOCK`.
MOVE uses direction -1 or +1 and steps 1 or 2. Other actions require both fields
to be zero. The parser accepts integer values, but the engine treats noncanonical
non-MOVE parameters as an illegal action: no action effect, one turn consumed, and
an explicit `{role}: invalid {kind} parameters; treated as WAIT` event. No schema
repair/provider retry is granted; the submitted action remains in the record. The host
assigns role; a response cannot select another player. The schema permits integer
values so that gameplay-invalid moves are handled by the engine, not retried for
better strategy. Shape/type errors are transport-contract failures and may retry.

## Phase barriers

All role calls start concurrently with `asyncio.gather`. Publication waits for every
role to finish or exhaust its bounded retry path. Broadcast is visible to negotiation;
those messages are visible to commitment. Neither later arriving models nor retries
receive other same-phase outputs. Responses have no effect until the entire
commitment phase finishes. Then the host calls `resolve_turn` exactly once.

Default: broadcast -> negotiate -> commit -> resolve.
Fast: broadcast -> commit -> resolve.

Protocol-v1 evaluation also supports disabled (commit only), withheld (all phases,
but no public message text/metadata in any player request or later history), and
no_images (full phases, own HUD without provider image attachments). All arms use
the same versioned factual condition notice. Actual role PNGs remain spectator
artifacts even without provider attachments. Request format is now version 3;
reply schemas and engine legality are unchanged. See [evaluation](EVALUATION.md).

Controls resolve before movement, including VENT before REROUTE. Movement precedes
collection/unlock, as in the starter. This is not a real-time physics system.

## Failure and budget behavior

Each request gets at most two attempts by default, one timeout per attempt, bounded
exponential delay and bounded provider Retry-After. Refusal is not retried. A JSON
repair request gives a fixed safe instruction without echoing raw malformed text.
Schema-valid illegal moves go to the engine without retry. Transient network/HTTP
failures retry, then silence/WAIT. Authentication, unsupported model/schema requests,
and recognized exhausted-quota errors are fatal. Other 429 errors retain bounded
retries; the adapter cannot establish that every provider quota error is transient.
No automatic SDK/transport retry is hidden.

OpenAI failed/error envelopes raise sanitized `response_failed`; only documented
`server_error`/`rate_limit_exceeded` response codes retry. Content filtering is a
refusal; unfinished messages remain incomplete, and commentary/reasoning are not
final JSON replies. Anthropic thinking usage is metadata within the inclusive output
total. Invalid additive cache/thought counters leave the affected total unknown,
retaining its budget estimate. See the [dated contract audit](API_SOURCES.md#independent-contract-audit--november-14-2026)
for source references and the distinction between provider contracts and local policy.

Explicit failure classification precedes malformed usage; optional null output
collections do not hide refusals. All providers return empty text on refusal, and
Gemini prompt blocking takes precedence over candidate output. Wrong-type response
containers, corrupt compressed successful responses and excessive JSON nesting are
sanitized retryable shape failures. Oversized successful bodies remain fatal;
bounded error-body reads preserve the known HTTP status policy. Nonfinite or
unsupported retry delays fall back to the driver's existing exponential backoff.

The failure streak counts failed **phases**, not rounds. Three consecutive failed
phases for one role abort by default. Any successful phase resets that role's streak.
Fatal setup/provider errors abort the unfinished round without resolving its actions.
Already completed public messages and attempt metadata remain in the partial logs.
The spectator viewer associates zero-based call and phase turns with one-based
resolved round numbers. For evidence without a resolved record, matching result
and final-state turn counts distinguish missing resolved records from an unfinished
round. Conflicting or unavailable counts, a replay row beyond that checkpoint,
or later evidence after a terminal checkpoint leave resolution unknown. The viewer
labels completed commitments unapplied only for a confirmed unfinished round.
The separately accessible final snapshot is the last resolved checkpoint, including
the initial world when no turn resolved; it does not imply a fabricated round.
Recording/progress failures stop the match and trigger bounded best-effort
finalization. The checkpoint is the last successfully resolved engine turn, including
its original submitted actions, even if its incremental write failed. Completed
phases and all started-call evidence are retained in memory and used to rebuild
JSONL at finalization. Incremental and rebuilt JSONL use UTF-8 with LF line endings
on every supported platform. A failed write never causes another model call or transition.
Persistently unwritable storage or process termination can still leave partial output.

A phase reserves the full team's maximum attempts before starting. Unknown token
usage is recorded as unknown, not zero. A configured dollar guard uses user-supplied
prices plus conservative text/image/output reservations. It is not a billing guarantee
and should not be represented as a hard external spending cap.

Call usage may contain optional `source_usage` counter-origin metadata. HTTP
adapters record only allowlisted counter paths with an omitted/null/count/invalid
state and a valid count or null. This never changes normalized accounting or copies
raw invalid values. Existing `Usage(input, output, cached, reasoning)` constructors
remain valid, with source metadata defaulting to null. Supplied counter maps are detached and
immutable (including nested counters); usage/replies remain hashable and the
existing dataclass-to-JSON recording shape is preserved. Existing schema-v2 records
without the field remain readable. See [API sources](API_SOURCES.md#slice-7-selected-profile--november-15-2026).

## Outcomes and exit codes

`victory` and `defeat` are engine-terminal outcomes. `turn_limit` means a shorter
configured experiment stopped before the engine ended. Other stops include
`call_budget`, `spend_budget`, `provider_error`, `internal_error`, `unreliable_agent`
and `cancelled`. Local output/callback failures add `local_error`; engine completion
and scores still describe the actual world, so output failure after a win can have
`completed=true`. Nonterminal stops have `completed=false` and `scores=null`.

CLI codes:
0 for successful execution/config check or intentionally bounded run;
1 for engine defeat; 2 for configuration/local output/callback errors; 3 for provider/internal/
reliability abort; 4 for budget stop; 130 for keyboard interruption.

## Security scope

Public messages and images are untrusted content. They cannot grant tools or alter
host rules. APIs receive no shell/browser tools, no environment files, no API keys
in prompt bodies, and no full engine state. Credentials travel only in required
provider authentication headers. Logs retain sanitized status codes, not exception
text or raw provider bodies. Gemini's key is not placed in a URL query string.

This is application-layer data isolation, not an OS sandbox for arbitrary Python
agents. Third-party Python code running in the same process is trusted code and
could bypass in-process boundaries. Models invoked through the REST adapters only
receive the serialized request. Prompts cannot guarantee that models never lie,
misinterpret images, or follow misleading game text; the deterministic engine limits
what their outputs can do.

Replay JSON/HTML intentionally contains all player-private information for the human
spectator. Treat it as privileged. It is not suitable as a participant context source.

The legacy `parallax_relay.demo` command has an older replay format. Both CLIs
reject existing output paths and choose unique directories under `runs/` when no
`--out` is supplied. The demo returns exit 2 for output-path/local I/O errors. See
[Running](RUNNING.md) for operational details and [Architecture](ARCHITECTURE.md)
for ownership and extension boundaries.

## Programmatic failure contract

`run_match` raises `MatchExecutionError` after recovery for host execution failures.
It exposes `result`, `operation`, `original_error`, `secondary_errors` (operation/error
pairs), and `original_stop_reason`. Original error objects are for trusted diagnosis
only; printing them can disclose sensitive exception text. The wrapper's message,
repr, and normal formatted traceback suppress that text; persisted data uses only
safe stop/stage identifiers. Provider/budget stops still return normal results.
Cancellation still raises `CancelledError`, with partial `result` and
`secondary_errors` attached; cleanup errors cannot replace it.

`MatchResult.phases` defaults to an empty list for existing constructors. Summary
fields remain compatible; new summaries use schema version 3. `Recorder.finish` returns normally on
success and raises sanitized `RecordingFinalizationError` with ordered `failures`
pairs on failure. The driver makes at most two finalization passes and preserves
the original failure, even if recovery succeeds.
Primary and secondary finalization operations use the same `finish:<artifact>`
labels; a generic custom `finish` failure is labeled `finish:finish`.
The built-in recorder also binds version-3 provenance to actual driver inputs;
custom recorders need no new methods. Its manifest is now the eighth independent
final artifact. Execution end time/original stop reason freeze before finalization,
while writable metadata/viewers refresh the final stop reason on recovery. See
[Run provenance](PROVENANCE.md) for hook failures, compatibility, and unknown fields.
Fresh caller cancellation during client shutdown still propagates, retaining an
earlier host failure diagnostically rather than converting cancellation to exit 2.

## Campaign accounting additions

Calls add reservation quotes, complete-usage versus retained-estimate settlement
basis and settled local USD (null if unpriced). Budget summaries retain the legacy
estimate and separately expose both components, token coverage and reserved/released
calls. Turn records add `action_outcomes` classifications from engine resolution;
these are spectator metadata and never enter participant observations/history.
New outer manifest/result records use schema version 3; existing custom recorder methods remain unchanged.
See [campaigns](CAMPAIGNS.md) for whole-block reservation and two-axis reporting.

## Catalog-aware observations

Player rules describe generic lane geometry and independent motor/bridge controls.
The HUD states the room dimensions, deadline and shared mission, including required
shard recovery for retrieval/return missions. Room IDs, split/family metadata, hidden
coordinates and host certificates never enter participant requests. Only the owning
sensor image exposes heat, shard or cell/circuit facts. See [room contracts](ROOMS.md).
