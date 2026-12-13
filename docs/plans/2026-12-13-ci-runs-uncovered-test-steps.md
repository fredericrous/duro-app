---
canonical: decisions:docs/plans/2026-12-13-ci-runs-uncovered-test-steps.md
phases: [6]
ticket: decisions:follow-ups/f184-ci-skips-different-command-steps
canonical-plan-id: p-01M9Q0JGSKQCJ2V4N5BFG3YEV7
status: done
---

Part of [CI runs uncovered test steps](https://github.com/fredericrous/decisions/blob/main/docs/plans/2026-12-13-ci-runs-uncovered-test-steps.md).

This repository's phase drops the `if: ${{ !contains(fromJSON(steps.attest.outputs.gates), '<gate>') }}`
lines greengate's tree-parity check flags: those steps run another command
than the laptop gate, so no attestation covers them.

## Code review

- duro-app: backend, platform (CI workflow `if:` lines, no code)

## Verification

Observed 2026-12-13 in the worktree, before the push:

- `greengate run tree-parity --all-files`: 1 `!` line on origin/main (release.yml:84) → 0 after.
- `git diff origin/main -- .github/workflows`: 1 deletion, 0 additions, the `if: ${{ !contains(…, 'pre-push-run-tests-js') }}`; `ci.yml`'s `Run tests` keeps its `if:`.
- `pnpm exec vitest run`: 1870 of 1871 tests pass; `app/lib/db/embedded-db.test.ts` "runs migrations against a file-backed store and persists across restarts" timed out at 30 s, again on a rerun alone (31 s), with the host at load 245–306. Main's CI run 48677804331 ran both vitest shards with this test and passed, and this change touches no code, so it is recorded as host load, not a regression.
- `git status --short` after the local runs: empty.
- Baseline: last Release run 243 s with `Run tests (shard)` skipped; CI 199 s. The `test` job sets no `timeout-minutes` (360-minute default).

## Implementation review

- implementation-review (opus): approve-with-changes; Verification recorded here and in the canonical plan, phase ticked there (50k, 43 s).
- backend (sonnet): approve-with-changes; the unread `Attestation check` step and the missing `timeout-minutes` are deliberate: the first is a Non-goal, the second predates this change; both filed as a follow-up (39k, 23 s).
- platform (sonnet): approve; same timeout note, same disposition (37k, 22 s).
