---
status: done
branch: prog/follow-ups/t30-revoke-pending-expiry-in-sql
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t30-revoke-pending-expiry-in-sql
---

# markRevokePending leaves an expired row untouched

Panel: not run (backend-only, no UI; the implementation review covers it).

- `markRevokePending` gets `AND expires_at > NOW()` in both variants; callers
  already treat 0 as "not found"/"skipped" (admin, self) or ignore it (reveal).
- `certStatus` reads an expired `pending` row as `expired`.
- Tests: repo test on PGlite, `certStatus` unit test.
