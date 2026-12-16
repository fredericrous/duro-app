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

PR 2 (main's status) is on branch `prog/rnd-ci-rollout/t05-migrate-js-main-tests`; its results follow PR 1's.

PR 1 (the gate):

- `actionlint .github/workflows/ci.yml` → only the pre-existing SC2034 on `i` → as expected.
- Marker blocks `project mode` and `pull-request mode` extracted and compared with greengate's `templates/ci/github/js.yaml` at origin/main → identical.
- Branch protection of `main` read through the GitHub API → not protected, so skipped jobs block nothing.
- The PR's own checks are read after the push and recorded in the ticket's Resolution, with the head SHA.

## Implementation review

- implementation-review: approve-with-changes; the `pr-image` exception and the merge-waits-for-the-migration-check condition recorded above (1, 2); checks recorded here (3). 78k, 63 s.
- backend: approve-with-changes; exception recorded (1); curl bounds belong in the greengate template (2); fork PRs and the main-tests gap until PR 2 noted in the Resolution (3, 4). 53k, 34 s.
- platform: approve-with-changes; exception recorded (1); `DEFERRED_TO_MAIN` wording deliberate: the header comment names `pr-image` (2); checkout pin is greengate's template's (3); fork PRs noted (4). 45k, 34 s.
