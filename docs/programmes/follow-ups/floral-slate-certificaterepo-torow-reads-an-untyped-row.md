+++
type = "task"
mode = "afk"
status = "open"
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
