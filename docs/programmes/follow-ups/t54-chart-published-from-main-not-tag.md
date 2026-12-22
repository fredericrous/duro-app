+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# The published chart can differ from its release tag

## Question

`release.yml` dispatches `update-helm-chart.yaml` without a ref, so its
"Checkout source repository" step takes `main`, not the release tag: a chart
change merged after the tag ships under the tag's version. Its sync step is
`cp -rv source/chart/duro-app/*`, which never removes a file: a template
deleted here stays in `fredericrous/charts` and keeps being published. How
should the workflow publish exactly the tagged chart?

## Look at

- `.github/workflows/update-helm-chart.yaml`: the source checkout and the
  "Sync chart from source to charts repo" step.
- `.github/workflows/release.yml`: "Bump Chart.yaml in source repo" commits
  the version to `main` after the tag, so `Chart.yaml` at the tag holds the
  previous version. The chart workflow sets `version` and `appVersion` itself.
- `helm-release.yaml` in `fredericrous/charts`, which packages that
  repository's own checkout.

## Answer looks like

A merged fix: the source checkout uses `v<version>`, and the sync deletes
files the tagged chart does not have (dotfiles such as `.helmignore`
included). If the charts repository's workflow has the same gap between its
tag and what it packages, say so in the Resolution.

## Done when

A run of the sync step on a fixture removes a stale template and copies the
tag's content, and the next published chart matches `chart/duro-app` at its
tag, apart from the two versions in `Chart.yaml`.

Filed 2026-12-22 from t51's leftovers. The 1.73.5 chart was compared by hand
and matches its tag.

## Resolution

`update-helm-chart.yaml` now checks out `refs/tags/v<version>` as its source,
so a chart change merged after the tag waits for the next version, and a
version with no tag fails before the charts repository is touched. The sync
step replaces `charts/duro-app` as a whole, so a deleted file goes and a
dotfile comes along. Run on a fixture, the step removes a stale template and
copies the tag's content; the old step kept the template and dropped
`.helmignore`. The chart submitted to `fredericrous/charts` is what this
fixes.

`fredericrous/charts` has the same gap: the release job of its
`helm-release.yaml` checks out `ref: main`, not the `duro-app-v<version>` tag
it was started for. A chart edited on that `main` between the tag and the job,
without a version change, would ship under that tag's version. Not fixed here.

The published 1.73.1 to 1.73.5 charts match their tags apart from
`Chart.yaml`. The plan is
`docs/plans/2026-12-22-publish-the-tagged-chart.md`; the check of the first
chart published this way, 1.73.6, is a comment on this ticket's pull request.

gist: the chart workflow publishes the chart at the release tag and drops files the tag does not have
