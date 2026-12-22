+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# `syncApps` is over the 100-line limit

## Question

`syncApps` in `app/lib/governance/AppSyncService.server.ts` is over the
100-line limit of `greenspotter-size` since t50 (PR #273). It is a warning
only. Can it be split into smaller named steps (create, update or re-enable,
disable sweep) without changing what it does?

## Look at

- `syncApps` and the tests in `AppSyncService.server.test.ts`.
- The lint output for `greenspotter-size` on that file.

## Answer looks like

A merged refactor with no `greenspotter-size` warning on `syncApps` and the
sync tests unchanged and passing.

## Done when

`pnpm lint` reports no `greenspotter-size` warning for that file, and the
sync tests pass on main.

Filed 2026-12-22 from t50's leftovers (PR #273).

## Resolution

gist: `syncApps` split into create, update and disable-sweep steps, no behaviour change

`createSyncedApp`, `updateSyncedApp` and `disableMissingApps` in
`AppSyncService.server.ts`; the sync tests are unchanged and pass (30), and
`greenspotter size --staged` exits 0 on the file. `pnpm lint` never carried this
signal (it is greenspotter's, not ESLint's), so the size check is the proof.
Plan: `docs/plans/2026-12-22-split-sync-apps.md`.
