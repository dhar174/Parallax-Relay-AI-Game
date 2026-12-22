# Independent review request: Phase 2D remediation

Please independently review the uncommitted Phase 2D implementation and the
fixes for findings F1–F8. The implementation is ready for review; it has not
been independently accepted, committed, pushed, or merged.

Work in `D:\projects\Parallax-Relay-AI-Game-phase-2d`, branch
`codex/phase-2d-spectator-inference`, based on
`910799d64f0dbb57b79cba6c71a71c1c360ba48a`. Read the repository instructions,
the approved plan at
`D:\projects\Parallax-Relay-AI-Game\docs\realtime-improvement-plan\phase-2d-spectator-during-inference.md`,
the original review at `Phase 2D independent review.md`, and the remediation
evidence at `docs\verification\2026-12-21-phase-2d-remediation.md`. Inspect
both tracked differences and relevant untracked files; a review of `HEAD` alone
will miss the implementation. Preserve the six carried-over room-picker changes
and the original source worktree.

Review correctness, regressions, privacy boundaries and whether the evidence
actually supports the claims. In particular, independently examine:

1. Replay pause, resume, seek and end-of-recording behavior, including speech
   order, remaining reading time, independent scrolling preference, reduced
   motion and reactions. Check fractional event times and baseline turns.
2. Recording validation and replacement: real current and legacy-compatible
   public journals, public votes, malformed nested actions/worlds/routes/timing,
   private event kinds, hostile text, asynchronous errors, and in-flight live
   polls. Check the documented compatibility bounds and recovery behavior.
3. Accessibility delivery across reconnect, cursor rollback, pagination,
   multiple missed conversations, new runs, first attachment, refresh and
   unavailable storage. Distinguish queued visual speech from actual DOM
   live-region delivery, and distinguish DOM tests from screen-reader listening.
4. First-terminal readiness, stale phase closure and manual-slot behavior; replay
   reset and switching between rooms without stale state or lost preferences.
5. The paired animated/reduced-motion comparison: complete canonical request
   inputs at the actual offline boundary, normalization exclusions, nonempty
   vote context, negative controls, command and state histories, observations,
   contacts, and the populated final world. Check the limits of the separate
   contact-sampling fixture.
6. Thinking-cue geometry and readability across the stated room, viewport,
   camera, text-size, fullscreen and motion cases; inspect the saved screenshots.
   Check that gaze and ambient effects use public context and cannot alter or
   misrepresent authoritative position, facing, or model intent.
7. The real ten-second offline wait and the before/after timing samples. Check
   their scenarios, raw observations, sample sizes and limitations; do not treat
   animation-frame proxies as physical paint or statistical equivalence.

Use offline fixtures and the retained public evidence. Do not run paid or live
model calls, disclose private fixture contents, change source files, commit,
push, open a PR, merge, or begin a later phase. If a check requires an operation
outside that scope, report it rather than performing it. Keep generated review
artifacts in a fresh ignored directory and do not overwrite existing evidence.

Report actionable findings first, ordered by severity, with exact file and line
references, a concrete trigger, the observed or reasoned impact, and the evidence
or reproduction. Separate confirmed defects from coverage gaps and uncertainty.
Include the checks actually run, their results and limitations, and state
explicitly if no findings remain. Assess readiness for independent acceptance;
do not approve a push or merge on the owner's behalf.
