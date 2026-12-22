---
status: done
branch: prog/follow-ups/t53-sync-apps-size
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t53-sync-apps-size
plan-id: p-01MAF3W7P401646XZW339QX53Z
---

# Split syncApps into named steps

## Review panel

👉 **Decide:** none; the person approved the programme.
📍 duro-app · next: Phase 1. Panel: backend, lang:typescript (sonnet), codex.
**Changed by review:** string-literal comparison added; re-enable log moves into the update helper; one return.
**Verdicts:** 3 approve-with-changes; 3 carried into implementation; words 376 → 454 (×1.21); remove 0, merge 0.
📄 Full reviews: [sidecar](2026-12-22-split-sync-apps.reviews.md)

## Picture

```
 syncApps: prepare list, read existing apps (one snapshot)
     |
     +-- each app, in order
     |     new  --> createSyncedApp            (one transaction)
     |     seen --> updateSyncedApp            (one transaction)
     |                -> changed
     |
     +-- disableMissingApps(snapshot, slugs)   (no transaction)
                      -> disabled, disableRefused?
```

Three steps get a name; what runs, in what order, does not change.

## Goal

`syncApps` in `app/lib/governance/AppSyncService.server.ts` is 110 lines, over the
100-line limit of greenspotter's size signal. Split it into named steps (create,
update or re-enable, disable sweep) with no change in behaviour.

## Non-goals

- No test edits: the existing sync tests check the sync's results; messages and
  log lines, mostly unasserted, are checked by comparison (Verification).
- No merging of the create and update branches' shared calls: their error
  messages differ.
- No work on the other functions over 100 lines in the repository.

## Code review

- duro-app: backend, lang:typescript (unix and tui left out: no command line changes)

## Behaviour

Unchanged. Three helpers are added inside `AppSyncServiceLive`, beside the
existing `ensure*` closures, and `syncApps` calls them:

- `createSyncedApp(app, now)`: the create transaction and its error mapping.
- `updateSyncedApp(existing, app, now)`: the update and re-enable transaction and
  its error mapping; after the commit, logs a re-enable and returns `changed`
  (renamed or re-enabled).
- `disableMissingApps(existingApps, clusterSlugs)`: the filter, the disable
  guard and the sweep; returns `{ disabled }`, plus `disableRefused` when refused.
  `syncApps` ends with one return,
  `{ created, updated, total: clusterApps.length, ...swept } satisfies SyncResult`.

Kept as is:

- the sweep and the `synced` count read the snapshot taken before the loop;
- `now` is taken per app and the loop stays sequential;
- `updated` and the re-enabled log follow the committed transaction;
- every error message and log line;
- `disableRefused` is absent from the result unless the sweep was refused.

## Phases

- [x] Phase 1 — extract the three steps: `app/lib/governance/AppSyncService.server.ts`

## Decision log

- 2026-12-22 — helpers stay closures in the layer, because they use its services.

## Verification

- `greenspotter size --staged` with the refactored file staged: today it exits 1
  with `AppSyncService.server.ts:229 function 110 lines`; expected: exit 0.
  `pnpm lint` does not report this signal, so the ticket's lint criterion alone
  proves nothing.
- `greenspotter size count` after the commit: functions over 100 goes 38 → 37.
- `pnpm vitest run app/lib/governance/AppSyncService.test.ts`, the file unchanged:
  all tests pass.
- `pnpm typecheck` and `pnpm lint` pass.
- String literals, in bash or zsh: ``f=app/lib/governance/AppSyncService.server.ts; diff <(git show origin/main:$f | grep -oE '`[^`]*`|"[^"]*"' | sort) <(grep -oE '`[^`]*`|"[^"]*"' $f | sort)``
  prints nothing.
- `git diff --color-moved --color-moved-ws=allow-indentation-change`: the refused
  return still carries `created`, `updated`, `total` and `disableRefused`, and the
  success return has no `disableRefused` key.

## Implementation review

- implementation-review (opus): approve-with-changes; two plan-text findings fixed here; two deltas approve-with-changes, both resolved; map line deliberate: the fold writes it.
- backend (sonnet): approve; 50k, 29 s.
- lang:typescript (sonnet): approve-with-changes; key check fixed with `satisfies Partial<SyncResult>`; delta approve; 64k, 36 s.

## Outcome

Shipped as planned. Observed on the final code, before the push:

- `greenspotter size --staged`: exit 0. Functions over 100: 38 → 37.
- `AppSyncService.test.ts`, unchanged: 30 passed.
- `pnpm typecheck`, `pnpm lint`: exit 0; 13 warnings, as before, none in this file.
- String-literal comparison: prints only `> "./types"`, the new type import (the
  "prints nothing" expectation above did not allow for it).
- Diff against `origin/main` read: each error message stays in its branch; the
  refused sweep returns `disableRefused`, the successful one has no such key.

relais could not price the worker model (`native_unpriced`), so the edit was made by hand.

<!-- panel: repos=duro-app reviewers=backend,lang:typescript body-sha=a5f7f6abe9c4 -->
