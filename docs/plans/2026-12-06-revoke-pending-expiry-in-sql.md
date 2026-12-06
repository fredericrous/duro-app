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
  are admin (`admin-users.ts`), self (`settings.ts`) and the reveal link
  (`revokeSupersededCert`, which ignores the count and stays as it was: the
  superseded cert is revoked in the CA regardless); admin and self now refuse any
  unrevoked expired row with "Certificate has expired" before the mark, not
  "not found" (widened from the expired `failed` case).
- `certStatus` reads an expired `pending` row as `expired`.
- Tests: store SN-EXP expiring -1 day; `markRevokePending` with and without a
  username → 0, `revokeState` null (PGlite, passes). `certStatus` of an expired
  pending row → "expired". New cases: admin and self `revokeCert` on an expired row with no revoke
  state → "Certificate has expired", reason expired, no re-arm audit, row unchanged. Typecheck, lint pass.
