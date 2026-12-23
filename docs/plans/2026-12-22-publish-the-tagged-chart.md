---
status: done
branch: prog/follow-ups/t54-chart-published-from-main-not-tag
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t54-chart-published-from-main-not-tag
plan-id: p-01MAFY2FB7E8D2169YDCASMMCK
---

# Publish the tagged chart

## Review panel

👉 **Decide:** none: approve if replacing the whole chart directory from the release tag is enough.
📍 duro-app · 1 phase · next: Phase 1. Panel: backend, platform (sonnet), codex.
**Changed by review:** checkout log and `0.0.0` dispatch prove the source; exact `Chart.yaml` comparison; rollback stated.
**Verdicts:** 2 approve, codex approve-with-changes; 1 carried; words 611 → 745 (×1.22); remove 0, merge 0.
📄 Full reviews: [reviews](2026-12-22-publish-the-tagged-chart.reviews.md)

## Picture

```
 today                            after this plan
 -----                            ---------------
 main ---cp *---> charts repo     tag vX --replace--> charts repo
   |               |                                    |
   `- later        `- old templates                     `- the files
      commits too     stay                                 at the tag
```

A chart used to be copied from `main` over the previous one; after this plan it replaces the previous one with the files at its release tag.

## Goal

The Helm chart published as version X holds the files of `chart/duro-app` at the tag `vX`, and nothing else. Today `update-helm-chart.yaml` takes them from `main`, where a later chart change ships under the earlier version, and `cp source/* dest/` neither deletes a removed template nor copies a dotfile.

## Approach

`release.yml` keeps dispatching the workflow without a ref: the workflow file then comes from `main` and only the source checkout names the tag. The version bump on `main` after the tag does not matter, since the workflow sets `version` and `appVersion` itself.

- Source checkout: `ref: refs/tags/v${{ inputs.version }}`. The full ref cannot resolve to a branch, and a version with no tag fails there, before anything is written to the charts repository.
- Sync step: `rm -rf "${CHART_DIR}"`, then `cp -R "source/chart/${CHART_NAME}" "${CHART_DIR}"`. Copying the directory itself takes dotfiles. The step runs under `bash -e`, and a failed copy stops the job before the pull request step.

Rejected: `rsync -a --delete`. Its default comparison is size and modification time, and both checkouts are written within the same seconds, so a same-size edit could be skipped. Rejected: dispatching with `--ref <tag>`, which would run the tag's old copy of the workflow.

## Phases

- [x] Phase 1: the two edits in `.github/workflows/update-helm-chart.yaml`; Resolution and `status = "closed"` in `docs/programmes/follow-ups/t54-chart-published-from-main-not-tag.md`

## Behaviour

A release publishes its own chart. A manual dispatch for a version without a tag now fails at the checkout. Re-running an old version opens an auto-merged charts pull request that puts charts `main` and its README row back to that version, templates added since removed.

Rollback: revert the merge commit here. A wrong chart already merged into `fredericrous/charts` is fixed forward with a new patch version.

## After the merge

The ticket is done when the next published chart matches its tag, so this session cuts the patch release `v1.73.6` from `main` (it ships t52's migration lock, already merged) and compares `packages/duro-app-1.73.6.tgz` in `fredericrous/charts` with the tag: the same files with the same content, and a `Chart.yaml` whose fields (compared as sorted YAML, since `helm package` rewrites it) differ only in `version` and `appVersion`. `main` and the tag hold the same chart at that moment, so two more checks show where the files came from: the run's source checkout logs `refs/tags/v1.73.6` and that tag's commit, and a dispatch for `0.0.0`, which has no tag, fails at the source checkout and opens nothing in `fredericrous/charts`. The results go in a comment on the pull request. If one fails, a follow-up pull request reopens the ticket and the fix ships under the next version. Publishing deploys nothing: the homelab HelmRelease pins an exact `version`, changed by hand in a pull request. t51 keeps its own target, 1.73.5.

## Non-goals

- `fredericrous/charts`: its `helm-release.yaml` packages its own `main` instead of its `duro-app-vX` tag. That is the same kind of gap; the Resolution says so and the session reports it as a follow-up.
- Pre-release tags, which the charts repository's branch pattern already refuses.

## Code review

- duro-app: platform (backend left out: no application code)

## Verification

| check                                                                                                                                                                                        | expected                                                | observed                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------- |
| the sync step's `run` text, extracted from the workflow with `yq`, on a fixture: tagged chart with a `.helmignore` and an edited template; destination with the old template and a stale one | destination equals the tagged chart, `diff -r` is empty | exit 0, `diff -r` empty                           |
| the old step on the same fixture                                                                                                                                                             | the stale template stays and `.helmignore` is missing   | exit 0; `stale.yaml` stays, `.helmignore` missing |
| the same step with no source chart                                                                                                                                                           | exit code is not 0                                      | `cp: cannot stat`, exit 1                         |
| the step on the real charts repository with the chart at `v1.73.5`, then the version edit                                                                                                    | `git status` is empty: 1.73.5 already matches           | `git status` empty                                |
| `actionlint` on the workflow                                                                                                                                                                 | no new finding                                          | 5 findings before, the same 5 after               |

## Decision log

- 2026-12-22: cut `v1.73.6` as the proof, because the ticket's "Done when" names the next published chart. decided-by: agent (ADR-0080).

## Outcome

The chart workflow takes the chart at the release tag and replaces the published directory with it. `fredericrous/charts` still packages its own `main`; the ticket's Resolution says so.

## Implementation review

- implementation-review: approve, no finding (opus, 74k, 31 s). It asked whether 1.73.1 to 1.73.4 were compared too: they were, with `diff -rq` against their tags.
- platform: approve, no finding (sonnet, 52k, 33 s).

<!-- panel: repos=duro-app reviewers=backend,platform,codex body-sha=27726c9a9309 -->
