+++
type = "task"
mode = "afk"
status = "open"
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
