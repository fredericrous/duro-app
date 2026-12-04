+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# The /devices renew button renews a cert being revoked

## Question

`handleRenewCert` (`app/lib/mutations/settings.ts`) refuses a cert only on
`revokedAt`. `markRevokePending` (`app/lib/data/CertificateRepo.server.ts`)
sets `revoke_state = 'pending'` and leaves `revoked_at` null, so a cert whose
revocation is pending or failed can still be renewed from /devices. Should the
renew path also refuse a non-null `revoke_state`, and what does the user see?

## Look at

- `handleRenewCert` in `app/lib/mutations/settings.ts` and its tests.
- `markRevokePending`, `listDueRevocations` in `app/lib/data/CertificateRepo.server.ts`.
- The t20 Resolution ([t20](t20-renew-expired-cert.md)), check 1.

## Answer looks like

`handleRenewCert` refuses a cert with `revoke_state` pending or failed, with a
vitest case for each, and the /devices copy for the refusal. Or the reason a
pending revocation should still be renewable.

Filed 2026-12-04 from the t20 report (PR #211).
