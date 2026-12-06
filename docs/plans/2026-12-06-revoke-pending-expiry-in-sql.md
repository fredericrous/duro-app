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
  are admin (`admin-users.ts`) and self (`settings.ts`); both now refuse any
  unrevoked expired row with "Certificate has expired" before the mark, not
  "not found" (widened from the expired `failed` case).
- `certStatus` reads an expired `pending` row as `expired`.
- Tests: store SN-EXP expiring -1 day; `markRevokePending` with and without a
  username → 0, `revokeState` null (PGlite, passes). `certStatus` of an expired
  pending row → "expired". Mutation suites and typecheck pass.
