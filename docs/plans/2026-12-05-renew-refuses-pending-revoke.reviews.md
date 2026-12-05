# Full reviews: Renew refuses a cert whose revocation is pending

Plan: [2026-12-05-renew-refuses-pending-revoke.md](2026-12-05-renew-refuses-pending-revoke.md)

## Full reviews (reference)

### Round 1 (body 478d15c79739, 698 words)

- **backend** (sonnet), approve-with-changes, 21k tokens, 19 s.
  1. medium: the verify step accepted either pending or failed. Accepted: the exact state is now asserted.
  2. low: `isRevocationInFlight` had no unit test. Accepted.
  3. low: log an info line on refusal. Rejected: only a stale page reaches it, so the line is noise.
  4. low: the renew read/issue race was not stated as a non-goal. Accepted.
- **lang:typescript** (sonnet), approve-with-changes, 27k tokens, 31 s.
  1. medium: the component test named the unexported `DeviceRow`. Accepted: it now drives `DevicesSection` through `renderRoute`.
  2. low: a refusal test on a fresh cert pins refusal before the cooldown. Accepted.
  3. low: an abandoned failure is not retried by the sweep. Accepted: the wording is fixed.
  4. low: a note that a completed revoke stays "not found". Accepted.
- **react** (sonnet), approve-with-changes, 23k tokens, 25 s.
  1. medium: the plan said Renew errors show in the row toast, but they show only in the claim dialog. Accepted.
  2. low: what a stale-page user sees. No edit was asked.
  3. low: query by role. Covered by lang:typescript 1.
  4. low: avoid two copies of the state check. Accepted.
- **ui-design** (sonnet), approve-with-changes, 20k tokens, 20 s.
  1. medium: Retry revoke becomes a failed row's only button, and alignment needs checking. Accepted.
  2. medium: no cue for why Renew is gone. Accepted as a decision: no extra note.
  3. low: assert the cooldown line too. Covered by lang:typescript 1.

### Round 2 (body 9fe636f9ebe1, 949 words)

- **backend**: approve, 28k tokens, 10 s. New low finding: the handler bullet should name `isRevocationInFlight`, not `certStatus`. Carried into implementation.
- **lang:typescript**: approve, 31k tokens, 6 s.
- **react**: approve, 26k tokens, 6 s. Its low note on the completed state needed no change.
- **ui-design**: approve, 24k tokens, 4 s.

### Codex (final review)

approve-with-changes.

1. medium: the Goal's "the renewal saves nothing" and the race non-goal suggest that a reveal also kills the replacement. It does not: `cert-reveal.server.ts:125` revokes only the predecessor. Carried into implementation and corrected in the Decision log.
2. medium: an unchanged cert count does not prove nothing was issued, because issuance comes before persistence. The /devices path asks for link delivery. Carried into implementation: the tests cover link delivery and assert that nothing was issued.
