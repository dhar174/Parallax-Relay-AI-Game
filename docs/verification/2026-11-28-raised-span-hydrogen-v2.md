# Raised Span Hydrogen profiles · November 28, 2026

`dev-bridge-hydrogen-v2` selects `gemini-4-hydrogen` with low thinking.
`dev-bridge-hydrogen-medium-v2` selects medium thinking for a separate run.
Both use independent `gpt-6-luna` contexts for SPECTRA and PYRA and keep every
limit from `dev-bridge-live-v2`. The profile choice fixes the thinking level
for the entire match.

Both offline preflights reported zero provider calls, an opening phase
reservation of $0.0608909, and $0.9391091 in estimated headroom. The estimate
uses $1.50 per million input tokens and $7.50 per million output tokens,
including thinking. [Google's Standard rate card](https://aistudio.google.com/docs/pricing#gemini-4-hydrogen)

The two offline integration cases used the normal session and provider
factories with dummy credentials and mock HTTP. FLUX's requests carried
`thinkingConfig.thinkingLevel` set to `LOW` or `MEDIUM`, an image, the
structured reply schema, and the existing output limit. The Luna requests
used their existing payloads. The scripted walkthrough reached extraction at
tick 281 in window three for both profiles. Each run settled 18 mock
attempts, accounted for its synthetic thinking tokens, and replayed with
bound identity. The private configuration recorded the selected level.

These tests exercised local payloads, validation, accounting and replay
through the named profiles. Live access, response behavior, and latency
remain to be verified. The checks made zero provider calls.
