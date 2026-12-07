---
ticket: duro-app:follow-ups/t34-revocation-result-types
status: landed
---

# Revocation result types

Tighten the typing left by t24's reviews: `RevokeState` literal union on
`UserCertificate.revokeState` (mapped by `toRevokeState`, a defect on an
unknown value); one `TranslateFn` in `app/lib/translate.ts` replacing the
inline declarations; one `certError` member with an optional `reason` in
`SettingsResult`; an exhaustive `switch` on the self-revoke outcome.

Ruled out: `RevokeFailed.abandoned` on a concurrent completion. The marks
return 0 attempts when no row changed, and `0 >= MAX_REVOKE_ATTEMPTS` is
false, so that case already answers as a retry, not `abandoned`.

Verification: `pnpm typecheck`, `pnpm lint`, `pnpm test`.
