+++
type = "task"
mode = "afk"
status = "closed"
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

## Resolution

gist: the file-backed test's cold boot (WASM compile, initdb, 40 migrations, about 10 CPU-s) now runs in `beforeAll` under the 90 s `hookTimeout`; the body keeps the reboot and read, 1.6–2.1 s at load 120–147.

The test was bounded by wall-clock time a loaded machine can exceed. It
opens a file-backed store with `new PGlite(dataDir)`, which does not use the
global migrated snapshot, so its first boot paid the WASM compile, `initdb`
and the replay of all 40 migrations inside the 30 s test body. Measured with
`process.cpuUsage()` (load 48–74, 12 cores): compile plus `initdb` of a fresh
directory 6.2–6.5 CPU-s, `initdb` plus migrations 3.8–4.1 CPU-s, reboot of
the migrated directory 0.4 CPU-s. CPU-bound work stretches with contention:
with 24 busy loops (load 165–272) the unmodified test timed out at 33.8 s.

The fix keeps what the test proves (migrations from empty on a file-backed
store, data kept across a restart) and moves the cold boot into a
`beforeAll`, the bound `vitest.config.ts` already gives PGlite migrations
(`hookTimeout: 90000`). Under the same 24 busy loops (load 120–147), three
runs passed: hook 25–31 s, body 1.6–2.1 s. A theme expectation changed to
`"dark"` fails the test; a throw injected after the first boot fails the
suite as a hook error (exit 1). Seeding the directory from the snapshot was
rejected: it would turn the file-backed migration replay into a no-op.

Plan: `docs/plans/2026-12-15-embedded-db-test-boot-in-hook.md`.

Follow-up filed to the inbox: `assertUsableDataDir` lets through a non-empty
directory that is not a PGlite store (bare WASM `exit(1)`).
