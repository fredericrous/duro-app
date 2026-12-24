---
status: done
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

- [x] Phase 1 — re-read on a zero-row mark: `app/lib/mutations/admin-users.ts` (`markAndRevokeAdminSerial` and its doc comment), `app/lib/mutations/admin-users.test.ts` (the mock repo's mark refuses expired rows and learns a database clock skew; a `revokeCert` and a `revokeCertsBatch` test with a `failed` certificate unexpired by the app clock and expired by the database's answer `expired` with no re-arm audit; a certificate expired by the app clock but not the database's is revoked; a row the mock's mark revokes before returning 0 still answers `skipped`); one commit.

### 🧑 Your steps

## Decision log

- 2026-12-24 — one clock, the database's: re-read on a zero-row mark and drop the app-clock pre-check, because the mark's SQL guard already keeps an expired row from being marked or audited as a re-arm, with no repository change. decided-by: agent (ADR-0080).
- 2026-12-24 — the fleet pack refresh (ADR-0122) rides this branch, because worktree-task refreshes a behind pack at Start (`greentopo add`, not a hand edit).

## Verification

- `pnpm vitest run app/lib/mutations/admin-users.test.ts` on this branch → all pass → actual: 40 passed (40).
- Same test file against `origin/main`'s `admin-users.ts` → the database-skew tests and the app-expired, database-unexpired test fail → actual: 3 failed, 37 passed; failing: "revokeCert on a row the database's clock holds expired answers expired, with no re-arm audit", "revokeCertsBatch counts a row the database's clock holds expired as expired", "revokeCert on a row the app's clock holds expired but the database's does not revokes it". "revokeCert on a row revoked while it is marked answers not found, not expired" passes on both `origin/main` and this branch (`revokeCert` only): it guards the re-read's `revokedAt` check. The existing expired-row tests ("revokeCert on an expired failed row is refused…", "…that never failed is refused as expired…") pass on this branch.
- Carried backend round-2 finding 4: app-expired, database-unexpired `revokeCert` → `{ certRevoked: true, serialNumber: "sn-lag" }` on this branch, `expired` on `origin/main` → observed as above.
- `pnpm typecheck` → exit 0; `eslint` and `prettier --check` on the two files → clean; the commit gate (29 checks) passed.
- Piloted: none beyond the focused test; the window is sub-second between two clocks and cannot be produced on a running app on demand.

## Outcome

Phase 1 shipped: admin revoke judges expiry by the database's clock alone; the ticket is closed. The owner path (`app/lib/mutations/settings.ts`) keeps the same window, answering `notFound`: a leftover for the fold to file.

## Implementation review

- implementation-review (opus, 97k, 54 s): approve-with-changes; fixed: plan closed, Verification observed, test names cited, pack refresh logged.
- backend profile (sonnet, 68k, 49 s): approve; no findings.
- lang:typescript profile (sonnet, 55k, 30 s): approve; no findings.
- interface-review: not launched, no route, component or copy in the diff.

<!-- panel: repos=duro-app adds= reviewers=backend,lang:typescript body-sha=60a6d32181ef -->
