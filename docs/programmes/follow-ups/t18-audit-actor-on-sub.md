+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# Audit actors recorded as display names, not `sub`

## Question

The cert-revocation work (plan 2026-11-25, Phase 1) made admin revokes
record the actor as the admin's `sub`. Older audit paths still record a
display name: recovery approve and deny pass `auth.user ?? auth.sub ??
"admin"`, and the settings mutations pass `auth.user!`. Should every
audit `actorId` be `auth.sub`, and which call sites change?

## Look at

- `app/routes/admin.recovery.tsx:47` and `:55`
  (`approveRecovery` / `denyRecovery` actor argument).
- `app/lib/mutations/settings.ts` (`auth.user!` where it reaches an audit
  event, as opposed to a username lookup that must stay `auth.user`).
- `app/lib/workflows/cert-revocation.server.ts` for the Phase 1 shape.

## Answer looks like

Each audit call site listed with its current actor and the fix (`sub`, or
kept with the reason), and the PR that aligns them, with a test asserting
`actorId` is the `sub`.

## Resolution

`audit_events.actor_id` references `principals.id`, and the OIDC `sub` lives
in `principals.external_id`, so neither the display name nor the `sub` is a
valid actor. Every audit `actorId` on these paths is the resolved principal
UUID (`requirePrincipal(auth.sub)`), resolved before any mutation; a missing
`sub` or principal answers 403 and changes nothing. Username arguments (ownership
lookups, `reviewedBy`, `auditUsername`) stay the username.

Call sites changed:

- `app/routes/admin.recovery.tsx`: approve and deny resolve the reviewer
  first (was `auth.user ?? auth.sub ?? "admin"`).
- `app/lib/workflows/recovery.server.ts`: `approveRecovery` and
  `denyRecovery` take `{ principalId, username }`; `actorId` is the
  principal id, including the nested `cert.revoked` events; `reviewedBy`
  keeps the username.
- `app/lib/mutations/settings.ts`: self-revoke resolves `auth.sub` before
  marking the revocation pending or calling Vault (was `actorId: auth.user!`).
- `app/lib/mutations/admin-users.ts`: `handleAdminUsersMutation` takes the
  admin's `sub` and resolves the principal for `revokeCert`, `revokeAllCerts`,
  `revokeCertsBatch` and `revokeAllCertsBatch` (was `auth.sub` as `actorId`).

Kept, and still wrong: the reveal path (`cert-revocation.server.ts`, path
`reveal`) passes the username as `actorId`, and `user.revoked` in
`invite.server.ts` carries no `actorId` with the `sub` in its `revokedBy`
metadata. Under the foreign key the reveal insert fails and the failure is
only logged, so those events are lost. Both sit outside this ticket's four
paths and its write scope; they need their own follow-up.
