---
status: done
branch: prog/follow-ups/t52-migration-runner-lock
repos: [duro-app]
ticket: duro-app:follow-ups/t52-migration-runner-lock
plan-id: p-01MAF3QVPPQDEZ0E39VA2TDAME
---

# One migration runner at a time

## Review panel

👉 **Decide:** none: approve if a session advisory lock on its own connection is enough.
📍 duro-app · 1 phase · next: Phase 1. Panel: backend, lang:typescript, platform (sonnet), codex.
**Changed by review:** own lock connection, no explicit unlock; pre-lock failures retried; test held by an outside lock.
**Verdicts:** all approve-with-changes; 5 carried; remove 0, merge 0.
📄 Full reviews: [reviews](2026-12-22-migration-runner-lock.reviews.md)

## Context

`runMigrations` (`app/lib/db/client.server.ts`) creates `_migrations`, reads the applied ids, then applies each missing migration and inserts its row. It takes no lock. In the homelab release (`database.mode: postgres`) the worker runs it at startup and the web pod runs it on first database use, both against `postgres-apps-rw` (direct, no pooler). A release with a new migration can therefore run it twice at once: `CREATE TRIGGER` or `ADD COLUMN` fails in the loser, or the loser fails on the `_migrations` primary key after a data migration already ran a second time.

## Picture

```
web  ─┐                       ┌─ read applied ─ apply missing ─ unlock
      ├─ pg_advisory_lock ────┤
worker┘   (one holder)        └─ waits ─ lock ─ read applied (all) ─ unlock
```

The picture shows one process holding the lock while the other waits, then finds every migration applied.

## Approach

Hold a Postgres **session** advisory lock for the whole run, on a connection of its own. Only `DbLive` (real Postgres) locks: embedded and dev PGlite are one process with one session.

- Build a second `PgClient.layer` with `maxConnections: 1` for the lock, reserve its connection (`sql.reserve`) and poll `pg_try_advisory_lock(<fixed key>)` on it every second, for at most 5 minutes (`reliability.every-wait-is-bounded`). Connect and query are bounded by `Effect.timeout`, so a stalled one cannot outlive the deadline.
- Nothing unlocks by hand: closing that client's scope ends the session, which drops the lock, on success, failure, interruption and a late successful try alike. So there is no unlock that can fail and no locked connection returned to the migrating pool.
- Every failure raised before the lock is held (connect, query, deadline) is one tagged error. The migrator layer retries that tag, never a migration failure, on its own `Schedule.spaced` with no overall cap (not `dbConnectRetry`, whose 5 minutes one attempt can use up): a failed layer build would otherwise be memoized as the web pod's permanent answer. `console.log` reports the start of a wait, every 30 s of it, and the acquisition.
- A waiting worker has no health server, so liveness restarts it after about 70 s; it holds nothing.
- Run the existing body unchanged while the lock is held: it uses the main pool, so each migration commits as before and the next holder reads the committed rows.
- A crashed holder process loses its connection and Postgres drops the lock. After a node loss the server may hold it until TCP keepalive gives up (`pg_terminate_backend` frees it sooner).

Rejected: a lock tied to an open transaction (`pg_advisory_xact_lock`). PGlite (embedded mode, dev, tests) is one session, so every "other connection" would join that transaction: the closing `ROLLBACK` would discard applied migrations. Rejected: `@effect/sql` `PgMigrator`, which uses another table and would need the applied history moved.

Known limit: a session lock needs a direct or session-pooled connection. A transaction-mode pooler in front of `DATABASE_URL` would not keep it; the homelab release connects directly. The comment at the lock says so, and that the lock connection dropping under a live holder loses the lock undetected.

## Phases

### Phase 1: lock the runner and prove it

- `app/lib/db/client.server.ts`: the lock around `runMigrations` in an exported `makeLockedMigratorLive(deadline)` that carries the retry; `DbLive` uses it at the 5-minute default.
- `app/lib/db/migration-lock.integration.test.ts`, on an empty database of a real Postgres:
  - hold the lock from a separate connection and start two runners (two pools): neither creates `_migrations` while it is held; release it, both succeed, each migration is logged as applied exactly once and `_migrations` holds one row per migration;
  - a short deadline behind a held lock is retried and succeeds after release, with no retry written in the test;
  - with the runner pools still alive, `pg_locks` holds no advisory lock. Drop the database after.
- `vitest.integration.config.ts`: the admin URL default for that test.
- `.github/workflows/ci.yml`: the `integration` job starts `postgres:17` (the cluster's major version, pinned by digest) before the suite, waits for it with a bounded `pg_isready -h 127.0.0.1` loop (TCP, so the image's init server does not count) and prints its log on failure. The job name stays.
- `docs/programmes/follow-ups/t52-migration-runner-lock.md`: Resolution and `status = "closed"`.

## Behaviour

A second runner now waits for the first, then finds nothing to apply. Nothing changes with one runner.

## Non-goals

- Making a migration and its `_migrations` row atomic (a crash between the two is unchanged).
- A timeout on the migrations themselves: only the wait for the lock is bounded.

## Code review

- duro-app: backend, lang:typescript, platform

## Verification

| check                                                                         | expected                                                                |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| new integration test against a local Postgres 17, with the lock removed       | fails                                                                   |
| same test with the lock                                                       | passes, repeated 5 times                                                |
| `pnpm test`, `pnpm typecheck`, `pnpm lint`                                    | pass                                                                    |
| the retry removed from `makeLockedMigratorLive`                               | the short-deadline case fails                                           |
| `Migration check (prod-data clone)` on the pull request, if it runs           | success, the log shows the lock acquired and no migration applied twice |
| an empty data directory through `makeEmbeddedDbLayer`, built twice            | the first applies each migration once, the second applies nothing       |
| `integration` job on the push to `main` (pull requests skip it in `rnd` mode) | success, the log names the new test, within `timeout-minutes`           |

## Outcome

Observed on 2026-12-22, local Postgres 17.12 on the final code:

| input                                      | expected               | actual                                                            |
| ------------------------------------------ | ---------------------- | ----------------------------------------------------------------- |
| integration test, lock removed             | fails                  | 3 of 3 cases failed                                               |
| integration test with the lock             | passes                 | 5 of 5 runs passed before the last log-line commit, once after it |
| retry disabled in `makeLockedMigratorLive` | retry case fails       | that case failed, 2 passed                                        |
| `pnpm test`                                | pass                   | 192 files, 1924 tests passed                                      |
| `pnpm typecheck`, `pnpm lint`              | exit 0                 | exit 0, and again by each commit's gate                           |
| PGlite data directory built twice          | second applies nothing | first `already applied 0`, second `already applied 42`            |

The CI runs are on the pull request and on `main`.

## Decision log

Review changed three points of the Approach, and the code is authoritative:

- the lock client has 2 connections, so the driver can cancel a stalled query;
- the retry is jittered exponential (1 s to 30 s) for at most an hour
  (`reliability.retries-are-bounded`), not uncapped;
- the lock lines go to stderr: `scripts/mint-api-key.ts` owns its stdout.

The Picture shows the first sketch (`pg_advisory_lock`, unlock); nothing
unlocks by hand.

## Implementation review

- implementation-review: approve-with-changes, then two deltas; stdout, unbounded retry and records fixed. 103k+84k tokens.
- backend: approve after two deltas; root cause logged, no-retry test added, give-up line. 90k+50k tokens.
- lang:typescript: approve after delta; decoded row, cancel connection, test cleanup. 68k+25k tokens.
- platform: approve after delta; job timeout raised to 10 minutes. 77k+16k tokens.

<!-- panel: repos=duro-app reviewers=backend,lang:typescript,platform body-sha=57c49062d23c -->
