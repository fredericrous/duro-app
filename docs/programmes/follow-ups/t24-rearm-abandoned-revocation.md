+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# No way to re-arm an abandoned revocation

## Question

A revocation abandoned at the attempt cap (`markRevokeAbandoned`) is never retried. Once Vault is fixed, an admin can only re-arm it with SQL, and the device stays trusted until it expires. `ClientCertRevocationAbandoned` now says it is stuck. Should admin get a Retry action, on the identities cert panel or in a worker command?

## Look at

- `app/lib/services/CertificateRepo.server.ts` (`markRevokeAbandoned`, `listDueRevocations`, `MAX_REVOKE_ATTEMPTS`).
- The identities cert panel in `app/routes/admin.identities.tsx`.
- The homelab rule `ClientCertRevocationAbandoned`.

## Answer looks like

A decided re-arm path, with who may trigger it, the audit event it emits and the test that a re-armed row is swept again. Or the reason SQL stays the answer.

Filed 2026-11-28 from the duro-app inbox (half-built-audit non-goal).

## Resolution

gist: a person's revoke request re-arms an abandoned revocation (the pending mark resets `revoke_attempts`), admin gets a Retry on the identities cert panel, and the re-arm is audited as `cert.revocation_rearmed`.

- **Path.** `markRevokePending` and `revokeAllForUser` set `revoke_attempts = 0`. Every caller is a person's request (admin, owner, reveal link, invite or user revoke, recovery approval); the sweeper calls neither, so the cap still bounds the automatic retries. Before this, the owner's `/devices` Retry already existed but left the count at 20, so a retry that failed again went to 21 and was never swept.
- **Who.** An admin, through a new "Retry revocation" button on an unexpired `failed` row of the identities cert panel (the existing `revokeCert` intent), and the owner, through the existing `/devices` Retry. No worker command.
- **Audit.** Admin `revokeCert`, `revokeCertsBatch` and the settings self-revoke emit `cert.revocation_rearmed` (actor = principal id, target the serial, metadata owner and path) when the row was `failed`, whatever the CA answers next. `cert.revoked` stays the completion event. The whole-user paths and the reveal link reset the count without a re-arm event.
- **Test.** `revocation-sweep.server.test.ts` "re-arming an abandoned revocation": abandon, retry with a CA still down (attempts 1, not 21 as on main), backdate, the sweeper completes it. The repo, mutation and panel tests cover the reset, the audit row and the button.
- Plan: [docs/plans/2026-12-04-rearm-abandoned-revocation.md](../../plans/2026-12-04-rearm-abandoned-revocation.md).
