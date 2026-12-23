+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Batch revoke toast promises retries that never come

## Question

The batch revoke toast says failed certificates "will be retried", even for abandoned ones (a permanent CA refusal), because the outcomes collapse to `_tag`.

## Look at

- `app/lib/mutations/admin-users.ts`: the `revokeCertsBatch` and `revokeAllCertsBatch` tallies; `revokeCertResult` already tells the two apart for one serial.
- `certsRevokedWithFailures` in `app/locales/en/translation.json` and `app/locales/fr/translation.json`.

## Answer looks like

The batch result counts abandoned failures apart, and the toast says they are not retried.

## Done when

A test with an abandoned outcome in a batch shows a toast that promises no retry for it.

Filed 2026-12-23 from the inbox line of 2026-12-07 (session 6c08d2ee). From t31's Non-goals.
