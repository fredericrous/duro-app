+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# duro-app's verify launcher reports a loaded host as its own verdict

## Question

Filed 2026-12-19 from skills t18's Resolution (skills PR #117, merged).
`create-verify-skill` Launch and Drive now print
`fail: overloaded: load <l> on <n> CPUs` on stderr and exit 75 when a step
fails only on a timeout at 30 or more load per CPU, after a clean teardown;
every `fail:` line and a ready Launch print the load. `worktree-task` F2
reads that verdict as a blocker, not a repair. This repository's
`verify-duro-app` launcher predates it. Should it adopt the verdict?

## Look at

- `.claude/skills/verify-duro-app/` (its launcher script and SKILL.md).
- `create-verify-skill`'s Launch and Drive text in the skills repository, for
  the exact line, exit code and threshold.
- skills `docs/programmes/follow-ups/t18-verify-launch-under-host-load.md`.

## Answer looks like

The launcher prints the overloaded verdict and exits 75 under the same
conditions, keeps its other exit codes, and prints the load on failures and
on ready; with a test. Or the reason it does not need it.

## Done when

A launcher run under simulated overload (a timing failure with the load
above the threshold) exits 75 with the `fail: overloaded:` line.
