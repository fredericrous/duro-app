# Full reviews: revokeUser records the principal id as audit actor

## plan-review-backend (sonnet)

- Round 1, approve-with-changes (19.6k tokens, 26 s): 1 low, Code review gives no reason for left-out profiles (accepted); 2 medium, state the one production caller (accepted); 3 medium, post-deploy query as a pending Verification row (rejected: only pre-push observations are recorded; the PGlite test asserts the same rows); 4 low, no-backfill non-goal (accepted).
- Round 2, approve (22.5k tokens, 6 s): all resolved, no new finding.

## plan-review-language, typescript (sonnet)

- Round 1, approve-with-changes (29.4k tokens, 47 s): 1 medium, the PGlite helper reads only `cert.revoked`; assert both event types and `revoked_by` (accepted); 2 medium, prove the 403 path skips `deleteUser` (accepted, as a spy `UserManager`: `UserManagerDev.getUsers` is a snapshot); 3 low, failing-first reason (accepted); 4 low, callers (no edit, covered).
- Round 2, approve (32.5k tokens, 6 s): all resolved; note that the spy layer is provided over `testRunEffect`'s layer like `AuditServiceLive`.

## codex (high effort)

- approve-with-changes: 1 medium, the 403 test should also record zero `CertManager.deleteCertByUsername` and `revokeCert` calls. Carried into implementation (medium after round 2, no body edit).
