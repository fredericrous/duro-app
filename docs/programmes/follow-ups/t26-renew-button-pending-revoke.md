+++
type = "task"
mode = "afk"
status = "closed"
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

## Resolution

gist: renew refuses a cert whose revocation is pending or failed, and /devices hides its Renew button.

`handleRenewCert` (`app/lib/mutations/settings.ts`) answers a cert for which
`isRevocationInFlight` (`app/lib/cert-status.ts`: `revoke_state` pending or
failed) holds with "A revocation was requested for this certificate, so it can’t be renewed. Add a new device instead." and issues nothing. The check runs after
the ownership and `revokedAt` check, so another user's serial still answers
"Certificate not found", and before the cooldown, so a fresh cert gets the
refusal and not a wait. On /devices such a row keeps only its revoke state
("Revoking..." or "Revocation failed. Retry?"): no Renew and no cooldown
line. A stale page that still sends a renewal sees the refusal in the claim
dialog's error state.

Why failed is refused as well: someone asked for the revocation, and the
sweep retries it, or the row offers the retry. A replacement would outlive
the revoke, because its reveal revokes only the predecessor.

Plan: [docs/plans/2026-12-05-renew-refuses-pending-revoke.md](../../plans/2026-12-05-renew-refuses-pending-revoke.md).
Tests: `settings.test.ts`, with pending and failed under email and link
delivery, refusal before the cooldown, and another user's cert;
`cert-status.test.ts`; `DevicesSection.test.tsx`. The 5 refusal tests fail
on the unguarded handler.
