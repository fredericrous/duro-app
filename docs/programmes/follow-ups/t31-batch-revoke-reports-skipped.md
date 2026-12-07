+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# A batch revoke does not say which serials it skipped

## Question

`revokeCertsBatch` (`app/lib/mutations/admin-users.ts`) skips expired and
non-active serials silently: the toast counts only what it revoked. Should the
answer carry the expired and skipped counts, and how does the panel say them?

## Look at

- `revokeCertsBatch` and `AdminUsersResult` in `app/lib/mutations/admin-users.ts`.
- The bulk toast in `app/components/admin/useIdentityRevocation.ts`.

## Answer looks like

The batch answer names revoked, expired and skipped counts, with a mutation
test for a mixed batch and en/fr copy. Or the reason the count is enough.

Filed 2026-12-06 from the t24 backend review (deferred low).

## Resolution

gist: the `revokeCertsBatch` answer carries `expired` and `skipped` counts beside `count` and `failed`, and the identities toast says them (en/fr) as a warning (PR #233).

- Counts, not serials. The revoke-all answers are unchanged: nobody ticked their rows one by one.
- Tests: a mixed batch, an all-skipped batch and a duplicate serial in `app/lib/mutations/admin-users.test.ts`; the toast variants in `app/lib/identities.test.ts`.
- Plan: [docs/plans/2026-12-06-batch-revoke-reports-skipped.md](../../plans/2026-12-06-batch-revoke-reports-skipped.md).
