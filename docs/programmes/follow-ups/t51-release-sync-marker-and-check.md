+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Release the sync re-enable fix and check it in production

## Question

PR #273 (t50) added migration 0042 (`applications.disabled_by_sync` and its
trigger) and the sync's re-enable. No release has been cut since, so
production still runs the old sync. Once the release that contains #273 is
deployed, does the marker work there, and which apps stay disabled with
nothing to bring them back?

## Look at

- The `tag-release` skill and this repository's tag-triggered release
  workflow; the homelab manifests that pin duro-app's version.
- The worker's logs after the deploy.
- `applications` in production, read-only.

## Answer looks like

1. The release tag that contains #273, and its deploy.
2. The checks: `disabled_by_sync` exists; a listed app's `last_synced_at`
   is later than the new worker's start; the worker logs no
   `app sync failed`.
3. The rows with `enabled = false`, `disabled_by_sync = false` and
   `last_synced_at` set. They include apps the sync disabled before 0042,
   and apps the old worker disabled during the rollout. None of them come
   back on their own. List them with their slugs and whether each one's
   DashboardApp is in the operator list now.

## Done when

The Resolution names the release, records the three checks, and lists the
rows from step 3, or says there are none.

Filed 2026-12-22 from t50's leftovers (PR #273).

## Handoff

held: the client certificate for git.daddyshome.fr expired on 2026-12-22 at
16:22:40 GMT, so homelab PR 2429 cannot be polled or merged. Renewing it needs
the person's Authelia login: homelab ticket
`follow-ups/t182-renew-daddyshome-client-certificate` holds the steps.
Production still runs 1.73.4.

Done: release `v1.73.5` (plan `docs/plans/2026-12-22-release-sync-reenable-and-check.md`,
Results). Homelab branch `prog/follow-ups/t51-release-sync-marker-and-check`
at `fcc90751a` is pushed and reviewed (implementation and platform: approve).

Next, once the certificate is renewed: run the plan's Phase 2 from its first
step (the disabled-rows query and `helm show chart`, then merge homelab PR
2429 on green checks), then Phase 3.

Baseline on 2026-12-22, before any deploy (`enabled = false`,
`last_synced_at` set): ddns-updater, garage-webui, gitea, n8n, openclaw;
`_migrations` max id 41.
