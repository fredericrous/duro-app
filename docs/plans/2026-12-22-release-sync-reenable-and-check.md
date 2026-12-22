---
status: in-progress
branch: prog/follow-ups/t51-release-sync-marker-and-check
repos: [duro-app, homelab]
adrs: []
ticket: duro-app:follow-ups/t51-release-sync-marker-and-check
plan-id: p-01MAF3V0R7HBSHZDMW8Y0S1X2W
---

# Release the sync re-enable fix and check it in production

## Review panel

👉 **Decide:** none; the person approved the programme.
📍 2 repos · 3 phases · next: Phase 1. Panel: backend, platform (sonnet), codex.
**Changed by review:** 0042 race recovery on web; OCI chart checks; published chart compared with the tag.
**Verdicts:** 6 approve-with-changes, 1 approve; 1 carried; words 544 → ~880 (fixes of wrong or unverifiable steps).

## Picture

```
 tag v1.73.5 --> release.yml --> image 1.73.5 --> charts PR --> OCI chart
   --> pulled from the mirror = chart/duro-app at the tag?
 homelab pin 1.73.4 -> 1.73.5 --> Flux --> web + worker 1.73.5
   --> migration 0042 --> first sync (+60 s) --> read-only checks
```

The release publishes an image and a chart, homelab pins it, and the checks
read production after the first sync.

## Goal

Production runs the release that contains #273 (merge `fde21020`, app sync
re-enables what it disabled). The ticket's Resolution names the release,
records its three checks and lists the apps that stay disabled.

## Non-goals

- No app is enabled, disabled or deleted in production, by SQL or by the UI.
- No code change in duro-app. The migration runner race is ticket t52's.

## Code review

- duro-app: none — markdown only
- homelab: platform (other proposed profiles left out: the diff is one `version:` line)

## Baseline (read-only, taken before the release)

- `duro` HelmRelease and both deployments: 1.73.4.
- `_migrations` max id: 41.
- `enabled = false` with `last_synced_at` set: ddns-updater, garage-webui,
  gitea, n8n, openclaw.

## Phases

- [x] Phase 1: tag and publish, with `.github/workflows/release.yml`
  - Tag `v1.73.5` on the current `origin/main` commit, which must contain
    `fde21020`; record its SHA and `git log v1.73.4..<sha>` in the
    Resolution, and stop if it holds unexpected code changes (t52's migration
    runner work among them). Push it with `amont land --tag v1.73.5`. The workflow builds
    the image and bumps the chart version.
  - Verify before Phase 2: the release run's `conclusion` is `success`; the
    image `ghcr.io/fredericrous/duro-app:1.73.5` exists; the
    `fredericrous/charts` PR for 1.73.5 is **merged** (its auto-merge step is
    `continue-on-error`, so merge it on green checks if it is still open);
    the charts repo's `helm-release.yaml` run for 1.73.5 succeeded (it pushes the OCI chart Flux pulls).
  - Compare the published chart with the tagged source, since the chart
    workflows check out `main` on their own. In a fresh temporary directory,
    run `helm pull oci://192.168.1.43:5000/ghcr.io/fredericrous/charts/duro-app --version 1.73.5 --plain-http --untar`,
    and extract `git archive <tagged sha> chart/duro-app` beside it.
    `diff -r --exclude=Chart.yaml` of the two chart trees must be empty.
    `yq -o=json 'del(.version, .appVersion)' Chart.yaml | jq -S .` must give
    the same output on both (`helm package` rewrites the file), and the pulled
    `version` and `appVersion` must both be 1.73.5. Record the result. On a
    difference, leave the homelab pin at 1.73.4, fix the cause and release the
    next patch version; never re-push 1.73.5.
- [ ] Phase 2: deploy, in `kubernetes/homelab/apps/duro/helm-release.yaml`
  - Just before the merge, repeat the baseline's disabled-rows query.
  - In a homelab worktree from `origin/main`, change only `version:` to
    `1.73.5`. Forgejo PR, merged on green. Before merging, run
    `helm show chart oci://192.168.1.43:5000/ghcr.io/fredericrous/charts/duro-app --version 1.73.5 --plain-http`
    and stop if it does not return 1.73.5. The source is OCI, so there is no
    index to reconcile; if the HelmChart is not Ready after the merge, find it
    with `flux get sources chart -A` and reconcile that chart.
  - Wait for Flux: the HelmRelease is Ready on `duro-app@1.73.5`, both
    `duro` and `duro-worker` run image `1.73.5`, the old worker pod is gone.
  - Web and worker may apply 0042 at once; record what happens in the
    Resolution as evidence for t52. The losing worker exits and restarts once.
    The losing web pod does not exit: it stays not-Ready (503 on
    `/health/ready`, possibly with no `FAILED` log line) past the 10 min Helm
    timeout. In that case, once `_migrations` holds 42, delete that new web pod
    before the timeout; the old pod keeps serving. If Helm rolls back first and
    42 is recorded, let the remediation retry finish. A crash loop, or a
    rollback for another cause or after the retries, stops the phase: diagnose,
    and revert the pin to 1.73.4 if production is down.
    The 0042 trigger makes the old release's writes safe after a rollback.
- [ ] Phase 3: check and record, in
      `docs/programmes/follow-ups/t51-release-sync-marker-and-check.md`
  - Marker: `applications.disabled_by_sync` exists, `_migrations` holds id
    42, and the trigger `applications_disabled_by_sync` exists.
  - Sync: a listed app's `last_synced_at` is later than both the new
    worker's start and the old worker's termination (note the time the old pod
    is seen gone). The first full sync runs 60 s after start; if the old worker
    was still running then, wait for the next forced sync (up to 60 min)
    before calling this check failed.
  - Logs: `kubectl logs` of the new worker shows `access backfill done`
    (logged at every start, so it proves Effect logs reach stdout), and,
    after the first sync, no `app sync failed` and no
    `refusing to disable` (a refused disable returns success).
  - Rows: the ticket's query, `enabled = false AND disabled_by_sync = false
AND last_synced_at IS NOT NULL`, compared with the baseline. For each
    slug, say whether it is in the operator's `GET /api/v1/apps` answer now
    (ids may be `namespace/name`: compare the part after the last `/`)
    (read through a port-forward), with the DashboardApp CRs as a second view.
  - Every database query runs with `default_transaction_read_only=on`.
  - Write the Resolution, `status = "closed"` and `gist:`; PR in duro-app,
    merged on green.

## Results

- Phase 1, 2026-12-22: `v1.73.5` is tagged at `28ea2ead`. The code commits
  since `v1.73.4` are the sync fix (#273) and a test timeout. Release run
  51103325386 and charts run 51104849182 succeeded; charts PR 556 merged. The
  image `ghcr.io/fredericrous/duro-app:1.73.5` exists (`sha256:2db388a57d7f`). The
  chart pulled from the mirror (digest `sha256:d12a1d62…eed2`) matches
  `chart/duro-app` at the tag, and both its versions are 1.73.5.
- Phase 2: homelab PR 2429 is open and not merged (see the ticket's Handoff).

## Verification

The phases' own checks are the verification: each states the observation
that must hold before the next one starts.

## Full reviews (reference)

- backend r1: approve-with-changes; log check, id comparison, tagged SHA, review reason. Applied.
- platform r1: approve-with-changes; web loses the 0042 race without exiting (high), Flux refresh. Applied. `greengate land` rejected: amont is its alias.
- backend r2: approve-with-changes; wait for the forced sync. Applied.
- platform r2: approve-with-changes; OCI source has no index (high). Applied.
- backend delta: picture, charts run failing after the push.
- codex: approve-with-changes; chart may differ from the tag (high), applied. Carried: query every baseline slug unfiltered after the sync.
- backend delta on the comparison: its pass rule would stop a good release (high). Applied. Its `helm show chart` removal is carried.
- backend final delta: approve.

<!-- panel: repos=duro-app,homelab reviewers=backend,platform body-sha=336bc37cf304 -->
