# Full reviews: CertificateRepo hands out dates as ISO strings

## Round 1

- **backend** (sonnet, 28k, 26 s): approve-with-changes. #1 low, update test fixtures that build cert dates as `Date`: accepted. #2 low, say what `toIso` does with an invalid date (proposed `CertificateRepoError`): rejected, a throw in `Effect.map` is a defect, which lang #1 states. #3 low, make the typecheck line observable: accepted, merged with lang #2.
- **lang:typescript** (sonnet, 26k, 27 s): approve-with-changes. #1 medium, `toIso` input and failure mode: accepted. #2 medium, presented-cert stubs and the real-input proof: accepted, merged with backend #3. #3 low, `revokedAt` set by `NOW()` asserted by round-trip: accepted. #4 low, millisecond truncation in the Decision log: accepted. #5 low, type `toRow`'s argument: rejected, optional; the repo test pins the runtime shape.

## Round 2

- **backend** (sonnet, 31k, 8 s): approve. All three resolved; withdrew #2.
- **lang:typescript** (sonnet, 28k, 6 s): approve. Low residual carried into implementation: the merged Verification line should also name `pnpm test` with the presented-cert tests, and say no non-test consumer changes.

- **codex** (high): approve, no findings; notes presented-cert.server.test.ts:70 already drives a known revocation instant through the real repo.
