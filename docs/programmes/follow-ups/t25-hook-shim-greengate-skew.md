+++
type = "task"
mode = "afk"
status = "closed"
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

## Resolution

gist: the shared pre-push shim already resolves greengate from the brew binary (`BAKED="/usr/local/bin/amont"`, written by `amont init` on 2026-12-04), which outlives every worktree; land refuses any hook/land version split up front, so the skew guard stays; `brew upgrade fredericrous/tap/greengate` moves the host to the pin.

What the shims bake now (checked 2026-12-05, primary checkout): all six hooks in `.git/hooks` (commit-msg, post-commit, post-rewrite, pre-commit, pre-push, prepare-commit-msg) have `BAKED="/usr/local/bin/amont"`, a symlink to `Cellar/greengate/6.10.0/bin/amont`, the same version as `/usr/local/bin/greengate`. The hooks live in the common git dir (no `core.hooksPath`), so every worktree runs those shims. No worktree path is baked any more, and removing `duro-app-wt-greengate-6` breaks nothing.

How the worktree path got there: `prepare` (`greengate init || true`) had already been dropped from `package.json` by eac7de7, an ancestor of the greengate-6 branch (ecc3291), so no `pnpm install` re-baked it. Someone ran `init`/`install` with that worktree's `node_modules` greengate 6.11.0. The likeliest route is the split refusal's own advice: land run through `node_modules/.bin` prints `<that binary> init` as its first next step.

The guard (greengate `land_hook::split`, f06): before its pre-stage, land resolves the binary the pre-push shim would run (`$GIT_HOOKS_BIN`, the baked path, `~/.local/bin`, then `PATH`) and refuses if its version differs from its own, since stamps are sealed under the version that ran them. It stays: without it the push fails later as `evidence-missing` and the advice loops. Nothing reads the `package.json` pin to judge the host binary; `greengate.minVersion` is a separate, warn-only floor, unset in both `greengate.conf` and git config. So a 6.10 host is not refused as long as the hook and land agree, but until it is upgraded the hooks run 6.10.0 and silently lack whatever checks 6.11.0 added.

The documented way to land, from any worktree: bare `greengate land` (or `amont land`), the binary on `PATH`. Never `pnpm exec greengate`, `npx greengate` or `node_modules/.bin` first on `PATH`: after `pnpm install` that is 6.11.0, which splits from the 6.10 hook. Never run `greengate init`/`install` from a worktree's `node_modules`: the shared hooks then point into that worktree. If a land is refused for a split, first land with the bare binary; re-bake with `/usr/local/bin/greengate init` only when the baked path is not the brew one.

Moving the host to the pin: `brew upgrade fredericrous/tap/greengate` (6.10.0 to 6.11.0, the tap's stable). The shim's baked path then runs 6.11.0 with no re-bake, provided the 6.11.0 formula still links the `amont` alias; if it does not, the shim falls through to `greengate` on `PATH`, and `/usr/local/bin/greengate init` re-bakes to the new name. Run it when no land is in flight on this host, since it is host-wide (homelab, beacon-bridge and greengate share it). Not run by this ticket: it is reported as a follow-up for the person.

Left as is: the primary checkout's `node_modules` still holds greengate 4.11.0 (stale install). It is harmless unless someone runs `pnpm exec greengate init` there, which would bake 4.x into every worktree's hooks.

Investigated inline (a few file reads and `--version` probes), not through a relais run.
