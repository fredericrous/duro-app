+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# cert.$revealToken test flakes under load

## Question

`app/routes/cert.$revealToken.test.tsx` "forgets the kept password once the
link is consumed" failed once in a full run at a load average near 50 and
passed 48 of 48 alone. Is it a timing assumption in the test?

## Look at

- `app/routes/cert.$revealToken.test.tsx` and the route it drives.
- The t24 plan's Verification, the rebased tree 02eee5415f45 entry.

## Answer looks like

The cause named and the test made deterministic, with a stress loop that
passed. Or the reason it cannot be reproduced.

Filed 2026-12-06 from the t24 verification.
