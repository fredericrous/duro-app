+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# ws advisories block the next v tag

## Question

Filed by the fold of decisions vertical-slices supple-apron (duro-app#314). Two high `ws` advisories, GHSA-rx28-c24h-x234 and GHSA-w7p6-25gg-jppr, will make the audit-js gate refuse duro-app's next `v*` tag. They arrive through `@greenharness/greenrack-ui>react-native>ws`, versions `>=7.0.0 <7.5.15`, fixed in 7.5.15. Move the production tree to ws >= 7.5.15, by a react-native/greenrack bump if one carries it, else by a `pnpm.overrides` entry scoped to the 7.x line, so `pnpm audit --prod --audit-level high` is clean with no waiver.

`pnpm audit` also lists three `minimatch` advisories; they are in development dependencies only and do not block a release. The earlier ticket on this gate, t40, is closed.

## Look at

- `pnpm why ws --prod`; `pnpm audit --prod --audit-level high`.
- `package.json` (`pnpm.overrides`) and `pnpm-lock.yaml`; how t40 patched ws 7.5.13.

## Answer looks like

A duro-app PR moving ws to >= 7.5.15 in the production tree, `pnpm audit --prod --audit-level high` clean, CI green.
