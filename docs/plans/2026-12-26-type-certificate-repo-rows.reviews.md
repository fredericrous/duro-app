# Full reviews: Type the CertificateRepo rows

## Round 1

- backend (sonnet), approve-with-changes, 42k, 54 s. 1 [high] the die stalls every due revocation on every tick until the row is repaired: accepted. 2 [medium] `sql<CertificateDbRow>` is unchecked, add a full-row round-trip test: accepted. 3 [low] widen the `any` grep: accepted.
- lang:typescript (sonnet), approve-with-changes, 46k, 62 s. 1 [medium] pin the live read with a PGlite due row at `issued_at = 'infinity'`, fix the loop-test comment: accepted. 2 [medium] state the stall cost: rejected as a duplicate of backend#1. 3 [low] say the type argument is an unchecked assertion: accepted.

## Round 2

- backend (sonnet), approve, 52k, 14 s: findings 1-3 resolved, none new.
- lang:typescript (sonnet), approve, 54k, 12 s: findings 1-3 resolved; 1 [low] test comment "the one value" should read "one value" (`-infinity` and far-future years also pass the WHERE): fixed in code.

codex: not run (a programme ticket session; Codex is optional).
