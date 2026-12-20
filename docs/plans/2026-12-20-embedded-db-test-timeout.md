---
status: done
plan-id: p-01MA8P525RYFTMSJMXYJ476AVF
branch: prog/follow-ups/f282-duro-app-embedded-db-test-timeout
repos: [duro-app]
adrs: []
ticket: decisions:follow-ups/f282-duro-app-embedded-db-test-timeout
---

# Embedded-db test timeout sized to the loaded case

## Review panel

none — approve if 90 s, the suite's `hookTimeout`, is the right cap for two migrated PGlite boots.
📍 duro-app · 1 phase · 1 PR · next: edit the test timeout. Panel: backend, typescript (sonnet-5-5).
**Changed by review:** loaded measurement and pass criterion added; comment to note the `hookTimeout` link.
**Verdicts:** 2 approve-with-changes, then 2 approve-with-changes (round 2); 5 carried (heavier load to reproduce on `main`, name the timeout form, 5 runs, past-tense wording); words 230 → 330 (×1.4, review-demanded evidence); remove 0, merge 0.

## Goal

`app/lib/db/embedded-db.test.ts` passes on a heavily loaded local machine. It timed out twice locally at its 30 s cap and passed in CI every time.

## Findings

The test waits on nothing fixed: it boots a file-backed PGlite twice, and each boot runs all 41 migrations through `makeEmbeddedDbLayer`. Both awaits are real work, with no ready signal to wait on instead. On an idle host the whole file takes about 29 s (measured 2026-12-20, including the snapshot build; the test body alone is re-measured with `--reporter=verbose` before the edit, since setup may sit outside the test timer), so 30 s leaves no margin. The suite's `hookTimeout` is 90 s for the same PGlite migration work.

## Change

Give that one test an explicit 90 s timeout, the suite's `hookTimeout`, with a comment saying why and noting that the value mirrors `hookTimeout` in `vitest.config.ts`. 90 s is about 3x the idle file time; the measured loaded duration is recorded beside it. Nothing else changes: the global `testTimeout` stays 30 s so other tests still fail fast.

## Verification

- `npx vitest run app/lib/db/embedded-db.test.ts` → 4 tests pass.
- Manual, no automated test covers the loaded case: one busy loop per core (`nproc` loops), then the test body's duration from `--reporter=verbose` over several runs. Pass if the longest is under 60 s (1.5x margin to the cap). The same load on `main` is run first to see whether it reproduces the 30 s failure.

## Code review

- duro-app: backend, lang:typescript

## Phases

- [x] Phase 1 — raise the timeout of one test in `app/lib/db/embedded-db.test.ts`

## Picture

```
test = boot PGlite x2 (41 migrations each) ~29 s idle --> cap 30 s --> 90 s
```

The test does real boot work, so the cap is raised to the suite's `hookTimeout`, not replaced by a wait.

## Observed

Baseline on `main`, 12 busy loops on 12 cores, test body from `--reporter=verbose`: 25.0 s and 22.0 s, both pass under the 30 s cap (margin 5 s, which the next host spike eats). The test body, not a hook, is the timed part.

After the edit, 24 busy loops (2x cores): the test body took 32.8 s and passed under the 90 s cap. That is above the old 30 s cap, so `main` would have failed under this load (reproduced the local timeout). Idle, the file took 56 s wall with the snapshot build; the test body alone is 22-25 s.

## Non-goals

No change to `vitest.config.ts` or to the migration code.

<!-- panel: repos=duro-app adds= reviewers=backend,lang:typescript body-sha=68a1b9e72bf0 -->
