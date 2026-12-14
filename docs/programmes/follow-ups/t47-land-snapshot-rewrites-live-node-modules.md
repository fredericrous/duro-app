+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# The land snapshot's pnpm install rewrites the live checkout's node_modules

## Question

On 2026-12-14 (session 097b8a2b) an earlier session's land snapshot ran
`pnpm install` in a worktree whose `node_modules` was a symlink to the live
checkout's. pnpm followed the link and rewrote the live checkout's
`node_modules` links into the deleted `/var/folders/.../greengate-push-*`
temp directory, which broke the live checkout. The repair was
`CI=true pnpm install --frozen-lockfile` in the live checkout (no tracked
files changed). The cause sits in greengate, not in this repository. Should
the snapshot refuse to install through a symlinked `node_modules`?

## Look at

- The land snapshot step in greengate (`greengate-push-*` temp directory
  creation and its `pnpm install`), in the greengate repository.
- The worktree's `node_modules` symlink, and whether the snapshot resolves it.
- Inbox line of 2026-12-14 (session 097b8a2b) in `.git/greenharness/inbox.md`.

## Answer looks like

Either the snapshot refuses, or it removes, a `node_modules` that is a symlink
out of its tree before installing, with a test that a live checkout's links
survive a land from a linked worktree; or the reason the current behaviour
stays, with the documented way to land.

## Done when

A land from a worktree whose `node_modules` links to a live checkout leaves
that checkout's `node_modules` unchanged, shown by a test or a reproduction.

Filed 2026-12-14 from t46's Resolution (PR #258). Cross-repository: the fix
lives in greengate, filed here as t25 was.
