+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# New audit advisories block the next v\* tag

## Question

New dependency advisories will refuse the next `v*` tag push. `pnpm audit` at
the root reports 3 high and 5 moderate, in `parse5` (fixed in 8.1.1),
`domutils` (fixed in 4.1.0) and `semver` (fixed in 7.8.6); the push gate also
reports 1 low in `scripts/mcp`. Which upgrades or overrides clear them all?

## Look at

- `pnpm audit` at the root and in `scripts/mcp`.
- `package.json` `pnpm.overrides` and how
  [t40](t40-release-audit-advisories.md) and
  [t41](t41-release-audit-every-severity.md) cleared the earlier advisories.

## Answer looks like

Each advisory cleared by an upgrade or an override, with the path it came in by.

## Done when

`pnpm audit` reports no advisory at the root nor in `scripts/mcp`, and the
tests pass.

Filed 2026-12-23 by the fold of
[alert-bunny](alert-bunny-a-client-side-tab-change-does-not-switch-tabs.md)
(PR #282), from its leftovers.
