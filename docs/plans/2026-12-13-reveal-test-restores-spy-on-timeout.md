---
ticket: duro-app:follow-ups/t46-reveal-test-mock-restore-on-timeout
phases: [1]
status: done
plan-id: p-01M9S3TREGNZW8CV2NP2ZZ7G27
---

# Restore the reveal test's visibility spy on every path

## Review panel

👉 **Decide:** none — approve if a `finally` per spy is enough without a suite-wide `restoreMocks`.
📍 duro-app · 1 phase · next: implementation review and push. Panel: backend, lang:typescript (sonnet).
**Changed by review:** the hydration test's `console.error` spy restores in a `finally` too; Verification names its command; the two phases merged.
**Verdicts:** round 2 approve (typescript), approve-with-changes (backend); 3 low carried; codex: not run; remove 0, merge 1.
📄 Full reviews: [2026-12-13-reveal-test-restores-spy-on-timeout.reviews.md](2026-12-13-reveal-test-restores-spy-on-timeout.reviews.md)

## Picture

none: a one-file test change; the before and after fit in one sentence each under Phases.

## Phases

- [x] Phase 1: restore the spy in a finally, so a wait timeout cannot skip it; give the hydration test's `console.error` spy (restored inline after its expects, with many tests after it) the same `finally`; close the ticket: `app/routes/cert.$revealToken.test.tsx` (in `app/routes/`; the `$` in its name hides it from the panel seating), `docs/programmes/follow-ups/t46-reveal-test-mock-restore-on-timeout.md`

## Non-goals

- No `restoreMocks: true` in vitest.config.ts: it would change every test file's spies, which this ticket does not audit.

## Code review

- duro-app: none — one test file with no component or production code; the change is test-only, so the component and production-code profiles have nothing to read; implementation-review alone reads it

## Verification

- `pnpm vitest run app/routes/cert.$revealToken.test.tsx` → expect 48 passed. With the `expect` temporarily made unsatisfiable,
  the test fails on timeout and `document.visibilityState` is the real
  value in the next test.
- With the hydration test's `not.toHaveBeenCalled()` made to fail, `console.error` is the real function in the next test.

Observed (a manual one-time check; no committed test guards the `finally`): with `expect` unsatisfiable the test failed on its 13 s timeout,
and a throwaway test appended after it (removed) found `visibilityState`'s
getter was not a mock. The unchanged file passes (48 tests).

Observed (manual, 2026-12-14): with the hydration test's expect inverted and a
throwaway `vi.isMockFunction(console.error)` test placed after it, the old file
failed both (the spy leaked) and the new file failed only the inverted test.
The unchanged file passes (48 tests).

## Implementation review

- implementation-review (opus, 39k, 93 s): approve-with-changes. Finding 1 (the Verification command needs the path quoted under zsh): deliberate: the runs were quoted, `pnpm exec vitest run 'app/routes/cert.$revealToken.test.tsx'` → 48 passed; the body stays as the panel reviewed it.
- Its hand check, done 2026-12-14: on the old file the visibility probe fails too (the spy leaked to a later test), so the probe can fail; the new file passes it.

<!-- panel: repos=duro-app adds=lang:typescript reviewers=backend,lang:typescript body-sha=6dd2b0c58840 -->
