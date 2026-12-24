# Full reviews: Admin revoke expiry by one clock

## Round 1

- backend (sonnet, 43k tokens, 53 s): approve-with-changes.
  1. [medium] The revoked-in-between test cannot fail on `origin/main`; Verification must state each expected result. Accepted.
  2. [low] Re-read only when the first read found an unrevoked row. Accepted.
  3. [low] "The database's clock decides whenever it disagrees" is false while the pre-check stays. Rejected: superseded by lang:typescript 1.
- lang:typescript (sonnet, 39k tokens, 65 s): approve-with-changes.
  1. [medium] With the re-read, the app-clock pre-check is redundant; drop it and the `Clock` import so one clock decides. Accepted.
  2. [low] The revoked-in-between test passes on main too. Accepted (merged with backend 1).

## Round 2

- backend (48k tokens, 20 s): approve-with-changes. 1–3 resolved. 4 [low] Verification lacks the expected result of the app-expired, database-unexpired case: carried into implementation (the test exists in Phase 1; recorded in Verification at the close).
- lang:typescript (40k tokens, 9 s): approve. 1–2 resolved, no new findings.

Codex: ⚠ usage limit (until 2026-12-26), not relaunched.
