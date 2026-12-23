+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# The reveal path audits a username as actor

## Question

The reveal path of cert revocation still passes the username as the `cert.revoked` `actorId`. The audit insert fails the `principals` foreign key and is only logged. Who should the actor be?

## Look at

- `app/lib/workflows/cert-revocation.server.ts`: `revokeSupersededCert` (`actorId: username`, `path: "reveal"`) and the audit emit's `catchAll`.
- t18 and t23 for how the other paths resolve a principal id.

## Answer looks like

A merged change where the reveal path records a resolved principal id, or omits `actorId` as `user.revoked` does.

## Done when

A test shows the `cert.revoked` audit row is written for a reveal-path revocation.

Filed 2026-12-23 from the inbox line of 2026-12-04 (session 0720c0cd). Named by t18 and t23, with no ticket.
