---
ticket: duro-app:follow-ups/t48-embedded-db-test-timeout-under-load
phases: [1]
status: done
branch: prog/follow-ups/t48-embedded-db-test-timeout-under-load
repos: [duro-app]
plan-id: p-01M9VKZWKQD4DXS82X4DZ6GPWF
---

# Boot the embedded-db test's store in its setup hook

## Review panel

👉 **Decide:** none — approve if moving the cold boot under the 90 s hook bound, not seeding from the snapshot, is right.
📍 duro-app · 1 phase · next: implement Phase 1. Panel: backend, lang:typescript (sonnet).
**Changed by review:** baseline run under synthetic load; `dir` hoisted with a guarded `afterAll`; body kept under 15 s, hook-failure check added.
**Verdicts:** round 2 approve (typescript), approve-with-changes (backend); 2 low carried; codex: not run; words 472 → 617 (×1.31, the Verification additions fix an unverifiable done-test); remove 0, merge 0.
📄 Full reviews: [2026-12-15-embedded-db-test-boot-in-hook.reviews.md](2026-12-15-embedded-db-test-boot-in-hook.reviews.md)

## Goal

Answer the follow-up "embedded-db.test.ts times out at 30 s under high
machine load": `app/lib/db/embedded-db.test.ts` passes under the load that
made it time out, without losing what it proves (a file-backed PGlite store
runs every migration from empty and keeps its data across a restart).

## Findings (measured 2026-12-15, 12-core Mac)

- The file-backed test does not use the global migrated snapshot
  (`DURO_PGLITE_SNAPSHOT`): `createPglitePool({ dataDir })` opens the
  directory with `new PGlite(dataDir)`, so the first boot pays the WASM
  compile, `initdb` on an empty directory and the replay of all 40
  migrations, inside the test body and its 30 s `testTimeout`.
- Cost, from `process.cpuUsage()` around each phase in a scratch test
  (three runs, load 48 to 74): WASM compile and `initdb` of a fresh
  directory 6.2–6.5 CPU-s; `initdb` plus 40 migrations on a second fresh
  directory 3.8–4.1 CPU-s; reboot of the migrated directory 0.4 CPU-s.
- Wall time stretches with load: at load 90 to 145 the first fresh boot
  took 10–17 s and the migrated boot 8–15 s; the whole test took 20.4 s
  alone at load 38. With the pre-push gate's three other workers on top,
  30 s is reached.
- CI `retry: 2` covers test bodies, not hooks, so the 90 s hook bound is the only protection for the cold boot.
- `vitest.config.ts` already names the bound for this class of work:
  `hookTimeout: 90000`, "PGlite migrate+truncate runs once per test file in a
  beforeAll-style hook; under constrained CI CPU it needs well above the 30s
  default to settle". The test is setup-class work running under the
  test-body bound.

## Picture

none: one test file; the cold boot moves from the test body (30 s bound) into `beforeAll` (90 s bound), which fits in one sentence.

## Phases

- [x] Phase 1: in `app/lib/db/embedded-db.test.ts`, move the first boot (migrations from empty plus the INSERT) into a `beforeAll`, with `dir` a describe-scope `let` assigned first there, and the directory's removal into an `afterAll` guarded on `dir` being set, so it runs even if the boot throws; keep the second boot and the SELECT in the test body under the default 30 s (a CI retry re-runs only the body, and the second boot is read-only); drop the test's own `30_000`; close the ticket with the measured cost: `app/lib/db/embedded-db.test.ts`, `docs/programmes/follow-ups/t48-embedded-db-test-timeout-under-load.md`

## Non-goals

- No snapshot seed of the file-backed directory (`loadDataDir`): it would
  turn the migration replay on a file-backed store into a no-op and change
  what the test proves.
- No change to `vitest.config.ts`, `client.server.ts` or `pglite-pool.ts`.
- `assertUsableDataDir` letting through a non-empty directory that is not a
  PGlite store (seen as a bare `exit(1)` while measuring) is filed as a
  follow-up, not fixed here.

## Code review

- duro-app: none — one test file with no production code; implementation-review alone reads it

## Verification

- Baseline: on the unmodified test, with 24 busy-loop processes (twice the 12 cores) running beside the vitest workers, `pnpm vitest run app/lib/db/embedded-db.test.ts --reporter=verbose` → the file-backed test times out at 30 s (record `uptime`).
- After: the same command under the same load, three runs → 4 passed each time; the hook's and the body's times recorded, and the body under 15 s (above that, move the second boot's setup into the hook).
- The persistence assertion still bites: with the body's expected theme temporarily changed to `"dark"`, the test fails.
- The hook carries the cold boot: a throw injected right after the first boot fails as a `beforeAll` error with its own time in the verbose output, not as a 30 s test timeout.

## Verification results

- Baseline (unmodified test, 24 busy loops, load 165 → 272) → expected timeout → timed out at 33.8 s.
- After (same load, load 120–147), three runs → expected 4 passed, body under 15 s → 4 passed each; body 1.6 s, 2.1 s, 2.1 s; hook about 28 s, 25 s, 31 s.
- Theme expectation changed to `"dark"` → expected fail → `expected 'light' to be 'dark'`.
- Throw injected after the first boot → expected hook error → `Failed Suites 1`, test skipped, exit 1 (vitest prints no duration for a failed `beforeAll`, so the time half of the expectation could not be read).
- `pnpm typecheck` → pass.

## Decision log

- The vendored fleet pack refresh (`.adr/packs/decisions.pack`) rides this branch: worktree-task's Start refreshes it on the task branch when `greentopo add --check` reports it behind (`guidance.generated-block-rides-the-change`).
- `dir!` in the body passes lint (the pre-commit gate's lint check passed on f1facf04).

## Implementation review

- implementation-review (opus): approve-with-changes, 3 findings fixed in this commit (status done, pack refresh reason, hook-time result); 70k tokens, 39 s.

<!-- panel: repos=duro-app reviewers=backend,lang:typescript body-sha=cb131dffbdeb -->
