# Full reviews: Presented-cert defects at error; a full-size resume button

## Round 1 (all sonnet)

- backend: approve-with-changes (22k, 21 s). 1 medium before/after height check (accepted); 2 medium name the log capture (accepted, via lang:typescript's patch); 3 low interrupt-only cause stays Warning (accepted); 4 low ui-design omission reason (accepted).
- lang:typescript: approve-with-changes (24k, 23 s). 1 medium Logger.replace capture recording `logLevel._tag` (accepted); 2 medium message must cover the CA check, add a dying ClientCaTrust test (accepted); 3 low mixed fail+die cause test (accepted); 4 low before/after height (accepted); 5 low no component test needed (no edit).
- react: approve-with-changes (20k, 22 s). 1 low only the QR path changes; screenshot on the QR path (accepted); 2 low log capture (duplicate, accepted); 3 low mixed cause (duplicate, accepted).
- ui-design: approve-with-changes (19k, 15 s). 1 medium `Mockup: none` in Preview (rejected: the `evidence:` line must stay first; the PR body carries `Mockup: none`); 2 low screenshot both paths (resolved as QR-only, the email path does not change); 3 low cite precedent (optional, no edit).

## Round 2 (resumed, delta)

- backend: approve-with-changes (26k, 7 s). All four resolved. New low: Goal wording should say the QR button grows from small (carried into implementation).
- lang:typescript: approve (26k, 5 s). All resolved.
- react: approve (22k, 4 s). All resolved.
- ui-design: approve (21k, 7 s). Resolved. New low: Behaviour's "both paths" wording reads against "only the QR path changes" (carried into implementation).

## Codex (final)

approve-with-changes. 1 medium: a CA daemon that dies after the request timed out is outside the handler, so the Error log is only for defects the handler observes (carried: behaviour unchanged for late daemons; noted in the implementation). 2 medium: assert the diagnostic cause rides in the log payload, not only the level (carried: the tests assert "bad row" and "vault client blew up" in the payload).
