---
status: done
branch: prog/follow-ups/t40-release-audit-advisories
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t40-release-audit-advisories
---

# Clear the dependency advisories that block a release

Panel: not run (lockfile-only change, no UI, no code).

## Plan

- Root: `pnpm.overrides` `cross-spawn@7` -> `^7.1.1` and `ws@7` -> `^7.5.14`,
  scoped to the 7.x lines so other majors are untouched.
- `scripts/mcp`: `npm audit fix` (lockfile only).

## Verification

- `pnpm audit --prod --audit-level high` exits 0 (observed); cross-spawn 7.1.2, ws 7.5.14.
- `npm audit --audit-level high` in `scripts/mcp` exits 0 (observed).

## Implementation review

- implementation-review: approve-with-changes; finding 1 fixed (vague line removed), finding 2 deliberate: one-bullet plan, no phases needed.
