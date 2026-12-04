---
status: done
branch: prog/follow-ups/t21-cert-row-dates-as-strings
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t21-cert-row-dates-as-strings
plan-id: p-01M9199Y5DDPW1JS7476F8NFF7
---

# CertificateRepo hands out dates as ISO strings

## Review panel

1. 👉 **Decide:** none — approve if the mapper is the one place every cert read passes through.
2. 📍 duro-app · 1 phase · next: Phase 1. Panel: backend, lang:typescript (sonnet), codex.
3. **Changed by review:** `toIso` failure mode stated; fixtures and stubs in scope; `revokedAt` checked by round-trip.
4. **Verdicts:** 2 approve; 1 carried; words 447 → 546 (×1.22); remove 0, merge 0.

📄 Full reviews: [2026-12-04-cert-row-dates-as-strings.reviews.md](2026-12-04-cert-row-dates-as-strings.reviews.md)

## Picture

```
 today                                after this plan
 -----                                ---------------
 timestamptz --driver--> Date         timestamptz --driver--> Date
              |                                    |
            toRow (pass-through)                 toRow --toIso--> string
              |                                    |
 UserCertificate { issuedAt: Date }   UserCertificate { issuedAt: string }
              |                                    |
 presented-cert: new Date(..).toISO   presented-cert: cert.revokedAt as is
```

A timestamp row used to leave toRow as a Date behind a string type; after
this plan toRow turns it into an ISO string, so the presented-cert patch goes.

## Goal

`UserCertificate` types `issuedAt`, `expiresAt` and `revokedAt` as `string`, but the row mapper `toRow` passes through the `Date` the Postgres driver (pg and PGlite alike) returns for `timestamptz`. The mapper normalises the three fields to ISO-8601 strings, so the type tells the truth, and the local fix in `presented-cert.server.ts` goes.

## Non-goals

- Other repositories with the same pass-through (`CertRevealRepo` `expiresAt`, and the others) stay as they are; one ticket, one repo.
- No change to `StoreCertInput`, which keeps taking `Date`.
- No UI change: every consumer already wraps the fields in `new Date(...)` or hands them to `formatDate`, which takes `Date | string | number`.

## Code review

- duro-app: backend, lang:typescript

## Behaviour

- Every `UserCertificate` read from `CertificateRepo` carries `issuedAt` and `expiresAt` as ISO strings (`2026-01-01T00:00:00.000Z`), and `revokedAt` as an ISO string or `null`.
- `presented-cert.server.ts` passes `cert.revokedAt` straight through; the notice and the loader data still see one ISO string.
- Comparisons in callers (`new Date(x)`, `formatDate(x)`, `x !== null`) keep their results: an ISO string parses to the same instant as the `Date` it came from.

## Phases

- [x] Phase 1 — `toRow` normalises the three timestamps with a local `toIso` (a `Date` or a driver string to `toISOString()`; `null` or `undefined` kept as `null` for `revokedAt`; an unparseable value throws, a defect, acceptable as `issued_at` and `expires_at` are NOT NULL), the presented-cert local normalisation is removed, existing tests and fixtures that build or compare `UserCertificate` dates as `Date` are updated to ISO strings (found by grepping `issuedAt|expiresAt|revokedAt` in `*.test.*`), and a repo test asserts `typeof` and the ISO value of each field on a stored, then revoked, row: `app/lib/services/CertificateRepo.server.ts`, `app/lib/services/CertificateRepo.server.test.ts`, `app/lib/workflows/presented-cert.server.ts`, `docs/programmes/follow-ups/t21-cert-row-dates-as-strings.md`

## Decision log

- 2026-12-04 — Normalise in the mapper, not with a SQL cast or a driver type parser, because the mapper is the one place every query of this repo passes through, and a global parser would change every other repository's rows at once.

- 2026-12-04 — Millisecond precision is accepted: `toISOString` truncates Postgres microseconds, and no caller compares at sub-millisecond level.

## Verification

- Phase 1: the new repo test on PGlite (stores a cert, revokes it, reads it back with `findBySerial` and `listAllByUsernames`) → `typeof` each field is `"string"`; `issuedAt` and `expiresAt` equal the stored instant's `toISOString()`; `revokedAt` (set by `NOW()`) round-trips through `new Date(v).toISOString() === v` → passed on PGlite (tree 066a7753b207), through `findBySerial`, `listValid` and `listAllByUsernames`.
- Phase 1: the test written first, against the old mapper → fails on `typeof issuedAt` being `"object"` → failed: `expected 'object' to be 'string'`.
- Phase 1: `pnpm typecheck` → 0 errors with every `UserCertificate` consumer unchanged; any presented-cert repo stub returning a `Date` becomes an ISO string, and the repo test above is the real-input proof that the repo yields strings → `pnpm typecheck` 0 errors, no non-test consumer changed; no stub returned a `Date` for a `UserCertificate` field (the `Date` fixtures left are `StoreCertInput`); the presented-cert PGlite test now asserts `revokedAt` equal to `2026-09-23T16:22:23.000Z` with no normalisation; full `pnpm test` 180 files, 1780 tests passed; `pnpm lint` 0 errors.

## Outcome

Shipped: `toRow` converts the three timestamps with `toIso`; presented-cert's local normalisation is gone; a PGlite repo test pins the type and value of each field. No consumer changed: each already parsed the field. Not done: `CertRevealRepo` and other repositories still pass `timestamptz` through (Non-goals).

## Implementation review

- implementation-review (opus, 62k, 59 s): approve-with-changes; fixed: the plan's Verification and Outcome now hold the observed results; `listValid` named.
- backend (sonnet, 38k, 16 s): approve; deliberate: `toIso` throws a defect on a bad row, as the plan states (columns NOT NULL).
- lang:typescript (sonnet, 40k, 14 s): approve; deliberate: typing `toRow`'s row and a named-field error are optional, left out of this ticket.

<!-- panel: repos=duro-app adds= reviewers=backend,lang:typescript body-sha=9744bac85384 -->
