---
canonical: decisions:docs/plans/2026-12-16-js-repos-take-mode-job.md
phases: [6]
ticket: decisions:rnd-ci-rollout/t05-migrate-js
canonical-plan-id: p-01M9ZQKK6TTD16VK5SBHB56BYR
status: active
---

Part of [The JS repositories take the mode job](https://github.com/fredericrous/decisions/blob/main/docs/plans/2026-12-16-js-repos-take-mode-job.md).

## Code review

- duro-app: backend, platform

## Decision log

- 2026-12-16 — `pr-image` stays on pull requests, against the canonical plan's table (which gated it off) and the letter of `ci.project-mode` ("a pull request runs no build or test step"), because its consumer is the cluster's migration check on a prod-data clone: it labels the PR `migration-check`, the cluster pulls `pr-<sha>`, and nothing on main replaces that check before prod data meets the migration. Kept only for a same-repo PR that changes a migration. Such a PR merges only after the cluster's "Migration check (prod-data clone)" result succeeds, not on `greensummit/push-gate` alone; the ticket's Resolution files the reconciliation with `ci.project-mode` as a follow-up. decided-by: agent (ADR-0080).

## Verification

PR 2 (main's status), on branch `prog/rnd-ci-rollout/t05-migrate-js-main-tests`:

- `actionlint .github/workflows/ci.yml` → only the SC2034 on `i` PR 1 already had → as expected.
- Marker blocks compared: `project mode` and `red-main labels` identical to ticket-vision's; `pull-request mode` identical to greengate's GitHub template (as in PR 1).
- Four test files run as two blob shards (`--reporter=blob --shard=1/2`, `2/2`), then `vitest run --merge-reports --reporter=default --reporter=json --outputFile=.ci/test-report.json` → both shards and the merge exit 0; the report holds 4 files and 23 tests. The whole suite is too slow on this machine to run here.
- The status step's override run on three inputs → all green: `main green`; `integration=failure`: `tests green, but not: integration`; job cancelled: `tests green, but not: this job`.
- Still to run after the push: the PR's `greensummit/push-gate` and its skipped test jobs, then main's `greensummit/main-tests` after the merge, read from the status API and recorded in the ticket's Resolution.

PR 1 (the gate):

- `actionlint .github/workflows/ci.yml` → only the pre-existing SC2034 on `i` → as expected.
- Marker blocks `project mode` and `pull-request mode` extracted and compared with greengate's `templates/ci/github/js.yaml` at origin/main → identical.
- Branch protection of `main` read through the GitHub API → not protected, so skipped jobs block nothing.
- The PR's own checks are read after the push and recorded in the ticket's Resolution, with the head SHA.

## Decision log (PR 2)

- The suite is sharded, so `main-tests` is its own job after `build-and-test`, `test`, `integration` and `coverage-gate`. It merges the shards' blob reports into the JSON report (no test re-runs) and runs only on `!cancelled()`, rnd mode, a push and `refs/heads/main`.
- A shard uploads its blob when its tests fail too (`if: ${{ !cancelled() }}`), so the failing ids reach the report. A needed job that is not `success`, or this job itself, turns a green label into failure, naming which.
- The job has `timeout-minutes: 15`, per-ref `concurrency` with `cancel-in-progress: false`, and `permissions` `contents: read`, `statuses: write`. The baseline is saved only when every needed job succeeded, so a red main never stores a green baseline. The cache actions are pinned to greengate's template sha (v4.3.0) and the POST is bounded (`--connect-timeout 10 --max-time 30`, 3 retries).
- A commit with no `main-tests` reads as replaced (a pending run superseded) or killed; main is broken when its latest commit has none once its jobs' timeouts have passed. A failed `mode` job also leaves no status.

## Implementation review

- implementation-review: approve-with-changes; the `pr-image` exception and the merge-waits-for-the-migration-check condition recorded above (1, 2); checks recorded here (3). 78k, 63 s.
- backend: approve-with-changes; exception recorded (1); curl bounds belong in the greengate template (2); fork PRs and the main-tests gap until PR 2 noted in the Resolution (3, 4). 53k, 34 s.
- platform: approve-with-changes; exception recorded (1); `DEFERRED_TO_MAIN` wording deliberate: the header comment names `pr-image` (2); checkout pin is greengate's template's (3); fork PRs noted (4). 45k, 34 s.

PR 2 (main's status):

- implementation-review: approve-with-changes, then approve; `coverage-gate` counted (1); the comment says "not cancelled" (2); red jobs beside failing tests are left to the run page (3).
- backend: approve-with-changes, then approve; the baseline is saved only when every needed job succeeded (1); a failed `mode` leaves no status, recorded (2); `coverage-gate` counted (3); same-sha re-runs noted (4).
- platform: approve-with-changes, then approve; `coverage-gate` counted (1); cache eviction reads as `no baseline` (2); `packages: read` dropped (3); failed `mode` recorded (4).
