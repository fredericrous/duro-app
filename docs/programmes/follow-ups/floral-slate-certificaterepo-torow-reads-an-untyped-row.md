+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# CertificateRepo toRow reads an untyped row

## Question

`CertificateRepo`'s `toRow` takes `r: any`. Type the row (timestamps `Date | string`) so `toIso` is checked, and find out how the revocation-due worker handles a `toRow` defect: one bad row dies the whole list read.

## Look at

- `app/lib/services/CertificateRepo.server.ts`: `toRow`, `toIso`, `toRevokeState` (throws on an unknown value), `listDueRevocations`.
- `app/lib/workflows/revocation-sweep.server.ts`: the `listDueRevocations` call.

## Answer looks like

A typed row for `toRow`, and a stated answer for one bad row in the due list: either it is skipped and logged, or the reason the whole read may die stays.

## Done when

`toRow` has no `any`, and a test or the Resolution says what the sweep does with one bad row.

Filed 2026-12-23 from the inbox line of 2026-12-04 (session 0863226c).

## Resolution

gist: `toRow` reads a typed `CertificateDbRow`; one bad row in the due list dies the whole sweep read, by decision, and the loop logs it every tick.

- `CertificateRepo.server.ts` declares `CertificateDbRow` (timestamps `Date | string`, `revokeState` `string | null`), every `SELECT * FROM user_certificates` is `sql<CertificateDbRow>`, and `toRow` takes it: no `any` left. The type argument is an unchecked assertion, so a new full-row `toEqual` test on PGlite covers the column names.
- One bad row: decided-by: agent (ADR-0080). `listDueRevocations` keeps dying as a whole. Its WHERE admits only `pending`/`failed` unrevoked unexpired rows and the timestamps are `TIMESTAMPTZ NOT NULL`, so a row `toRow` cannot map is a bug, and skipping it would hide the bug. The accepted cost: the read dies on every ten-minute tick until the row is repaired, so no due serial is revoked meanwhile, while the sweeper stays enabled; it shows as `worker: revocation sweep failed`, logged with a cause that names the row (`user_certificates row <serial> cannot be mapped: …`), and as `duro_revocations_pending` staying above zero.
- Tests: `CertificateRepo.server.test.ts` "a due row issued at infinity dies the whole read"; `revocation-loop.test.ts` "logs the defect, keeps the sweeper on and reads again on the next tick".
- Plan: `docs/plans/2026-12-26-type-certificate-repo-rows.md`.
