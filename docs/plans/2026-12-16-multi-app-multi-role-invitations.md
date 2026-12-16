---
status: active
plan-id: p-01M9Z4SJ82HTWP7F0JJ6TMK83Y
branch: feat/multi-app-invitations
repos: [duro-app]
adrs: []
---

# Multi-app, multi-role access invitations

## Review panel

✓ **Decided by the person:** TwoPane picked, trimmed to essentials plus an app search; "existing provisioning retry" corrected (an enqueue failure has no job row, so it is retried once, audited, announced).
📍 duro-app · 4 phases · 1–2 PRs · next: Phase 1 and 2 in one PR. Panel: backend, typescript, react, ui-design, game-ux, ux-research (all sonnet-5-5); codex: not installed.
**Changed by review:** NULL-safe unique constraint; activation failures no longer fail an accept; dialog stays open until the server answers; false retry claim fixed.
**Verdicts:** last delta: 2 approve, 2 approve-with-changes, no rework; 14 carried; words 638 → 932 (×1.46, person asked to trim); remove 0, merge 1.
📄 Full reviews: [2026-12-16-multi-app-multi-role-invitations.reviews.md](2026-12-16-multi-app-multi-role-invitations.reviews.md)

## Picture

```
 today                          after this plan
 -----                          ---------------
 admin --invite--> 1 grant      admin --invite--> [item, item, item]
 admin --invite--> 1 grant                              |
 admin --invite--> 1 grant      invitee --accept once--> 3 grants
 invitee accepts 3 times        (all or nothing)
```

The invitation becomes a container of (application, role) items, so one accept mints every grant at once instead of one invitation and one accept per grant.

## Context

An access invitation today is one row = one application + exactly one role OR one entitlement
(`app/routes/admin.invitations.tsx:99-100` rejects both; `acceptInvitation` mints one grant). To
invite someone to Immich + Plex + Nextcloud, or give two roles on one app, an admin creates N
invitations and the invitee accepts N times. Goal: one invitation carries a set of
(application, role|entitlement) items, accepted or declined as a unit, one grant per item.
Immich album/library sharing is not involved: duro only gates login via the `immich-user` LLDAP group.

## Phases

### Phase 0: mockup (picked: TwoPane)

The person picked the TwoPane direction from three: `docs/mockups/invitation-dialog/TwoPane.dc.html` (canvas `docs/mockups/invitation-dialog/canvas.html`, direction TwoPane), checked with `mockup check`. A List of apps with a search field above it (client-side filter by app name) and a count Badge per app, beside a Panel with the selected app's roles, and a Tag summary strip above both. The artboard shows the states nothing picked (submit enabled, `items_required` inline on click), several chosen (submit reads "Invite to 3 applications") and server error. It is committed with the PR.

### Phase 1: schema and repo

- `app/lib/db/migrations/pg/0041_access_invitation_items.ts`: table `access_invitation_items`
  (id, invitation_id FK cascade, application_id, role_id, entitlement_id, resource_id, grant_id,
  CHECK exactly one of role/entitlement, UNIQUE NULLS NOT DISTINCT on invitation+role+entitlement+resource). Backfill one item per
  existing invitation (carry `grant_id`). Legacy columns on `access_invitations` stay, filled from
  the first item, so `app/lib/governance/dashboard-stats.server.ts`, `app/routes/admin.dashboard.tsx`,
  `app/routes/dashboard.tsx`, `app/routes/admin.tsx` keep working. Items table is authoritative; dashboards undercount extra items, and rollback (drop the table) loses them: both accepted.
- `app/lib/governance/types.ts`: `AccessInvitationItemRow` + decoder.
- `app/lib/governance/AccessInvitationRepo.server.ts`: `create` takes `items[]` (1 to 20), inserts
  invitation + items in one transaction; `listItems`; `AccessInvitationEnriched.items` filled by one
  batched query (no N+1), each item resolved to {applicationName, targetLabel, targetKind} so components do no lookups; `accept(id)` drops its `grantId` argument and copies the first item's `grant_id` into the legacy column in the same UPDATE; `listForApp` queries via the items table.
- `app/test/test-runtime.ts` and `app/lib/db/client.server.ts`: add the table to the truncate lists.

### Phase 2: accept workflow

- `app/lib/workflows/access-invitation.server.ts`: inside the existing row-locked transaction loop
  the items (`grantRole` / `grantEntitlement`), set each `item.grant_id`, then the conditional
  accept; all-or-nothing. After the transaction `activateGrant` per grant; each grant's `activateGrant` (`app/lib/workflows/grant-activation.server.ts`) fails only when enqueueing its provisioning jobs fails, and then no job row exists for the worker's stale-retry loop to find: it is retried once, then collected into `failedGrantIds`, audited and announced on Discord, without aborting the others, and accept still succeeds. A job that later fails in processing is requeued by the existing stale-retry loop (attempts < 5). Returns `{grantIds, applicationIds, failedGrantIds}` (callers in `requests.tsx` and `api.invitations.ts` and the Discord line follow). A grant the principal already holds is skipped, not an error. One audit
  `access_invitation.accepted` with `grantIds[]` and `applicationIds[]` (decline and cancel too); `no_target` counts items. `notifyInviteeOfInvitation` takes `applicationIds[]`, fetches names in one query and builds subject and body from catalog keys ("Immich, Plex +1").
- `app/lib/workflows/access-invitation.server.test.ts`: N grants minted, double accept mints once,
  expired / not_yours / no_target, rollback when one grant fails (0 grants, invitation still pending), one failing enqueue (retried once, then reported in `failedGrantIds`), duplicate item rejected, multi-app `listForApp`.

### Phase 3: admin dialog, inbox, API (after the mockup pick)

- `app/routes/admin.invitations.tsx`: the TwoPane picker replaces the three single Selects; posts
  repeated `item=<appId>|role|<id>` / `item=<appId>|ent|<id>` fields through `fetcher.Form` with hidden inputs from one selection state (`CheckboxGroup.Root` has no `name`); one shared, unit-tested parser decodes them for the action and the API; the action validates each
  against `rolesByApp` / `entitlementsByApp` (role must belong to its app), ≥1, dedupes; drops
  `target_exclusive`, adds `items_required` (inline in the items region). The dialog stays open until the fetcher returns `success` (today `onSubmit` closes it at once, line 269) and a server error shows inside it with the picks kept; the table shows each item as a `Tag`. The app list has a search field that filters by name on the client.
- `app/routes/requests.tsx`: one row per invitation listing every app and role (no truncation); buttons read "Accept all N" / "Decline"; a rollback shows "Nothing was granted, try again" and the invitation stays pending; when `failedGrantIds` is non-empty the toast says "N accesses could not be set up; the admin has been told".
- `app/routes/api.invitations.ts`: accepts `items: [...]`; legacy `{applicationId, roleId|entitlementId}` still works.
- `app/locales/en/translation.json`, `app/locales/fr/translation.json`: new labels and error.
- Tests: `app/routes/admin.invites.test.tsx`, `app/routes/requests.test.tsx`, `app/routes/api.invitations.test.ts` (items[], legacy shape, cross-app role rejected).

## Non-goals

Named bundles ("Family" preset), per-item accept/decline, Immich album sharing, changing the
Immich plugin. Bundles are filed as a follow-up ticket.

## Code review

- duro-app: backend, lang:typescript, react, ui-design

## Verification

- `pnpm typecheck`, `pnpm lint`, `pnpm test` before push; migration test that a legacy invitation
  becomes one item.
- `browser-check` on the dev seed: invite the dev principal to Immich (viewer) + Plex + Nextcloud,
  see one row in `/requests`, accept, confirm 3 grants and 3 provisioning jobs; also two roles on
  one app; screenshot beside the picked artboard for the PR `## Mockup` section.
- UI tests select by role and accessible name, never test id.
- Process: worktree from `origin/main`, `prog/` branch, relais per bounded step, `amont agents-md`,
  merge-when-green. Phases 1 and 2 ship as one PR; Phase 3 follows.

<!-- panel: repos=duro-app adds=screen reviewers=backend,language,react,ui-design,game-ux,ux-research body-sha=b9c6996ae1cf -->
