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

2026-12-26, held: relais run `run-6638a62c32246-161` ended `budget_exhausted`. This branch is pushed held: no pull request, nothing merged.

- Phase: Phase 1 of `docs/plans/2026-12-26-reveal-rows-return-iso-strings.md`. The plan panel approved it, and the code is committed here. relais has not accepted it.
- Attempt 1's checks took 1351 s and it failed on one criterion only: "declared test evidence, but the patch adds no test". Its test used `it.effect` inside `it.layer`, which that check did not count.
- Attempt 2 rewrote the test as a plain `it(...)`. The run stopped on its wall clock 892 s into the second verification, on a host with a load of 15 to 60.
- The code review asked for attempt 1's test back: the plain form builds the database inside the test's own 30 s timeout. The code on this branch is therefore the run's `candidate-1.patch`.
- Next, when the host is quiet: run relais with `"kind": "verify"` and `"candidate": {"run": "run-6638a62c32246-161", "index": 1}`, its acceptance written as plain strings that the checks settle, not as `test` evidence. Once accepted, tick Phase 1, close the plan, write the Resolution, re-run any review the new tree needs, open the pull request and merge.
