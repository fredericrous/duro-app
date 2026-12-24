+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Owner revoke judges expiry by two clocks

## Question

The owner revoke path judges expiry by the app clock, then `markRevokePending` by the database's `NOW()`. A certificate expiring between the two answers `notFound` instead of `expired`.

## Look at

- `app/lib/mutations/settings.ts` (around lines 260–276): the owner revoke's app-clock check before `markRevokePending`.
- The admin fix in [casual-pencil](casual-pencil-admin-revoke-judges-expiry-by-two-clocks.md) (PR #288, `app/lib/mutations/admin-users.ts`): the database clock alone decides, and a zero-row mark re-reads the row to tell expired from revoked meanwhile.

## Answer looks like

The owner path follows the admin path: one clock decides, and a zero-row mark re-reads the row.

## Done when

A test with a certificate expiring between the two checks answers `expired` on the owner path, or the Resolution records why not.

Filed 2026-12-24 by the fold of casual-pencil (PR #288), from its session's leftovers.

## Resolution
