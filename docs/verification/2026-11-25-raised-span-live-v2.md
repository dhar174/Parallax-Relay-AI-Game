# Raised Span v2 offline verification · November 25, 2026

The local `dev-bridge-live-v2` check loaded the named profile and reserved
$0.0217970 for the opening broadcast, leaving $0.9782030 of the local estimated
spend limit. Both v1 and v2 preflights reported zero provider calls. A separate
budget check settled 42 synthetic attempts and refused the next phase before
dispatch.

The rehearsal used the v2 profile's effective settings and rates, mock HTTP,
and paced physics. The first four windows reproduced the released plans and
checkpoints of the November 20 match, including the rejection of FLUX's fourth
plan. Offline controllers chose the recovery actions from their role inputs.
The mock transport reused the recorded wall-time and token samples by role and
phase, carrying forward the window-four samples for windows five through seven.
[Earlier live run](2026-11-20-realtime-demo.md#authorized-live-model-run--november-20-2026)

All three robots reached extraction at tick 744 in window seven, after 79.343
seconds. FLUX jumped at tick 481 and landed on the raised bank at tick 511.
Each window released all three programs on one tick (1, 121, 241, 361, 481,
601, 721). The 42 mock attempts comprised 41 accepted replies and one rejection,
with no timeouts or outstanding reservations. The recorded samples produced
a $0.0397377 local estimate at the profile rates. Deterministic replay verified
all 744 ticks and the final checkpoint with bound run identity.

The rehearsal made zero provider calls. Live model recovery and current provider
access remain to be verified in a separately authorized run. The full journal
and role feeds are in the local ignored run directory.
