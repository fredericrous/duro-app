+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
+++

# Clear the dependency advisories that block a release

## Question

The release v1.71.0 for t37 was refused by the audit-js gate on critical and
high advisories, none waived: cross-spawn 7.0.6 (needs >= 7.1.1) and ws
7.5.13 (needs >= 7.5.14). Both arrive in the production tree only through
react-native 0.87.1's `@react-native/dev-middleware` and
`@react-native/debugger-shell` (pulled by greenrack-ui, react-i18next and
react-strict-dom). Patch them, by a react-native/greenrack bump if one
carries the fixed versions, else by `pnpm.overrides` scoped to the 7.x lines,
so that `pnpm audit --prod --audit-level high` is clean and a release passes
audit-js with no waiver.

## Look at

- `pnpm why cross-spawn ws --prod`; `pnpm audit --prod --audit-level high`.
- `package.json` (`pnpm.overrides`, if any) and `pnpm-lock.yaml`.
- The audit-js gate the release ran (session 6c060b41, t37's launch).

## Answer looks like

A merged PR whose lockfile resolves cross-spawn >= 7.1.1 and ws >= 7.5.14,
`pnpm audit --prod --audit-level high` exiting 0, and the checks green.

Filed 2026-12-06 from t37's HELD report.
