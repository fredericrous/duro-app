+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Admin revoke judges expiry by two clocks

## Question

Admin revoke judges expiry by the app clock, and `markRevokePending` by the database's `NOW()`. A certificate expiring between the two counts as skipped, not expired.

## Look at

- `app/lib/mutations/admin-users.ts`: `markAndRevokeAdminSerial` (`Clock.currentTimeMillis`).
- `markRevokePending` in `app/lib/services/CertificateRepo.server.ts` (`expires_at > NOW()`).

## Answer looks like

One clock decides both, or a zero-row mark re-reads the row to tell expired from skipped; or the reason the window is accepted.

## Done when

A test with a certificate expiring between the two checks answers `expired`, or the Resolution records why not.

Filed 2026-12-23 from the inbox line of 2026-12-07 (session 6c08d2ee). From t31's backend delta review.
