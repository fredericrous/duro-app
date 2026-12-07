+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
+++

# Clear every audit advisory a release refuses, low and moderate too

## Question

t40 cleared the critical and high advisories, but the release v1.71.0 for
t37 was refused again: the audit-js gate refuses every unwaived advisory,
whatever its severity. Left on 2026-12-07 (`pnpm audit` at the root):
terser 5.51.2 via vite (moderate, needs >= 5.51.3), node-forge 1.4.3, a
direct dependency (low, needs >= 1.4.4), and minimatch 11.0.6 to 11.0.9 via
`@greenharness/greenrack-eslint-plugin` > typescript-eslint (low, needs

> = 11.0.10). Bump node-forge directly; bring the other two up by a parent
> bump or a `pnpm.overrides` entry scoped to their major, as t40 did. Recheck
> `scripts/mcp` the same way with `npm audit`.

## Look at

- `pnpm audit` (no level, no `--prod`) at the root; `npm audit` in `scripts/mcp`.
- How t40 ([t40](t40-release-audit-advisories.md)) wrote its overrides.
- The audit-js gate, as the release ran it (t37's session e4820116).

## Answer looks like

A merged PR after which `pnpm audit` at the root and `npm audit` in
`scripts/mcp` both report no vulnerabilities, so a release passes audit-js
with no waiver; node-forge's cert code (`app/lib/**cert**`) tests green.

Filed 2026-12-07 from t37's second HELD report.

## Resolution

gist: node-forge ^1.4.4, the minimatch override raised to ^11.0.10 and a new `terser@5` override ^5.51.3; `pnpm audit` at the root and `npm audit` in `scripts/mcp` report no vulnerabilities.

The minimatch override was edited in place rather than adding a major-scoped
one: it already lifts every older major onto 11. `scripts/mcp` needed no change.
