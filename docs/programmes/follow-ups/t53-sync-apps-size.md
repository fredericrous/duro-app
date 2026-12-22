+++
type = "task"
mode = "afk"
status = "open"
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
