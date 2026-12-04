+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# CertificateRepo hands timestamptz out as Date

## Question

The CertificateRepo row mapper passes `revokedAt`, `issuedAt` and `expiresAt` through as `Date`, while `UserCertificate` types them as `string`. `presented-cert.server.ts` carries a local fix for it. Should the mapper normalise them to ISO strings, so the local fix can go?

## Look at

- The row mapper (`toRow`) in `app/lib/services/CertificateRepo.server.ts`.
- The local normalisation in `app/lib/workflows/presented-cert.server.ts`.
- Callers that compare or format these fields.

## Answer looks like

The mapper returns ISO strings, the local fix is gone, and a test asserts the type of each date field on a real row.

Filed 2026-11-28 from the duro-app inbox (revoked-cert-notice code review, lang:typescript).

## Resolution

gist: CertificateRepo's `toRow` returns `issuedAt`, `expiresAt` and `revokedAt` as ISO-8601 strings; presented-cert's local normalisation is gone.

Yes. `toRow` converts the three `timestamptz` fields with a local `toIso` (`revokedAt` stays `null` when unset), so `UserCertificate`'s `string` type now holds at runtime on pg and PGlite alike. `presented-cert.server.ts` passes `cert.revokedAt` through, and its test asserts the exact ISO string. A new repo test stores a cert, revokes it, and checks the type and value of each field through `findBySerial`, `listValid` and `listAllByUsernames`; it failed on the old mapper (`'object'`). Every consumer already wrapped the fields in `new Date(...)` or `formatDate`, so none changed. Plan: [2026-12-04-cert-row-dates-as-strings](../../plans/2026-12-04-cert-row-dates-as-strings.md).

Not done: other repositories pass `timestamptz` through the same way (`CertRevealRepo` `expiresAt`); out of this ticket's scope.
