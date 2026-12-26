---
status: done
branch: prog/follow-ups/floral-slate-certificaterepo-torow-reads-an-untyped-row
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/floral-slate-certificaterepo-torow-reads-an-untyped-row
plan-id: p-01MASCEV7E66KAD78XFP1DSFAG
---

# Type the CertificateRepo rows

## Review panel

👉 **Decide:** none — approve if keeping the whole due-list read dying on a bad row is right.
📍 duro-app · 1 phase · next: Phase 1. Panel: backend, lang:typescript (sonnet).
**Changed by review:** the stall cost stated; a full-row round-trip test; a PGlite `infinity` test of the live due-list read.
**Verdicts:** round 1 2 approve-with-changes, round 2 2 approve; 0 carried; words 463 → 622 (×1.34; the high finding and two tests); remove 0, merge 0.
📄 Full reviews: [2026-12-26-type-certificate-repo-rows.reviews.md](2026-12-26-type-certificate-repo-rows.reviews.md)

## Picture

none: types only, no mechanism changes; the sweep's behaviour is kept and pinned by a test

## Goal

`CertificateRepo`'s `toRow` takes `r: any`, so nothing checks that `toIso` gets a timestamp or that each column is read under its real name. Type the row the `user_certificates` SELECTs hand back, and state what the revocation sweep does when `toRow` dies on one row of the due list.

The follow-ups map has no Goal anchor; its Destination is "every follow-up a session noticed outside its own task is either answered or closed as not worth doing".

## Non-goals

- No change to the SQL, the schema or `UserCertificate`'s shape.
- No skip-and-log of a bad row: the answer below keeps the whole read dying.
- No change to `revocation-sweep.server.ts` or `revocation-loop.ts` behaviour.

## Code review

- duro-app: backend, lang:typescript

## Behaviour

- `CertificateRepo.server.ts` declares `CertificateDbRow`, the columns `toRow` reads as the driver returns them (camel-cased by the SQL client's transform): `issuedAt` and `expiresAt` as `Date | string`, `revokedAt` as `Date | string | null`, `revokeState` as `string | null` (still narrowed by `toRevokeState`), the optional text columns as `string | null`.
- Every `SELECT * FROM user_certificates` the repo maps through `toRow` is written `sql<CertificateDbRow>`, and `toRow` takes `CertificateDbRow`. No `any` remains in the file's mappers. The type argument is an unchecked assertion: it checks `toRow` against the interface, while the column names stay covered by the PGlite repo tests.
- One bad row in the due list: the whole `listDueRevocations` read keeps dying, by decision (decided-by: agent (ADR-0080)). The read's WHERE admits only `revoke_state IN ('pending', 'failed')` with `revoked_at IS NULL`, and `issued_at` / `expires_at` are `TIMESTAMPTZ NOT NULL` (migration 0006), so a row reaching `toRow` there that throws is a bug, not data; skipping it would hide the bug. The cost is accepted and is wider than that row: the whole list read dies, so no due serial is revoked on any tick until the row is repaired, while `enabled` stays true. It shows as `worker: revocation sweep failed` every ten minutes and as `duro_revocations_pending` staying above zero. The ticket's Resolution says the same. A defect in one sweep is caught by `revocationSweepLoop`'s inner `catchAllCause`, logged as `worker: revocation sweep failed` with the cause, and the next tick runs ten minutes later; the sweeper stays enabled.
- A new test in `app/lib/services/CertificateRepo.server.test.ts` stores a row, sets every nullable column to a distinct non-null value, and compares the whole `findBySerial` result with `toEqual`, because `sql<CertificateDbRow>` does not check column names.
- A new test in `app/worker/revocation-loop.test.ts` pins that: a `CertificateRepo` whose `listDueRevocations` dies on the first call logs `worker: revocation sweep failed`, the loop calls it again after ten minutes of `TestClock`, and `enabled` stays true.
- A test in `app/lib/services/CertificateRepo.server.test.ts` (added to Phase 1's files) pins the read itself on PGlite: with two due rows, one set to `issued_at = 'infinity'`, `listDueRevocations` exits with a defect (`Cause.isDie`). The loop test's comment names this case, not an unknown `revoke_state`, which the due-list WHERE excludes.

## Phases

- [x] Phase 1 — type the row and pin the sweep's answer: `app/lib/services/CertificateRepo.server.ts`, `app/lib/services/CertificateRepo.server.test.ts`, `app/worker/revocation-loop.test.ts`, `docs/programmes/follow-ups/floral-slate-certificaterepo-torow-reads-an-untyped-row.md`, `AGENTS.md`

## Verification

- `pnpm typecheck` → passes with `toRow(r: CertificateDbRow)`. Observed on 9b2febb65: exit 0 (`greenbelay quiet -- pnpm typecheck`, 50.8 s), and the commit gate's typecheck passed.
- `pnpm vitest run app/lib/services/CertificateRepo.server.test.ts app/worker/revocation-loop.test.ts app/lib/workflows/revocation-sweep.server.test.ts` → all pass, the new loop test included. Observed on 9b2febb65: 3 files, 48 tests passed, among them "a row with every column set reads back whole", "a due row issued at infinity dies the whole read" and "logs the defect, keeps the sweeper on and reads again on the next tick" (that one also 5 runs in a row, all passing).
- `grep -nE '(:|<|\bas)[[:space:]]*any\b' app/lib/services/CertificateRepo.server.ts` → no match. Observed: grep exit 1, no output.

## Decision log

- 2026-12-26 — keep the whole due-list read dying on a `toRow` defect rather than skip and log the row, because the WHERE and the NOT NULL timestamptz columns make such a row a bug, and the loop logs it on every tick; until the row is repaired, all due revocations stall. decided-by: agent (ADR-0080).
- 2026-12-26 — from the backend code review: `toRow` wraps the mapper and dies with `user_certificates row <serial> cannot be mapped: <reason>`, the original error as `cause`, on every read, so an operator can find the row to repair. Still a defect; nothing is skipped.

## Implementation review

- implementation-review (opus): round 1 approve-with-changes, Delta approve-with-changes; closing record and this log line fixed; pack refresh deliberate: worktree-task Start's own commit; loop test's `>= 2` deliberate: it pins survival, the interval is a constant. 102k+37k, 71 s.
- backend (sonnet): round 1 approve-with-changes (defect names the row: fixed), Delta approve. 71k+20k, 41 s.
- lang:typescript (sonnet): round 1 approve-with-changes (assert the RangeError cause: fixed; TestClock race: fixed), Delta approve. 69k+21k, 39 s.

<!-- panel: repos=duro-app reviewers=backend,lang:typescript body-sha=3311c1c52288 -->
