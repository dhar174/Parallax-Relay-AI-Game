# Raised Span FLUX feedback · November 27, 2026

The November 27 live match stopped at tick 840. SPECTRA and PYRA extracted, and
FLUX remained below the raised bank. The old journal recorded a generic
rejection status, so the original rejection reasons are unavailable.

Both offline cases used the engine, coordinator, and provider adapters with
mock HTTP and the effective `dev-bridge-live-v2` limits. They reproduced the
first four recorded checkpoints through tick 480, with FLUX grounded below the
bank and the other two robots at extraction. A synthetic invalid reply
reproduced the original window-three fallback.

| Offline case | Verified outcome |
| --- | --- |
| Extraction priority | The mocked FLUX request included the new role objective. The fixture skipped the cell and submitted an immediate jump in an 85-tick right run. All three robots extracted in window five at tick 557. |
| Extraction priority and private feedback | FLUX's synthetic nine-point plan was rejected in window five. Its next broadcast and commit both received the host-assigned `action_points` reason with `actual: 9` and `limit: 8`. The fixture then chose the same direct run and the team extracted in window six at tick 677. |

The reason appeared in the private attempt journal and in FLUX's next requests.
The public event journal and the two other robots' requests carried no reason
or counts. Rejected notes stayed out of both the recording and subsequent
requests. The mock attempts settled under the profile cap (30 and 36), every
window released the three programs on a shared tick, and both recordings replayed
with bound identity. The existing live recording also replayed through tick 840.

The fixtures chose their responses offline. They verify feedback delivery,
validation and a legal recovery under the profile limits. Live-model recovery
remains unverified. The checks made zero provider calls.
