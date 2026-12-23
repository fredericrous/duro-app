+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# A batch revoke can revoke one serial twice

## Question

`revokeCertsBatch` can revoke a serial named twice in one batch: the pending mark claims on `revoked_at IS NULL` only. Make the claim exclusive.

## Look at

- `app/lib/mutations/admin-users.ts`: the `revokeCertsBatch` case and its `holds-until` comment.
- `markRevokePending` in `app/lib/services/CertificateRepo.server.ts`.

## Answer looks like

An exclusive claim (or a de-duplicated batch with the claim's reason stated), and the `holds-until` comment removed.

## Done when

A test sends one serial twice and sees one revoke call and one count.

Filed 2026-12-23 from the inbox line of 2026-12-07 (session 6c08d2ee). From t31's Non-goals.
