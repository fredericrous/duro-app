+++
type = "task"
mode = "afk"
status = "open"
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
