# Full reviews (reference): A fresh revoke request re-arms an abandoned revocation

All seats ran on sonnet; resumed for round 2 and again after Codex.

## backend

- Round 1 (25k, 26 s): approve-with-changes. 1 due-after-backdate in the repo test (accepted); 2 failed retry leaves no actor trace (accepted, became the audit event); 3 Retry also on rows in backoff (accepted); 4 sweep in flight during a re-arm (accepted); 5 /devices check (accepted).
- Round 2 (32k, 13 s): approve-with-changes. A log line wiring and test (medium, resolved by the Codex edit); B remove three sentences (low, not applied after round 2: carried).
- Round 3 (38k, 10 s): approve-with-changes. 1 concurrent retries can emit two re-arm events (medium, accepted as is: duplicate audit row, never a missed revoke); 2 grep for an event-type enum (low, carried: none found, free string); 3 one phase is right (low).

## lang:typescript

- Round 1 (29k, 34 s): approve-with-changes. 1 audit decision (accepted); 2 unthrottled reset (accepted, stated); 3 test preconditions (accepted); 4 `canRetry` condition (accepted); 5 backoff rows (dup); 6 expiry guard on markRevokePending (rejected: pre-existing, changes self-revoke of an expired cert).
- Round 2 (33k, 7 s): approve. Low: name the `findBySerial` read (resolved by Codex edit).
- Round 3 (38k, 9 s): approve. Low: reveal link also re-arms without an event (carried); batch test coverage (carried: implemented).

## react

- Round 1 (23k, 22 s): approve-with-changes. 1 [high] selection on a checkbox-less row (accepted: disabled stays for non-retry rows, footer test); 2 aria-label with serial (accepted); 3 reuse CertRevokeButton with a label prop (accepted); 4 outcomes after retry (accepted); 5 fr key (accepted).
- Round 2 (27k, 7 s): approve. Low: log test (resolved).
- Round 3 (33k, 9 s): approve. Low: batch test (carried: implemented); check markRevokePending reports a claim (it returns the row count).

## ui-design

- Round 1 (22k, 22 s): approve-with-changes. 1 label prop (dup react 3); 2 disabled and dimming check (accepted); 3 checkbox-less row (accepted); 4 backoff rows, no revoke_error (accepted); 5 no confirm step as a Non-goal (accepted).
- Round 2 (26k, 8 s): approve. Low: log test (resolved).
- Round 3 (30k, 6 s): approve. Low: audit UI label for the new type (carried); /devices browser check dropped (accepted: covered by the settings test).

## codex

- Final (gpt, high effort): approve-with-changes. 1 [high] the ticket asks for the audit event; a failed re-arm left no audit (accepted in narrower form: `cert.revocation_rearmed` from the three single-serial paths, whole-user paths named in Non-goals); 2 [medium, factual] the dev CertManager always succeeds, so the browser check could not show attempts 1 (accepted).
