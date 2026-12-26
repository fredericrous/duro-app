+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# Cert reveal rows pass Date behind string types

## Question

`CertRevealRepo` (`expiresAt`) and the cert reveal workflow pass `timestamptz` through as `Date` behind `string` types, as `CertificateRepo` did before t21. Normalise them in their row mappers too.

## Look at

- `app/lib/services/CertRevealRepo.server.ts`: `toRow` (takes `r: any`; `createdAt`, `expiresAt`, `revealedAt` go through unchanged).
- `app/lib/workflows/cert-reveal.server.ts`: the reads of `row.expiresAt`.
- t21's `toIso` in `app/lib/services/CertificateRepo.server.ts`.

## Answer looks like

A merged change where the reveal row mapper returns ISO-8601 strings (`null` kept when unset), so the `string` types hold at run time.

## Done when

A test on the repository shows the returned timestamp fields are strings.

Filed 2026-12-23 from the inbox line of 2026-12-04 (session 0863226c). t21 left this out of its scope.

## Resolution

The reveal row mapper now returns `createdAt`, `expiresAt` and `revealedAt` as ISO-8601 strings, with `revealedAt` kept `null` while unset. It shares one `toIso` with `CertificateRepo` (`app/lib/db/timestamps.server.ts`), and the two workflow readers return `row.expiresAt` as is. A test in `CertRevealRepo.server.test.ts` covers all three finders.

gist: cert reveal rows return ISO strings, so their `string` types hold
