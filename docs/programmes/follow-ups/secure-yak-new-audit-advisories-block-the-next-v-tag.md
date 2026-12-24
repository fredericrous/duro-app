+++
type = "task"
mode = "afk"
status = "closed"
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

## Resolution

gist: three `pnpm.overrides` and one npm override in `scripts/mcp` clear every advisory

decided-by: agent (ADR-0080): overrides within each parent's own range, as t40 and
t41 did; reopen: set status = "open" in
docs/programmes/follow-ups/secure-yak-new-audit-advisories-block-the-next-v-tag.md.

- `domutils` `^4.1.0` (2 high, 4 moderate), in by `@react-email/components` >
  `@react-email/render` > `html-to-text` > `htmlparser2` 12, which asks `^4.0.2`.
- `parse5` `^8.1.1` (high, dev only), in by `jsdom` 29, which asks `^8.0.1`.
- `semver@7` `^7.8.6` (moderate, dev only), in by `@greenharness/greenrack-eslint-plugin` >
  `@typescript-eslint/typescript-estree`.
- `hono` `^4.13.26` (low) in `scripts/mcp` (its own `overrides`), in by `@modelcontextprotocol/sdk`;
  its lockfile moves past the fix.

`pnpm audit` and `npm audit --omit=dev` in `scripts/mcp` report no vulnerability;
typecheck, lint and the full test suite pass. Found by the release audit that refused
the `v1.73.6` tag (cert renewal Phase 4).
