+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# Reveal-token test may leak its visibility spy when waitFor times out

## Question

Found by the implementation review of PR #227 (t36, 2026-12-06). In
`app/routes/cert.$revealToken.test.tsx`, "offers the same advance as I'm back
once the tab returns from Settings" now repeats its hidden/visible
`visibilitychange` pair inside `waitFor`, and its `visibility.mockRestore()`
runs after that wait. If `waitFor` times out, the restore is skipped, so the
spy could outlive the test. Does vitest restore mocks between tests in this
repository, or does a timed-out test leave the spy in place for the next one?

## Look at

- `app/routes/cert.$revealToken.test.tsx`, the "offers the same advance" test
  and its `visibility` spy.
- The vitest config (`vitest.config.*` or the vite config's `test` block) for
  `restoreMocks`, `mockReset` or `clearMocks`.
- Whether other tests in the file restore their spies in `afterEach` rather
  than inline.

## Answer looks like

Yes or no, with the config line or test evidence behind it. If the spy can
leak, the fix moves the restore into `afterEach` (or a `try`/`finally`) so a
timeout cannot skip it, and the test keeps passing alone and under load.

## Done when

The restore runs on every path of the test, shown by a deliberately failing
`waitFor` that leaves no spy behind for the next test in the file.

## Resolution

gist: Yes, the spy leaked on a waitFor timeout; the restore now runs in `finally`.

vitest.config.ts sets no `restoreMocks`/`mockReset`/`clearMocks`, and
`app/test/setup.ts`'s `afterEach` only resets MSW and cleans up, so a
timed-out test left `visibilityState` mocked for the next one. The
restore moved into a `try`/`finally`.

Shown with a temporary probe, removed before the commit: the test's
`expect` was made unsatisfiable (`name: "NOPE"`) and a throwaway test
`TEMPLEAK` was appended after it, asserting
`vi.isMockFunction(Object.getOwnPropertyDescriptor(document, "visibilityState")?.get)`
is false. The wait timed out (13 s, test failed) and TEMPLEAK passed: no
spy was left behind.

The hydration test's `console.error` spy had the same shape (restored after
its expects, with many tests after it), and now restores in a `finally` too.
Inverting its `not.toHaveBeenCalled()` with a throwaway
`vi.isMockFunction(console.error)` test after it: on the old file the
throwaway test failed (the spy leaked), on the new file it passed.
