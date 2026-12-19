# Two Route relay-walk comparison

The relay walk extends each raised bank by 28 tiles. After recovering the
shard, the team walks to a service relay 24 tiles beyond the original exit.
All three robots must be grounded within one tile of the relay to service it.
Only PYRA reads its heat, starting within 22 tiles of the relay on the raised
approach once the shard has been recovered. On the hot circuit, PYRA must vent it before
FLUX powers it. On the cool circuit, FLUX can power it directly. The final
exit unlocks only after the relay is powered.

During routine traversal, the allowed movement target is the relay or the
unlocked exit. The scheduler forces discussion when any robot reaches
the unpowered relay. The approach gives PYRA time to ask for regrouping
during an earlier broadcast on the hot circuit. On the cool circuit the
team can unanimously continue during the same stretch of stable travel,
which skips the next broadcast. A warning first seen during a skipped
window reaches PYRA's commitment. Discussion resumes at the next window,
and routine commitments cannot operate the relay or pass its waypoint.

## Play offline

Run this from the repository root, open the printed loopback URL, and select
**Start match**. The room uses offline controllers, adaptive windows, and
full discussion. Use **Play again** when the result appears.

```bash
python -m parallax_relay.realtime --offline two-route --relay-walk --spectate
```

## Offline rehearsal and preflight

From the repository root, run a single rehearsal with the exact bounded
profile, real adapter request serialization, and a mock HTTP transport.
Remove the spectator flag to play through and exit automatically.

```bash
python -m parallax_relay.realtime --rehearse-relay --profile dev-relay-walk-hydrogen-v1 --viable-route right --discussion unanimous --spectate
```

Generate a matched plan into stdout. The first command prepares the
unanimous comparison. The second includes public-state continuation.

```bash
python scripts/compare_relay_walk.py prepare --root runs/relay-unanimous
python scripts/compare_relay_walk.py prepare --root runs/relay-full --full
```

Each plan contains separate rehearsal and live argument lists, the
credential-free opening reservation, and request and estimate limits.
Use different fresh recording roots for rehearsals and live runs. Both
arm sets use adaptive six-tick settlement, whole-phase reservations, full
history, and the same illustrated inputs, role assignments and reasoning
settings. The first pair runs full discussion and unanimous continuation on
each circuit, with arm order reversed on the left. The full matrix adds
public-state continuation on both sides and reverses the entire left block.
Treat these blocks as exploratory. A larger repeat comparison should be
sized after observing window counts, completion, and timing variance.

## Live authorization and evidence

Live dispatch requires separate approval for the selected arms, circuits,
fresh output roots, and limits. Revalidate current rates and model access
before authorization. The profile uses SPECTRA and PYRA on GPT-6 Luna and
FLUX on Gemini 4 Hydrogen Low. The local limits per run are 14 windows,
84 attempts with zero retries, 20 seconds per phase, 300 seconds overall,
five seconds of cleanup, and a $2 usage estimate. That estimate is a
local reservation limit. Provider billing can differ. The first pair
allows four matches, 336 attempts and $8 in aggregate local estimates.
The full matrix allows six matches, 504 attempts and $12 in aggregate
local estimates.

For authorized matches, use the live argument lists from the generated plan
serially. Launch each match from the same clean source revision and review
each supervisor receipt before starting the next. Retain a failed
extraction as an outcome. Stop on an unresolved provider, budget-accounting
or recording failure. Use the following reports on the matching recording
root. Use the same root for all runs in a block.

```bash
python scripts/compare_relay_walk.py report --root runs/relay-unanimous
python scripts/compare_relay_walk.py report --root runs/relay-full --full
```

The report checks the recording identity, tested source, route, roster,
settings, synchronized phase coverage, and completion. A live timing
comparison requires a matching supervisor receipt with a successful exit.
The report shows verified extraction separately. Keep the public
regroup votes and relay service events together in the evidence review.
A run can safely reach the relay because of the mandatory barrier even if
PYRA never requests a regroup. Score proactive regrouping separately
from safe service at that barrier. Review team completion, setbacks,
skipped rounds, request count, total and mean coordination pause, and
supervised wall time alongside the estimated cost. Publish aggregates.
Keep role PNGs, journals and provider outputs local.

[Offline rehearsal evidence](verification/2026-12-15-relay-walk-rehearsal.md)
