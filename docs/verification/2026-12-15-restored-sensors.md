# Thermal Bloom and Circuit Relief · December 15, 2026

## Restored observations

Phase 2C.7 restores the approved
[PYRA Thermal Bloom](2026-11-25-pyra-thermal-bloom/README.md) and
[FLUX Circuit Relief](2026-11-25-flux-circuit-relief/README.md) artwork in
new game observations. The old single-scene renderer had continued to draw
a colored overlay on an optical background for these roles. The provider
and spectator both used that image faithfully. SPECTRA retains the
illustrated optical scene.

The player feed version is now `illustrated-platform-v2`. For Raised Span,
both dedicated renderers use sampled robot positions including public
sub-tile movement and heights. For Two Route and the nine catalog rooms,
the same drawing routines use projected platforms, exit lamps and contacts.
Numbered motor columns distinguish multiple meters. Four filled heat
segments and a numeric over-limit warning distinguish readings above four.
The circuit display distinguishes a closed unpowered route from a powered
one. Energized traces follow their actual span in either direction.

The real-time player-input selector and turn-based replay panels continue to
display the saved PNGs. The omniscient spectator overview stays separate.
Old recordings retain their original images. No new live model run was made.

## Visual and transmission checks

- A new observation-boundary comparison failed on all eight November 25
  references before the repair and passed on all eight after it. Each
  850 × 295 thermal frame differed from the reference in 316 pixels in
  the added exit lamp. Each circuit frame differed in 536 pixels including
  the lamp and the bundled contact font.
- In the adaptive Two Route right run at window 4, tick 83, all three
  displayed images matched the corresponding saved PNG pixels. Before
  restoration the pairs shared 97.68–97.91% of their RGB pixels. After
  restoration the largest pairwise overlap was 0.123%. These counts
  describe a single sample. The approved scenes and individual clues
  determine correctness.
- Offline HTTP mock tests checked the serialized HUD and original PNG
  through broadcast and commitment for both Two Route directions and
  both Raised Span Hydrogen reasoning settings. The catalog browser
  fixture captured each serialized model image with MockTransport,
  checked the saved recording and compared SHA-256 hashes of all 27
  browser image responses. These were static samples, including the
  held-out room layouts. No held-out gameplay evaluation was performed
  by the image fixture.
- The 27 real-time browser tests and 37 replay and workbench tests
  passed without skips. Inspected all nine catalog replay layouts and
  the three adaptive player panels. The separately generated local
  review gallery loaded all 31 images at 390 and 1250 pixels wide.
- The normal and fast offline mock checks won in seven turns with
  63 and 42 calls, five energy and all scores at 100. Compilation,
  dependency consistency, JS syntax and Git whitespace checks passed.

## Scheduling recheck

The [Phase 2C comparison](2026-12-14-phase2c.md) was repeated on all
six combinations and eight scenarios. All 48 matched runs reached
extraction with 300 decision windows, 900 recorded role inputs and
1,746 offline agent calls. Compared with the prior local matrix,
all 300 SPECTRA inputs were byte-identical and all 600 thermal and
circuit images changed. Sample ticks, shared starts, plans, skipped
broadcasts and completion ticks matched the prior run. Extended
walks saved nine calls when the policy allowed three skipped broadcasts.
Historical timing projections do not measure the new images' effect on
real model latency or gameplay.

## Reproduction

Run from the checkout root with the locked Python environment and the
browser dependencies installed. Set `PYTHON` to the environment interpreter
for the browser commands. Follow the [discussion trial guide](../REALTIME_DEMO.md#compare-offline-discussions)
to rerun the timing projection against the same source recordings.

```bash
python -m unittest discover -s tests -p test_approved_inputs.py -v
python -m unittest discover -s tests -p test_realtime_hydrogen.py -k test_both_levels_reach_the_checkpoint_over_mock_transport -v
python -m unittest discover -s tests -p test_realtime_two_route_live.py -k test_only_flux_png_changes_before_public_disclosure -v
node --test --test-concurrency=1 tools/browser/realtime.test.mjs
node --test --test-concurrency=1 tools/browser/replay.test.mjs
```

Local evidence is under `runs/phase2c7/`, including
`matrix/comparison.json`, `sensor-review.html` and the verification logs.
The browser screenshots are in `tools/browser/test-results/realtime/`.
Keep these local because they include role-private game information.

## Full Python regression suite

On December 15, 2026, `python -m unittest discover -s tests -v` ran 598
tests in 554.166 seconds and exited with code 0. The result was
`OK (skipped=6)` with no failures or errors. All six skips involved
filesystem link creation unavailable on this Windows host, including
four CLI and demo subtests. The 1,359-line log and its final eight lines
matched the exit receipt in `runs/phase2c7/suite-final-exit.json`.
