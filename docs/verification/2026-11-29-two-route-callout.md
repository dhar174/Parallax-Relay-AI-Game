# Two-route offline playtest · November 29, 2026

The prototype uses a starting island with two motors and two raised banks.
Only FLUX's sampled circuit image shows which bridge can be powered. The local
controllers follow a published callout. If the first broadcast closes without
one, SPECTRA and PYRA approach the left motor while FLUX follows its own image.
PYRA vents the selected motor, FLUX powers the bridge, and SPECTRA collects its
shard after jumping up to the bank. Extraction requires all three robots at
that exit.

The 12 matches paired both viable routes with first-broadcast FLUX delays of
5, 15, and 25 seconds at 10- and 20-second phase cutoffs. Only the first
FLUX broadcast was delayed. The experiment used local reactive controllers,
one broadcast round, sealed commitment, and frozen physics during both phases.
Each decision window allowed 120 action ticks. Phase deadlines used a wall
clock and action ticks ran unpaced. The worktree was based on `f9969b0`.

| First FLUX delay | 10-second cutoff with right viable | 20-second cutoff with right viable |
| --- | --- | --- |
| 5 s | Callout in window 1. Team goes right. Extracts in window 4, tick 406. | Callout in window 1. Team goes right. Extracts in window 4, tick 406. |
| 15 s | First callout times out. SPECTRA and PYRA go left. Extracts in window 5, tick 526. | Callout in window 1. Team goes right. Extracts in window 4, tick 406. |
| 25 s | First callout times out. SPECTRA and PYRA go left. Extracts in window 5, tick 526. | First callout times out. SPECTRA and PYRA go left. Extracts in window 5, tick 526. |

When left was viable, all six runs approached the correct motor and extracted
in window 4 at tick 406. With the right route viable and the first callout
missing, a fresh callout in window 2 redirected SPECTRA and PYRA. All 12 matches
extracted. The first route was correct in all six matches with an admitted
first callout and three of six with silence. The 20-second cutoff admitted
four of six first callouts. The 10-second cutoff admitted two of six.

At a 15-second injected delay, the 20-second cutoff waited about five extra
seconds in the first broadcast and saved one 120-tick action window when
the right route was viable. A 25-second delay missed both cutoffs, so waiting
longer did not improve the route choice. This comparison exercises the
prototype's explicit fallback policy with injected delays. Model behavior,
provider latency, and the preferred spectator rhythm remain open.

All 12 recordings replayed with bound run identities. The journals confirmed
51 shared action starts with zero simulation ticks between sampling and release,
and 153 sampled PNGs matched their stored hashes. Swapping the viable route
changed only FLUX's opening PNG. SPECTRA and PYRA received identical opening
inputs in each mirrored pair. The browser playtest showed the published
callout, the powered deck and team extraction, and decoded FLUX's circuit feed
at a mobile viewport. The trials made zero provider calls.

[Launch and repeat the playtest](../REALTIME_DEMO.md#try-the-two-route-development-room).
