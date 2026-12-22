+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# A disabled app whose DashboardApp comes back is never re-enabled

## Question

The app sync disables a previously synced app once its DashboardApp leaves
the operator list (the `toDisable` sweep in
`app/lib/governance/AppSyncService.server.ts`). When a DashboardApp with the
same slug comes back, the existing-app branch updates only `displayName` and
`last_synced_at`, so the row stays `enabled = false` and AuthzEngine still
grants nothing for it. Should the sync re-enable the row when its DashboardApp
returns?

## Look at

- `app/lib/governance/AppSyncService.server.ts`: the existing-app update
  branch and the `toDisable` sweep.
- The test `disables apps no longer in the cluster`, for the shape of a
  delete-then-recreate test.
- Whether an app disabled by hand (not by the sync) must stay disabled when
  it is still in the list; the fix should not override that.

## Answer looks like

A merged fix that sets `enabled = true` on a sync-disabled row whose
DashboardApp is back in the list, with a test that removes a DashboardApp,
syncs, re-adds it, syncs, and checks the row is enabled; or the reason it
should stay disabled.

## Done when

The delete-then-recreate test passes on main, or the Resolution records why
re-enabling is wrong.

Filed 2026-12-22 from homelab follow-ups t180's leftovers (homelab PR #2404):
t180 decided to keep a deleted DashboardApp's row, disabled, and found this
gap in the sync's existing-app branch. Not checked live.

## Resolution

gist: the sync re-enables only the apps it disabled itself; a person's disable stays.

Yes, it should re-enable them. Migration 0042 adds
`applications.disabled_by_sync`. The disable sweep sets it, and a later sync
that lists the slug again enables the row and clears it. A database trigger
clears it on any other change of `enabled`, including writes from the previous
release during a rollout, so an app a person switched off stays off.

Apps the sync had disabled before this change carry no marker and stay disabled
until an admin enables them: nothing recorded who disabled them.

Plan: `docs/plans/2026-12-22-sync-reenables-what-it-disabled.md`.
