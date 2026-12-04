+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# The pre-push hook shim runs a worktree's greengate

## Question

The shared `.git/hooks/pre-push` shim bakes the greengate binary of `duro-app-wt-greengate-6/node_modules` (6.11.0), while `/usr/local/bin/greengate` is 6.10.0. A plain `amont land` was refused for the version skew (2026-12-04, PR #209); it passed only with the worktree's `node_modules/.bin` first on `PATH`. Removing that worktree would leave the shim pointing at a missing binary. Where should the shim resolve greengate from, and what moves the host binary to the version `package.json` pins?

## Look at

- `.git/hooks/pre-push` in the primary checkout (`BAKED=` line, the fallback chain after it).
- `greengate install` / `amont init`, which write the shim.
- `package.json` (`@greenharness/greengate` `^6.11.0`) and `/usr/local/bin/greengate --version`.

## Answer looks like

The shim resolves greengate from a path that outlives any one worktree (or the running worktree's own `node_modules`), and a land from a fresh worktree passes without a `PATH` override. Or the reason the skew guard should stay as it is, with the documented way to land.

Filed 2026-12-04 from the duro-app inbox (PR #209 land).

Evidence 2026-12-04 (t20 session, PR #211): the first push was refused for the
same skew; reinstalling the hooks with `amont init` fixed it. Check what the
shim bakes now before changing anything.
