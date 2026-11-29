---
canonical: greenrack:docs/plans/2026-11-29-worktree-install-keeps-hooks.md
phases: [1]
status: done
---

Part of f134, a worktree install keeps the shared hooks (canonical plan in greenrack, `docs/plans/2026-11-29-worktree-install-keeps-hooks.md`): here, `prepare` (`greengate init || true`) is removed from `package.json`.

## Code review

- duro-app: none — one npm script line, no reviewed code

## Verification

- Phase 1: `pnpm install --frozen-lockfile` in duro-app-wt-f134 with the edit → rc 0, sha256 of the six hooks in `git rev-parse --git-path hooks` the same before and after (70da601f for all six); `git status --short` showed only `package.json` → observed 2026-11-29. The shared hooks were baked to `duro-app-wt-preview-after`'s node_modules 4.11 before the install, so they were re-baked once with `/usr/local/bin/greengate install` (`BAKED=/usr/local/bin/greengate` since).

## Outcome

Slice done: `prepare` is gone, so a worktree install leaves the hooks alone. Implementation review: approve-with-changes, the findings fixed in this commit.
