+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# CI Type check skips on a test gate attestation

## Question

Found 2026-12-25 in the review of #269. In `ci.yml`'s `build-and-test` job, the Type check step (`pnpm run typecheck`) is skipped when the `pre-push-run-tests-js` gate is attested. That is a test gate, so it does not name the step's own command, which `ci.skip-needs-the-same-command` (ADR-0110) asks for. In project mode `rnd` that gate is dropped, so the skip may never fire today; it could again in `maintenance`. Should the step drop its `if:`, as f184 did for the test steps?

## Look at

- `.github/workflows/ci.yml`: the `Attestation check` and `Type check` steps of `build-and-test`.
- `greengate.conf`: the declared pre-commit `typecheck` gate and `set mode rnd`.
- decisions follow-ups f184 and `docs/plans/2026-12-13-ci-runs-uncovered-test-steps.md`.

## Answer looks like

Type check always runs and the `Attestation check` step it alone reads is removed, or the skip reads a gate shown to run the identical command.
