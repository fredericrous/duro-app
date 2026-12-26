+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Cert reveal rows pass Date behind string types

## Question

`CertRevealRepo` (`expiresAt`) and the cert reveal workflow pass `timestamptz` through as `Date` behind `string` types, as `CertificateRepo` did before t21. Normalise them in their row mappers too.

## Look at

- `app/lib/services/CertRevealRepo.server.ts`: `toRow` (takes `r: any`; `createdAt`, `expiresAt`, `revealedAt` go through unchanged).
- `app/lib/workflows/cert-reveal.server.ts`: the reads of `row.expiresAt`.
- t21's `toIso` in `app/lib/services/CertificateRepo.server.ts`.

## Answer looks like

A merged change where the reveal row mapper returns ISO-8601 strings (`null` kept when unset), so the `string` types hold at run time.

## Done when

A test on the repository shows the returned timestamp fields are strings.

Filed 2026-12-23 from the inbox line of 2026-12-04 (session 0863226c). t21 left this out of its scope.

## Handoff

2026-12-26, held: relais run `run-6638a62c32246-161` ended `budget_exhausted`.

- Phase: Phase 1 of `docs/plans/2026-12-26-reveal-rows-return-iso-strings.md`. The plan panel approved it. The code is committed on this branch and is the run's `candidate-latest.patch`, unchanged. relais has not accepted it.
- Attempt 1 ran the full checks in 1351 s and failed on one criterion only: "declared test evidence, but the patch adds no test". Its test used `it.effect` inside `it.layer`, which that check did not count.
- Attempt 2 rewrote the test as a plain `it(...)`. The run's wall clock ran out during `pnpm run test`, on a host with a load of 15 to 60. `relais.toml` sets `max_wall_seconds = 1200`.
- Checked by hand on the candidate: the reveal, certificate, workflow and settings test files pass (140 tests), `pnpm typecheck` exits 0, and the new test fails against `origin/main`'s mapper ("expected 2026-12-26T15:23:06.985Z to be '2026-12-26T15:23:06.985Z'").
- Next: run relais with `"kind": "verify"` and `"candidate": {"run": "run-6638a62c32246-161"}` when the host is quiet. Once accepted, tick Phase 1, record the observed results in the plan, write the Resolution, run the implementation review with the backend and lang:typescript profiles, push and merge.
