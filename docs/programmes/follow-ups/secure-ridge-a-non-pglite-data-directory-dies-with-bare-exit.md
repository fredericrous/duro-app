+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# A non-PGlite data directory dies with bare exit

## Question

`assertUsableDataDir` lets through a non-empty directory that is not a PGlite store; PGlite then aborts in WASM with a bare `exit(1)`. Name the path and the cause, as the file case does.

## Look at

- `app/lib/db/client.server.ts`: `assertUsableDataDir`.

## Answer looks like

A thrown error naming `DURO_DB_PATH`, the directory and why it is not usable, while a missing path, an empty directory and a real store still pass.

## Done when

A test with a non-empty, non-PGlite directory gets that error instead of the process exiting.

Filed 2026-12-23 from the inbox line of 2026-12-15 (session 311a162f). Seen during t48.
