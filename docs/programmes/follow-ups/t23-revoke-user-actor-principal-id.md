+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# revokeUser still records the OIDC sub as audit actor

## Question

`audit_events.actor_id` references `principals(id)`. half-built-audit S4 moved recovery, self-revoke and the admin cert revokes to the resolved principal id. `revokeUser` (`invite.server.ts`, reached through the admin-users `revokeUser` intent) still passes the admin's OIDC `sub`, so its audit insert fails the foreign key. Which events does it emit, and how do they swallow the failure?

## Look at

- `app/lib/workflows/invite.server.ts` (`revokeUser`).
- `app/lib/mutations/admin-users.ts` (`revokeUser` case: `actorSub`).
- `app/lib/governance/current-principal.server.ts` (`requirePrincipal`).

## Answer looks like

`revokeUser` takes the principal id and refuses without one, as the revokeCert paths do. A real-database test asserts the persisted `actor_id` is the principal UUID.

Filed 2026-11-28 from the duro-app inbox (half-built-audit S4).
