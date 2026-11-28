+++
type = "task"
mode = "afk"
status = "open"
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
