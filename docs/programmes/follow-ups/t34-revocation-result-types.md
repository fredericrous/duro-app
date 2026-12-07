+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# Revocation result types overlap

## Question

The t24 reviews left typing items: `revokeState` is a plain string; the
translate-function type is declared five times; the settings result union has
members that overlap (`retrying` beside `certError` with `reason`); the
self-revoke path falls through to `certRevoked` for an unknown outcome where
the admin path is exhaustive; and `RevokeFailed` reports `abandoned` when a
concurrent completion leaves no row to mark. Should they be tightened?

## Look at

- `app/lib/mutations/settings.ts`, `app/lib/mutations/admin-users.ts`,
  `app/lib/workflows/cert-revocation.server.ts` (`recordFailure`).
- `UserCertificate` in `app/lib/services/CertificateRepo.server.ts`.

## Answer looks like

A discriminated result union per path, `revokeState` as a literal union, one
shared translate type, typecheck clean. Or the items ruled out with a reason.

Filed 2026-12-06 from the t24 TypeScript review lows.

## Resolution

gist: `revokeState` is a literal union, one `TranslateFn`, one `certError` member with optional `reason`, and an exhaustive self-revoke switch.

- `UserCertificate.revokeState` is `RevokeState | null` (`pending | failed | completed`); `toRevokeState` throws on any other value.
- `TranslateFn` lives in `app/lib/translate.ts` and replaces the inline declarations.
- `SettingsResult` has one `certError` member with an optional `reason`; `retrying` stays its own member. The self-revoke path switches exhaustively on the outcome tag, as the admin path does.
- Ruled out: `RevokeFailed` reporting `abandoned` with no row to mark. The marks resolve 0 attempts when no row changed, and 0 is below the cap, so that case already answers as a retry.
