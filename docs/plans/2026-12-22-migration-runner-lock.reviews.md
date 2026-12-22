# Full reviews: one migration runner at a time

All seats on sonnet. Codex: one final review, high effort, exit 0.

- backend: approve-with-changes in every round. R1 (57k, 278 s): integration job skipped on PRs (high), lock timeout memoized in web (high), acquire shape, silent worker wait. R2 (56k, 88 s): retry every pre-lock failure, TCP pg_isready, migration-check row. After Codex (54k, 138 s), carried into implementation:
  1. [medium] build and close the lock client inside the migrator effect; never `Layer.provide` it into `DbLive`, never give its SqlClient to the migration body.
  2. [medium] the Picture still shows `pg_advisory_lock` and unlock; the Approach is authoritative.
  3. [medium] the held-lock test asserts no `_migrations` only after both runners log that they wait.
  4. [low] a stalled query overruns the deadline by a few seconds (cancel and pool close are capped).
  5. [low] the lock client reads the same `DATABASE_URL` config as the main pool.
- lang:typescript: approve-with-changes. R1 (54k, 234 s): same two highs, acquire shape, injectable deadline. R2 (52k, 75 s): unbounded retry schedule, exported factory.
- platform: approve-with-changes. R1 (52k, 189 s): web stuck after a lock failure, node loss, CI Postgres startup, rollout section (rejected: no schema change). R2 (44k, 62 s): state the retry has no `upTo`.
- codex: approve-with-changes. Stalled query escapes an uninterruptible acquire (high), unlock failure returns a locked session to the pool (high), overlap not forced by the two-runner test (medium, covered by the held-lock case).
