# Full reviews: Boot the embedded-db test's store in its setup hook

## Round 1

### plan-review-backend (sonnet) — approve-with-changes (20.7k, 18 s)

1. [medium] Verification never reproduces the failure: add a baseline of the unmodified test under synthetic load, expect a 30 s timeout. — accepted
2. [medium] The second boot stays under the 30 s body bound with about 2x headroom: record the body time, flag above 15 s. — accepted (folded into 1)
3. [low] Hook ordering: `dir` at describe scope, assigned before the boot, `afterAll` cleanup; CI retry re-runs only the body. — accepted (merged with typescript 1)
4. [low] Show that a hook failure surfaces as a `beforeAll` error, not a test timeout. — accepted

### plan-review-language typescript (sonnet) — approve-with-changes (18.8k, 12 s)

1. [medium] `dir` must become a describe-scope `let`, `afterAll` guarded. — accepted
2. [medium] A forced migration failure must fail loudly as a hook error. — rejected: duplicates backend 4
3. [low] CI `retry: 2` does not cover hooks; note it. — accepted
4. [low] Body still has limited headroom at extreme load. — rejected: duplicates backend 2
5. [low] Also check that dropping the INSERT fails the test. — rejected: a missing row already fails the SELECT assertion

Main session: the baseline's 3 busy loops raised to 24 (twice the 12 cores); 3 would not load the machine.

## Round 2

### plan-review-backend (sonnet) — approve-with-changes (22.7k, 8 s)

Findings 1–4 resolved. New: 5 [low] the baseline timeout is a prediction; if it passes, raise the loop count. — carried into implementation (the baseline was then run: 33.8 s timeout at load 165–272).

### plan-review-language typescript (sonnet) — approve (20.2k, 5 s)

Findings 1–5 resolved. New: [low] same as backend 5, no patch. — carried into implementation

codex: not run (ticket session, no codex review)
