+++
type = "task"
mode = "afk"
status = "closed"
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

## Resolution

gist: `revokeUser` takes `{ principalId, revokedBy }`, both its audit events name the principal UUID, and the admin-users intent answers 403 with nothing changed when the `sub` has no principal.

What it emitted before: one `user.revoked` with no `actorId` (so `actor_id` was NULL, and the admin's `sub` was only in `metadata.revokedBy`), then one `cert.revoked` per tracked serial through `revokeSerialForUser` with `actorId` set to the `sub`. Each `cert.revoked` insert failed the foreign key; `revokeSerialForUser` wraps the emit in `Effect.catchAll` and logs `cert.revoked audit emit failed`, so the events were lost and the revoke still answered success.

Now:

- `app/lib/mutations/admin-users.ts`: the `revokeUser` intent resolves the principal (`requirePrincipal(actorSub)`) before calling the workflow; no principal answers 403 and deletes no user, cert secret or cert row.
- `app/lib/workflows/invite.server.ts`: `revokeUser(username, email, { principalId, revokedBy }, reason?)`. `user.revoked` and every `cert.revoked` carry `actorId: principalId`. `user_revocations.revoked_by` keeps the `sub` it stored before.
- `app/lib/mutations/admin-users.test.ts` (PGlite): a revoke of a user with two certs persists one `user.revoked` and two `cert.revoked` rows whose `actor_id` is the principal UUID, and `revoked_by` is the `sub`. An unknown `sub` gets 403 with no `UserManager` or `CertManager` call, no audit row, no revocation row and the cert unrevoked. Both tests failed on the old code.

Still open, outside this ticket: the reveal path (`cert-revocation.server.ts`, path `reveal`) passes the username as `actorId`, so its `cert.revoked` insert still fails the foreign key (t18 named it; no ticket yet). Existing `user.revoked` rows keep their NULL actor (no backfill).

Plan: [docs/plans/2026-12-04-revoke-user-actor-principal-id.md](../../plans/2026-12-04-revoke-user-actor-principal-id.md).
