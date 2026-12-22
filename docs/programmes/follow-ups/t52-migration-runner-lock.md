+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Web and worker pods may run the same migration at once

## Question

`runMigrations` in `app/lib/db/client.server.ts` runs at startup in both the
web and the worker process. During t50, no lock around it was found. When the
web and worker pods start together on a new release, can two of them apply
the same migration at the same time? Should the runner take a Postgres
advisory lock (or something like it) for the whole run?

## Look at

- `runMigrations` and its callers in `app/lib/db/client.server.ts`.
- How the migrations table records an applied migration, and what a second
  runner does when it applies one that is already done (for example 0042's
  `CREATE TRIGGER`).
- The deployment: how many web and worker replicas start together.

## Answer looks like

A merged fix that serialises migration runs across processes, with a test
that starts two runners on one database and checks each migration is
applied once. Or the reason no race can happen, with where that is
guaranteed.

## Done when

The concurrent-runner test passes on main, or the Resolution records why the
race cannot happen.

Filed 2026-12-22 from t50's leftovers (PR #273). Not checked.
