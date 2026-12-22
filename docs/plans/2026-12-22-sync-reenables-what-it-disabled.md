---
status: done
branch: prog/follow-ups/t50-reenable-returning-synced-app
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t50-reenable-returning-synced-app
plan-id: p-01MAEFB50BA9YK4MA394TX0FTY
---

# Sync re-enables what it disabled

## Review panel

👉 **Decide:** none; the person approved the programme.
📍 duro-app · 1 phase · next: Phase 1. Panel: backend, lang:typescript (sonnet), codex.
**Changed by review:** database trigger clears the marker; conditional writes report rows; stale-snapshot tests added.
**Verdicts:** 5 approve-with-changes; 4 carried; words 464 → 670 (×1.44, correctness fixes); remove 0, merge 0.
📄 Full reviews: [sidecar](2026-12-22-sync-reenables-what-it-disabled.reviews.md)

## Picture

```
 DashboardApp gone          DashboardApp back
        |                          |
   sync sweep                 sync update
        v                          v
  enabled=false     -->      enabled=true    only if disabled_by_sync
  disabled_by_sync=true      disabled_by_sync=false

  admin changes enabled  -->  disabled_by_sync=false  (sync leaves it)
```

Only a row the sync itself switched off comes back with its DashboardApp.

## Goal

An application the sync switched off because its DashboardApp left the operator
list is switched on again when a DashboardApp with the same slug comes back, so
its existing grants resolve again. An application a person switched off stays off.

## Non-goals

- No UI, audit event or `SyncResult` field for the new marker.
- No backfill: rows already disabled before this change stay disabled, because
  nothing recorded who disabled them. An admin re-enables them in the app's
  settings. Guessing wrong would grant access.
- No change to the disable guard, the slug rules or what counts as synced.

## Code review

- duro-app: backend, lang:typescript (unix and tui left out: no command line changes)

## Behaviour

- The disable sweep marks each row it disables (`disabled_by_sync = true`).
- A sync that finds a marked, disabled row's slug back in the list sets
  `enabled = true`, clears the marker, counts the app in `updated` and logs it.
- The two sync writes are their own `ApplicationRepo` methods, using
  `RETURNING id` to report whether a row changed. `disabled`, `updated` and the
  log follow that result; a renamed and re-enabled app counts once in `updated`.
- Any other write that changes `enabled` clears the marker. So an app a person
  switched from on to off is never re-enabled. An "off" save on an app the sync
  had already disabled changes nothing and keeps the marker; to keep it off for
  good, toggle it on and off again.
- The clearing is a database trigger from the same migration, so it also covers
  the previous release's writes during a rollout or after a rollback: when an
  update changes `enabled` and leaves `disabled_by_sync` as it was, the marker
  is set to false. `update()` is not changed.
- Both sync writes are conditional on the row's current state in SQL, so an
  admin's change made during a sync pass is neither marked nor overridden.

## Phases

- [x] Phase 1: marker column, the two sync writes and their tests:
      `app/lib/db/migrations/pg/0042_application_disabled_by_sync.ts`,
      `app/lib/db/client.server.ts`,
      `app/lib/governance/ApplicationRepo.server.ts`,
      `app/lib/governance/AppSyncService.server.ts`,
      `app/lib/governance/AppSyncService.test.ts`,
      `app/lib/governance/ApplicationRepo.server.test.ts`

## Decision log

- 2026-12-22: a column, not an inference from `last_synced_at`, `updated_at` or
  the audit log, because the sync's disable emits no event and timestamps do not
  say who wrote them. decided-by: agent (ADR-0080).
- 2026-12-22: a trigger, not a clause in `update()`: the web pods of the previous
  release keep writing `enabled` while the new worker marks rows, and again after
  a rollback. The migration only adds a defaulted column and the trigger, so the
  previous release keeps running against it. It replaces a maintenance window.
- 2026-12-22: identity stays the slug, as the sync already defines it: a
  different DashboardApp taking a removed one's slug inherits the row and its
  grants, re-enabled. accepted risk.
- 2026-12-22: the branch also carries the fleet pack refresh, which every task
  branch takes when the vendored pack is behind.
- 2026-12-22: the after-deploy check moved to the pull request and the ticket's
  leftovers, because no release has run yet.

## Verification

Input, expected and observed, 2026-12-22. The two test files: 43 of 43 passed.

- Sync without jellyfin, then with it renamed: enabled and renamed, `updated`
  is 1, one log line → as expected. On the old service code this test failed.
- Hand-disabled listed app, sync: stays disabled → as expected.
- Sync-disable, hand-enable, hand-disable, sync: stays disabled → as expected.
- Sync-disable, settings save with `enabled` off, sync: re-enabled → as
  expected.
- Disabled, unmarked row, listed: the re-enable changes nothing → as expected.
- Stale snapshot: the sync disable on a hand-disabled row changes and marks
  nothing; the re-enable on it changes nothing → as expected.
- Failed seed during the re-enable, then retry: disabled with no log, then
  enabled with one log → as expected.
- Migration 0042 on a throwaway Postgres 17, fresh and again on the schema
  before it with a disabled row: applied, the row stays disabled and unmarked;
  by psql, a marking disable keeps the marker, an unchanged save keeps it, an
  enable that does not name it clears it → as expected.

## Implementation review

- implementation-review (opus): round 1 approve-with-changes, delta approve-with-changes; banner and `h` fixed, plan closed; 100k + 90k tokens.
- backend (sonnet): approve, no finding; 79k, 84 s.
- lang:typescript (sonnet): approve, no finding; 55k, 42 s.

## Outcome

Shipped: the marker column, its trigger, the two conditional sync writes and
their tests. Apps disabled before this change stay disabled, by design.

<!-- panel: repos=duro-app reviewers=backend,lang:typescript body-sha=337d41a089ec -->
