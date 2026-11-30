# Paced recovery by following silent FLUX · November 30, 2026

Eight serial paced trials ran on Windows with Python 3.12 from clean revision
`3383444`. The right route was viable in every trial. The pairs compared
`--follow-flux` with the default behavior at 10- and 20-second phase cutoffs.
FLUX either walked to the right motor in window 1 or stayed at its starting
spot between the motors. It returned an empty broadcast promptly and still
committed actions in both cases. The trials used local controllers and made
zero provider calls.

All runs used `guess-left` for the opening. From window 2, the opt-in controller
read the `F` marker in its own sampled schematic when the bridge was unpowered
and FLUX had published no callout in that window. A marker between motors led
to a wait. FLUX's closed-circuit reading stayed in its private image.

| Phase cutoff | FLUX position at window 2 | Default behavior | `--follow-flux` |
| --- | --- | --- | --- |
| 10 s | Right motor | Window limit, tick 600 · 14.25 s | Extracted in window 5, tick 526 · 13.31 s |
| 10 s | Between motors | Window limit, tick 600 · 14.28 s | Window limit, tick 600 · 14.27 s |
| 20 s | Right motor | Window limit, tick 600 · 14.34 s | Extracted in window 5, tick 526 · 13.42 s |
| 20 s | Between motors | Window limit, tick 600 · 14.33 s | Window limit, tick 600 · 14.47 s |

The times are elapsed wall seconds, including journal writes. Each cell is one
trial. The silent FLUX replies arrived within both configured cutoffs.

At the right motor, the teammates followed FLUX in window 2. PYRA vented and
FLUX powered the right route on the shared start of window 3 at tick 241. When
FLUX stayed between motors, SPECTRA and PYRA held their window-1 positions from
window 2 onward and saved the coolant. In each default control, PYRA vented the
left motor. All eight recordings replayed with bound identities, covering 40
shared action starts and 120 sampled image hashes.

## Reproduce a paced run

```bash
python -m parallax_relay.realtime --offline two-route --spectate --viable-route right --suppress-callout --follow-flux --phase-timeout 10
```

Select **Start match**. Add `--stop-flux-at-fork` for the case where FLUX stays
between motors. Omit `--follow-flux` for the paired control and use
`--phase-timeout 20` for the second cutoff. The launcher prints the local
recording path for `--verify-record`.
