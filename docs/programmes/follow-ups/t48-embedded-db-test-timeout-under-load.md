+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# embedded-db.test.ts times out at 30 s under high machine load

## Question

On 2026-12-14, during t46 (PR #258), `app/lib/db/embedded-db.test.ts` timed
out at its 30 s limit while the machine's load was very high. That branch did
not touch this code, and the next push passed the test gate. Is the test
bounded by wall-clock time that a loaded machine can exceed, and should it be
made load-independent?

## Look at

- `app/lib/db/embedded-db.test.ts`, its timeout and what it waits on.
- The vitest timeout configuration in `vitest.config.ts`.
- Whether the test's setup is shared with the database under test, and
  whether it starts a database per test.

## Answer looks like

Either the cause of the slow path (for example a per-test start-up cost) with
a fix that keeps the test under the 30 s limit at high load, or a note that
the timeout is the right bound and the load was the cause.

## Done when

The test passes under the same high load that made it time out, or its
timeout is shown to be the correct bound with the measured start-up cost.

Filed 2026-12-14 from t46's Resolution (PR #258).
