# Raised Span spectator verification — November 28, 2026

The Chromium speech regression reproduced all three messages appearing at once
before the change. It now verifies SPECTRA, PYRA, and FLUX appear one at a time
in journal order, a short message gets reading time, and a later window waits
behind messages already in the queue. The browser suite also checks pausing,
reduced motion, fullscreen, narrow layouts and the full transcript. The reactive
fixture loads both illustrated feeds and both corresponding original inputs from
the spectator server. The turn-based fixture offers original inputs.

All 58 Chromium checks and all 77 workbench checks passed on Windows with
Python 3.12 and Node 24. Python unittest discovery reported 523 tests, with
six skips and zero failures. The two scripted mocks reached victory in seven
turns with five energy and scores of 100. Normal mode used 63 calls and fast
mode used 42. All nine room certificates passed.

The completed Hydrogen Low recording verified through tick 421. Offline replay
reconstructed the four observation samples at ticks 0, 120, 240 and 360 and
matched all 12 recorded model PNGs byte for byte. The two spectator renderers
produced eight readable 850 × 295 PNGs from those samples. These local exports
are separate from the recording's original `feeds/` files. The live dashboard
generates the illustrations on demand, and the recovery used the saved physics
schedule without a new provider invocation.
