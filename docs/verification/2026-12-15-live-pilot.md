# Phase 2C.9 · Two Route live latency pilot

December 15, 2026 · Tested revision `2811dd791a56950df97d22d9d50b1104af863d22`

All six matches reached extraction. The fixed 120-tick baseline had the
shortest observed end-to-end time on both circuits. Compact history
reduced request text on both circuits. It shortened mean decision pauses
on the right circuit and lengthened them on the left. The pilot leaves
the 25% latency target unverified.

## Setup and evidence

Each circuit ran once with each [comparison arm](../REALTIME_DEMO.md#prepare-the-two-route-latency-comparison).
The right block ran fixed-full, adaptive-full, then adaptive-compact.
The left block used the reverse order. SPECTRA and PYRA used separate
GPT-6 Luna contexts. FLUX used Gemini 4 Hydrogen Low. Each run used the
same illustrated feed version, one broadcast and one commitment per
window, frozen physics during decisions, and synchronized action starts.

Both provider model-access checks returned HTTP 200. The six matches
made 102 of 180 permitted attempts. All attempts settled with reported
usage and zero timeouts. All 102 response latencies were at most 15
seconds, with a maximum of 14.547 seconds. The total local usage-based
estimate was $0.4261967 under the $6 aggregate local limit. Provider
billing is separate from this estimate.

All six distinct run identities matched their supervision and replay
receipts. Physics replay verified each terminal checkpoint. The audit
matched the hashes and role sensor formats of 51 saved PNGs and verified
each shared action start against its sample tick. The underlying role
observations, dialogue and private journals are retained locally.

## Timing and usage

Mean pause is elapsed decision coordination per window. Broadcast and
commit columns are totals across the match and count each concurrent
phase once. Wall time runs from supervised launch through worker exit.

| Circuit | Arm | Windows | Attempts | Physics ticks | Idle ticks skipped | Broadcast s | Commit s | Total pause s | Mean pause s | Wall s |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Right | fixed-full | 2 | 12 | 197 | 0 | 11.42 | 23.53 | 34.98 | 17.49 | 41.28 |
| Right | adaptive-full | 3 | 18 | 209 | 115 | 15.59 | 27.38 | 43.03 | 14.34 | 49.83 |
| Right | adaptive-compact | 3 | 18 | 212 | 49 | 13.81 | 24.30 | 38.16 | 12.72 | 44.86 |
| Left | fixed-full | 3 | 18 | 248 | 0 | 11.03 | 24.55 | 35.64 | 11.88 | 42.86 |
| Left | adaptive-full | 3 | 18 | 161 | 80 | 12.45 | 26.58 | 39.08 | 13.03 | 44.77 |
| Left | adaptive-compact | 3 | 18 | 200 | 57 | 13.17 | 30.38 | 43.62 | 14.54 | 49.91 |

| Circuit | Arm | Prompt text bytes | Reported input tokens | Reported output tokens | Estimated USD |
|---|---|---:|---:|---:|---:|
| Right | fixed-full | 41,816 | 30,437 | 9,849 | 0.0561968 |
| Right | adaptive-full | 85,270 | 52,350 | 12,821 | 0.0841277 |
| Right | adaptive-compact | 65,697 | 46,527 | 11,168 | 0.0663725 |
| Left | fixed-full | 81,414 | 50,964 | 11,917 | 0.0801967 |
| Left | adaptive-full | 85,978 | 52,361 | 11,061 | 0.0713950 |
| Left | adaptive-compact | 65,351 | 46,246 | 12,380 | 0.0679080 |

Prompt bytes cover the application text and exclude image bytes, system
rules, schemas and transport encoding. Provider input tokens are reported
separately and include the text and image input processed.

## Cooperation and interpretation

Every match recorded a successful vent, reroute, shard collection and
extraction. The right adaptive-full match rejected one PYRA commitment
over the eight-point action budget. The team recovered within the match.
Each compact-history match recorded one blocked action and one fall with
respawn before extraction. Plans, milestone ticks and the number of
decision windows varied across live matches.

- **Adaptive scheduling against fixed.** On the right, mean pause fell
  18.0% but the team used one extra decision window and took 8.55 seconds
  longer overall. On the left, physics fell from 248 to 161 ticks and
  wall time increased by 1.91 seconds as decision pauses lengthened.
- **Compact history with adaptive scheduling.** Prompt text shrank 23.0%
  on the right and 24.0% on the left. Both pairs used the same number of
  attempts. Mean pause fell 11.3% and wall time fell 4.97 seconds on the
  right. Mean pause rose 11.6% and wall time rose 5.14 seconds on the left.
- **Combined comparison against fixed.** The right compact arm had
  27.3% shorter mean pauses and a 3.58-second longer match. The left
  compact arm had 22.4% longer mean pauses and a 7.05-second longer match.

There is one observation per arm and circuit. Route-specific decisions,
falls, action-plan rejection, and model variability can affect the
results. The observed extraction rate and request-size savings justify
measuring these arms again if the experiment continues. These six runs
do not establish a repeatable latency gain, equivalent cooperation under
all conditions, or a basis for changing live defaults.
