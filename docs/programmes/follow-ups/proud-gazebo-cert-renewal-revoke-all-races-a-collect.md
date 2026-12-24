+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# cert renewal revoke-all races a collect

## Question

A "revoke all" that runs while a renewal is being collected can miss the
successor certificate: its UPDATE cannot see the collect's uncommitted
insert, so the new certificate stays valid after the person revoked
everything. Take one per-user lock in both paths.

## Look at

- `app/lib/workflows/cert-renew-by-possession.server.ts` (`issueSuccessor`)
- `app/lib/services/CertificateRepo.server.ts` (`revokeAll`)

## Answer looks like

Both `collectRenewal` and the revoke-all path take the same per-user lock
(for example `pg_advisory_xact_lock` on the user id), with a test that runs
a revoke-all during a collect and finds the successor revoked.
