---
ticket: duro-app:follow-ups/t46-reveal-test-mock-restore-on-timeout
phases: [1]
status: open
---

# Restore the reveal test's visibility spy on every path

`app/routes/cert.$revealToken.test.tsx` restores its `visibilityState` spy
after a `waitFor`; a timeout skips the restore. vitest.config.ts sets no
`restoreMocks`/`mockReset`, and app/test/setup.ts's `afterEach` only resets
MSW and cleans up, so the spy leaks into later tests. Wrap the wait in
`try`/`finally`.

## Code review

- duro-app: react (one test file, no production code)

## Verification

- The file passes alone. With the `expect` temporarily made unsatisfiable,
  the test fails on timeout and `document.visibilityState` is the real
  value in the next test.
