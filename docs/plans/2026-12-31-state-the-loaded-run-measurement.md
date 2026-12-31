---
status: done
branch: prog/follow-ups/f449-duro-app-embedded-db-timeout-comment-wording
repos: [duro-app]
adrs: []
ticket: decisions:follow-ups/f449-duro-app-embedded-db-timeout-comment-wording
plan-id: p-01MB5SNB80MS5KVZ95FK92ZZJY
---

# State the loaded-run measurement exactly

## Review panel

📍 duro-app · 1 phase · 240 words · next: Phase 1: reword the comment. Panel: backend, lang:typescript (sonnet-5-6).
**Verdicts:** 2 approve; 0 carried; words 202 → 240 (×1.19).
👉 **Decide:** none — approve if the comment should state the one-in-six measurement.
**Changed by review:** keeps the reason for the override; verifies the numbers. codex (codex-cli 0.169.0): approve.

## Picture

none: a comment-only wording fix changes no mechanism

## Goal

The comment above the embedded-db test's 90 s timeout states the 24-busy-loop
measurement as taken. It now says the body took 23-33 s, over the 30 s suite
default, which reads as if every run exceeded it. Only one did.

## Non-goals

No change to the timeout, the test body, `vitest.config.ts` or another test.

## Code review

- duro-app: backend, lang:typescript

## Behaviour

Comment-only. The sentence becomes: "With 24 busy loops on a 12-core host, one
of six runs of this body took 32.8 s, over the 30 s suite default, so a busy host
can time it out; the other five took 23.3-27.8 s." The rest of the comment keeps its meaning. The numbers
are the ones f282 measured, as recorded in the f449 ticket.

## Phases

- [x] Phase 1: reword the comment in `app/shared/db/embedded-db.test.ts`

## Decision log

- 2026-12-31: state the measurement rather than keep the wording, because
  "23-33 s, over the 30 s default" overstates how often the cap was exceeded.
  decided-by: agent (ADR-0080).

## Verification

- Phase 1: `git diff` of the test file shows only comment lines changed;
  `pnpm exec vitest run app/shared/db/embedded-db.test.ts` passes.
  The comment in the diff reads "one of six runs", "32.8 s" and "23.3-27.8 s",
  no longer reads "23-33 s", and still says why the 30 s default was not enough.

Observed 2026-12-31: `git diff` of the test file changed comment lines only,
holding "one of six", "32.8 s" and "23.3-27.8 s", no "23-33 s", and "so a busy
host can time it out". `vitest run` of the file: 4 of 4 tests passed (10.4 s);
`prettier --check` and the commit gate passed.

## Implementation review

- implementation-review: approve-with-changes; one finding (plan not yet closed), fixed here. 66k, 18 s.
- backend: approve; no findings. 45k, 14 s.
- lang:typescript: approve; no findings. 38k, 8 s.

## Outcome

The comment states the 24-loop measurement as taken. No timeout or test change.

## Full reviews (reference)

- backend (sonnet), round 1: approve-with-changes, 2 low (reason for the override dropped; numbers unchecked), 16k, 26 s. Round 2: approve, 16k, 11 s.
- lang:typescript (sonnet), round 1: approve-with-changes, 1 low (same as backend#1), 14k, 22 s. Round 2: approve, 11k, 6 s.
- codex, final: approve, no findings.

<!-- panel: repos=duro-app adds= reviewers=backend,lang:typescript body-sha=4e3b33671aa8 -->
