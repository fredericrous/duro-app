---
status: active
branch: prog/follow-ups/casual-pencil-admin-revoke-judges-expiry-by-two-clocks
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/casual-pencil-admin-revoke-judges-expiry-by-two-clocks
plan-id: p-01MAK6GQJGRNY52VWSSTDV0W95
---

# Admin revoke expiry by one clock

## Review panel

👉 **Decide:** none — approve if the database's clock alone judging expiry, with a re-read on a refused mark, is enough.
📍 duro-app · 1 phase · next: Phase 1. Panel: backend, lang:typescript (sonnet-5-6); ⚠ codex: usage limit.
**Changed by review:** app-clock pre-check and `Clock` removed; re-read only after an unrevoked first read; Verification states each result.
**Verdicts:** round 2: 1 approve, 1 approve-with-changes; 1 carried; words 465 → 592 (×1.27, verification and false statements only).
📄 Full reviews: [2026-12-24-admin-revoke-expiry-one-clock.reviews.md](2026-12-24-admin-revoke-expiry-one-clock.reviews.md)

## Picture

```
 today                               after this plan
 -----                               ---------------
 app clock expired? --yes--> expired
        | no
 mark (db NOW()) 0 rows --> skipped   mark (db NOW()) 0 rows
                                        | first read unrevoked? no: skipped
                                        | re-read unrevoked: expired
                                        | re-read gone/revoked: skipped
```

The picture shows one admin revoke of one serial: after this plan, the app
clock is gone, and a mark the database refuses on a row that still stands
unrevoked answers expired.

## Goal

An admin revoke of one serial (`revokeCert`, `revokeCertsBatch`) answers
`expired` for every certificate the database refuses to mark because it
has expired, including one that expires between the app-clock pre-check in
`markAndRevokeAdminSerial` and the `expires_at > NOW()` guard of
`markRevokePending`: one clock, the database's, decides. Today that certificate answers `skipped` ("Certificate
not found or already revoked").

## Non-goals

- No change to `markRevokePending`'s SQL or its signature.
- No change to the owner path (`app/lib/mutations/settings.ts`), which has
  the same window and answers `notFound` there: a leftover, filed by the
  fold.
- No change to what a stale panel's Retry on an expired row does: it answers
  `expired` and writes nothing (no mark, no re-arm audit), now through the
  mark's own guard.

## Code review

- duro-app: backend, lang:typescript (react and ui-design left out: no component, element or copy changes)

## Behaviour

`markAndRevokeAdminSerial` drops the app-clock pre-check and its `Clock`
import. After a mark that changed no row on a serial whose first read found an
unrevoked row, it re-reads the row with `findBySerial`; a serial first read as
unknown or revoked answers `skipped` with no second read. The admin mark has no ownership guard, so a zero-row
mark on a row that still exists and is not revoked can only mean the
database judged `expires_at <= NOW()`: the answer is `expired`. A row that
is gone, or revoked in between (a concurrent revoke), stays `skipped`. The
database's clock alone decides.

## Phases

- [ ] Phase 1 — re-read on a zero-row mark: `app/lib/mutations/admin-users.ts` (`markAndRevokeAdminSerial` and its doc comment), `app/lib/mutations/admin-users.test.ts` (the mock repo's mark refuses expired rows and learns a database clock skew; a `revokeCert` and a `revokeCertsBatch` test with a `failed` certificate unexpired by the app clock and expired by the database's answer `expired` with no re-arm audit; a certificate expired by the app clock but not the database's is revoked; a row the mock's mark revokes before returning 0 still answers `skipped`); one commit.

### 🧑 Your steps

## Decision log

- 2026-12-24 — one clock, the database's: re-read on a zero-row mark and drop the app-clock pre-check, because the mark's SQL guard already keeps an expired row from being marked or audited as a re-arm, with no repository change. decided-by: agent (ADR-0080).

## Verification

- `pnpm vitest run app/lib/mutations/admin-users.test.ts`: a `failed` certificate unexpired by the app clock and expired by the mock database's: `revokeCert` answers `{ error: "Certificate has expired", reason: "expired" }` and `revokeCertsBatch` `{ count: 0, failed: 0, expired: 1, skipped: 0 }`, with no re-arm audit; both fail on `origin/main`'s `admin-users.ts` (`skipped`) and pass on this branch. A row revoked during the mark answers "Certificate not found or already revoked" on both, a guard of the re-read's `revokedAt` check. The existing expired-row tests (`admin-users.test.ts:382-401`) still pass.
- `pnpm typecheck` and `pnpm lint` pass.
- Piloted: none beyond the focused test; the window is sub-second between two clocks and cannot be produced on a running app on demand (the test is the check, as for a library change).

## Outcome

<!-- panel: repos=duro-app adds= reviewers=backend,lang:typescript body-sha=60a6d32181ef -->
