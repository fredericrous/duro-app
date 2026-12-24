+++
type = "task"
mode = "afk"
status = "closed"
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

## Resolution

gist: admin revoke judges expiry by one clock, the database's: a refused mark on a row still unrevoked answers `expired`.

`markAndRevokeAdminSerial` (`app/lib/mutations/admin-users.ts`) no longer reads
the app clock. `markRevokePending` is the one judge: when it marks no row and
the first read found the row unrevoked, a re-read tells an expired row (still
unrevoked, so `expires_at <= NOW()`) from one revoked in between (`skipped`).
Tests in `app/lib/mutations/admin-users.test.ts` give the mock database a clock
ahead of the app's: a certificate a minute from expiry by the app's clock answers
`expired` on `revokeCert` and counts as `expired` in `revokeCertsBatch`, with no
re-arm audit; both fail on the earlier code. The owner path
(`app/lib/mutations/settings.ts`) keeps the same window, answering `notFound`:
left for a follow-up. Plan: `docs/plans/2026-12-24-admin-revoke-expiry-one-clock.md`.
