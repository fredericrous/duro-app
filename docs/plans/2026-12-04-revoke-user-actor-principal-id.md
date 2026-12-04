---
status: done
branch: prog/follow-ups/t23-revoke-user-actor-principal-id
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t23-revoke-user-actor-principal-id
plan-id: p-01M91F6ZYB69K84KNH16XVGQNF
---

# revokeUser records the principal id as audit actor

## Review panel

1. 👉 **Decide:** none — approve if resolving the principal in the intent, before any delete, is the fix t18 already applied to the cert revokes.
2. 📍 duro-app · 1 phase · next: Phase 1. Panel: backend, lang:typescript (sonnet), codex.
3. **Changed by review:** both event types asserted, with `revoked_by` pinned to the `sub`; the 403 test spies `UserManager`; no-backfill non-goal.
4. **Verdicts:** 2 approve; 1 carried (codex: spy `CertManager` on the 403 path); words 589 → 689 (×1.17); remove 0, merge 0.

📄 Full reviews: [2026-12-04-revoke-user-actor-principal-id.reviews.md](2026-12-04-revoke-user-actor-principal-id.reviews.md)

## Picture

```
 today                          after this plan
 -----                          ---------------
 revokeUser intent (sub)        revokeUser intent (sub)
        |                              |
   (no resolve)                 requirePrincipal(sub)
        |                         none -> 403, no change
        v                              v
 revokeUser(.., sub)            revokeUser(.., {principalId,
                                               revokedBy: sub})
 user.revoked  actor NULL       user.revoked  actor = UUID
 cert.revoked  actor = sub      cert.revoked  actor = UUID
   -> FK fails, only logged
```

Today the intent passes the OIDC `sub` straight down and the cert events
are lost to the foreign key; after the plan the intent resolves the
principal first and both events name its UUID.

## Goal

`audit_events.actor_id` references `principals(id)`. `revokeUser` (`app/lib/workflows/invite.server.ts`) emits one `user.revoked` event with no `actorId` (so `actor_id` is NULL and the admin is only in `metadata.revokedBy`), then one `cert.revoked` per tracked serial through `revokeSerialForUser` with `actorId` set to the admin's OIDC `sub`. That insert fails the foreign key; `revokeSerialForUser` catches it with `Effect.catchAll` and logs `cert.revoked audit emit failed`, so every cert event of a user revoke is lost. The admin-users `revokeUser` intent resolves the principal first, as the four cert revoke intents do, and answers 403 with nothing changed when there is none; `revokeUser` records the principal UUID as the actor of both events.

## Non-goals

- `user_revocations.revoked_by` (free TEXT, no foreign key, shown in the revoked-users table and the re-invite warning) keeps the value it stores today, the admin's `sub`; changing what that column shows is a UI decision outside this ticket.
- The reveal path (`revokeSerialForUser` with `path: "reveal"`, `actorId: username`) is not touched; it is filed as its own follow-up.
- No change to `revokeInvite` or `AuditService`.
- No backfill of existing `user.revoked` rows with a NULL `actor_id`.

## Code review

- duro-app: backend, lang:typescript (no ui, ops, cli or contract profile: server workflow code and tests only, no screen, schema or published contract)

## Behaviour

- `revokeUser(username, email, actor, reason?)` takes `actor: { principalId: string; revokedBy: string }`. `user.revoked` carries `actorId: actor.principalId` and keeps `metadata.revokedBy`; each `cert.revoked` carries `actorId: actor.principalId`; `recordRevocation` gets `actor.revokedBy`.
- `revokeUser` has one production caller (the admin-users case); the other callers are in `invite.server.test.ts`.
- `handleAdminUsersMutation`'s `revokeUser` case calls `resolveActorId()` first. No principal: returns the 403 `Response` before deleting the user, the cert secret or any cert row, and records no revocation.
- With a principal: the user is revoked as today, and every audit row the revoke writes has `actor_id` equal to the principal UUID.

## Phases

- [x] Phase 1 — change the `revokeUser` signature and its two audit emits; resolve the principal in the admin-users `revokeUser` case; update the mock-based tests' calls; add a PGlite test in the existing "the audit actor is the principal id" describe that seeds a principal and a cert for a user, runs the `revokeUser` intent with `AuditServiceLive`, and asserts (with a helper selecting both event types, not the cert-only `revokedActors`) `user.revoked` and `cert.revoked` both have `actor_id` = the principal UUID, and `user_revocations.revoked_by` still equals the `sub`; extend the 403 test with the `revokeUser` intent (no audit rows, no `user_revocations` row, cert row not revoked, and a spy `UserManager` provided over the test runtime records no `deleteUser` call: `UserManagerDev.getUsers` is a snapshot taken at layer build, so it cannot show a deletion); write the ticket's Resolution: `app/lib/workflows/invite.server.ts`, `app/lib/mutations/admin-users.ts`, `app/lib/workflows/invite.server.test.ts`, `app/lib/mutations/admin-users.test.ts`, `docs/programmes/follow-ups/t23-revoke-user-actor-principal-id.md`

## Decision log

- 2026-12-04 — Pass an `actor` object rather than a bare principal id, because `user_revocations.revoked_by` still needs the display value and the two must not be confused at the call site (recovery's `{ principalId, username }` precedent).

- 2026-12-04 — The intent's principal check lives in a small `revokeUserAs` helper beside the dispatcher, because an inline `if` raised the dispatcher's cognitive complexity to 17, past the lint's 15.

## Outcome

Shipped: the `revokeUser` intent resolves the principal before any delete, and `revokeUser` records its UUID on `user.revoked` and on each `cert.revoked`. Not done: the reveal path's actor (still the username), and no backfill of old NULL-actor rows.

## Verification

- Phase 1: the new PGlite test written first, against today's code (seeded principal, its `sub` passed, so today the `sub` reaches `actorId`) → fails: `cert.revoked` row absent (FK insert failed) and `user.revoked` `actor_id` NULL → failed as expected: `expected [ { eventType: 'user.revoked', …(1) } ] to deeply equal [ …3 rows ]` (only `user.revoked`, the two `cert.revoked` lost); the 403 test failed with `expected { success: true, … } to be an instance of Response`.
- Phase 1: the same test after the change → `actor_id` of each `user.revoked` and `cert.revoked` row equals the seeded principal's id → passed: 2 `cert.revoked` and 1 `user.revoked`, all `actor_id` = the principal UUID; `revoked_by` = `oidc-sub-admin`.
- Phase 1: the 403 test with `revokeUser` and `unknown-sub` → `Response` 403; no audit rows; `user_revocations` empty; seeded cert `revokedAt` null → passed, with zero `UserManager` and `CertManager` calls (codex's carried finding, implemented as one recording proxy per service).
- Phase 1: `pnpm typecheck`, `pnpm lint`, `pnpm test` → 0 errors, all pass → typecheck 0 errors; lint 0 errors and no warning in the touched files; 180 files, 1782 tests passed.

## Implementation review

- implementation-review (opus, 49k, 53 s; delta 19k, 12 s): approve after delta; fixed: `result` renamed `revocation`, `revokeUserAs` takes a `string` (branch by `Option.match`), 403 test asserts `revokeState`.
- backend (sonnet, 33k, 21 s): approve; deliberate: the `catchAll` around audit emits stays (no longer reached by a missing principal); the reveal path is filed to the inbox.
- lang:typescript (sonnet, 41k, 21 s; delta 18k, 7 s): approve after delta; fixed: proxy ignores `then` and symbols, audit stub typed from the service; deliberate: `cert?.` as in the sibling 403 test, since `seedCerts` throws when the row is not written.
- deliberate: the dispatcher was already over greenspotter's 100-line size warning on main; this adds 3 lines, a warning, not a gate.

<!-- panel: repos=duro-app adds= reviewers=backend,lang:typescript body-sha=43dd43841a2a -->
