---
status: active
plan-id: p-01M8Q9NMAMGK96NDJGASJGYSB3
branch: feat/app-access-lldap-groups
repos: [duro-app, homelab]
adrs: []
---

# duro-app enforces app access: Seerr and the arr stack

## Review panel

👉 **Decide:** a retried provisioning add can run after a revoke and restore access. Recompute desired membership at run time (recommended), or accept the race and re-check the diff before Phase 3?
Taken at landing: recompute at run time, the recommended option, since the approval left it unanswered.
📍 duro-app, homelab · 4 phases · 2 PRs · next: Phase 1, Seerr first. Panel: backend, architect, po, lang:typescript, platform (sonnet-5-5), codex.
**Changed by review:** backfill and entitlement grants added to Phase 2; Phase 1 only creates groups; Phase 3 gated on a zero LLDAP diff, with validate-config and rollback.
**Verdicts:** 3 approve-with-changes, 2 approve, codex approve-with-changes; 18 carried; words 1006 → 1234 (×1.23); remove 0, merge 0.
📄 Full reviews: [2026-11-30-app-access-lldap-groups.reviews.md](2026-11-30-app-access-lldap-groups.reviews.md)

## Picture

```
 duro admin
   |  grant to a person or a group
   v
 duro plugin host  --expand group to members-->  LLDAP group
                                                  seerr-user | arr-user
 browser --> Envoy --> Authelia access rule on that group --> app
```

The picture shows a duro grant becoming LLDAP group membership, which Authelia reads at the gateway.

## Context

Granting or revoking access to Seerr in duro-app only changes the home grid today. Nothing stops
a person opening `seerr.daddyshome.fr`: Authelia's `*.daddyshome.fr → two_factor` rule
(`homelab/kubernetes/homelab/apps/authelia/configmap-base.yaml:93`) admits any signed-in user, and
the `groups: [lldap_admin]` on each app's `dashboardapp.yaml` only hides the tile. Duro already
holds LLDAP write access (`LldapClient.server.ts`) and a plugin that adds/removes people from LLDAP
groups (`lldap-group-membership`), used for nextcloud, gitea and immich. The goal is the same path
for Seerr, Sonarr, Radarr, Prowlarr and qBittorrent, then every other app:

duro grant → plugin adds the person to an LLDAP group → Authelia rule on that group → app opens.

Decided with the person: **one shared `arr-user` group** for Sonarr, Radarr, Prowlarr and
qBittorrent, and **`seerr-user`** for Seerr; **a grant to a duro group of people is expanded to
its members** in the plugin host.

## Findings that shape the plan

- A template in `plugins/builtins/lldap-group-membership/index.ts` binds an app slug to a group;
  `AppSyncService.ensurePluginProvisioning` (`:94`) creates the connected system and role mappings
  at app sync. The base `viewer`/`editor`/`admin` roles exist for every app: `seedDefaultRbac`
  (`governance/defaultRbac.server.ts`) runs at app create and update (`AppSyncService.server.ts:224,255`).
- Templates provision nothing for grants that already exist, and today's Seerr/arr grants only
  changed the home grid. Enforcing in Authelia first would lock those people out, so a backfill is
  a precondition of Phase 3.
- `PluginHost.loadGrantContext` (`:56`) refuses grants with no `roleId`, and passes a **group**
  principal's `externalId` to LLDAP. Jobs carry only `grant_id` and `connected_system_id`
  (`ProvisioningService.server.ts:72`), so a revoke after `group_memberships` rows are deleted
  cannot tell whom to remove: expansion must happen at enqueue time, one job per member.
- `GroupSyncService` (`:23-90`) has only `SqlClient`, inserts membership and auto-synced grants by
  raw SQL, and enqueues nothing. It runs on the login path, so enqueueing must be async.
- The deprovision guard (`GrantRepo.server.ts:138-148`) checks one connected system. With one
  `arr-user` over four, revoking Sonarr would remove the person from all four apps.
- The LLDAP setup job (`setup-groups-job.yaml`) logs a WARN and exits 0 for a missing user, and a
  re-run of `ensure_member` would re-add people whose duro grant was revoked. Duro grants are the
  source of truth, so the job only creates groups.
- Authelia runs one replica and restarts on a config change. `subject` takes OR'd groups only as
  a flat list or a nested one, `[["group:a"], ["group:b"]]`: a flat list is OR (checked on the live Authelia with `check-policy`).
- In-cluster app traffic uses `*.svc.cluster.local` URLs, so a gateway group rule does not break it.

## Phases

Order: Seerr end to end first, then the arr four. Each app's PR sequence is below, so nobody is
locked out. Phase 3 lands only after Phase 2 is deployed.

- [x] Phase 1 — homelab, groups only:
      `kubernetes/homelab/apps/lldap/setup-groups-job.yaml` gets `create_group "seerr-user"` and
      `create_group "arr-user"`, with no `ensure_member`.
- [x] Phase 2 — duro-app, provisioning and backfill:
  - Templates in `app/lib/plugins/builtins/lldap-group-membership/index.ts`: `seerr` →
    `seerr-user`; `sonarr`, `radarr`, `prowlarr`, `qbittorrent` → `arr-user` (viewer, editor and
    admin all map to the one group, as `immich` does); add the slugs to the list assertion in
    `app/lib/plugins/builtins/builtins.test.ts`.
  - Group expansion at enqueue time in `app/lib/governance/ProvisioningService.server.ts` and
    `app/lib/plugins/PluginHost.server.ts`: one idempotent job per member, carrying the member
    principal id (new column and migration under `app/lib/db/migrations/pg/`); the host builds the
    context with that member, skips members with no `externalId`, and accepts group principals.
  - `app/lib/governance/GroupSyncService.server.ts` returns the memberships and auto-synced grants
    it added or removed, and its caller enqueues (no `ProvisioningService` dependency, no layer
    cycle). Enqueue is async and never fails or delays login. Manual membership changes
    (`PrincipalRepo` add/remove membership) route through the same handler, capturing removed
    member ids before deletion.
  - Deprovision guard in `app/lib/governance/GrantRepo.server.ts`: one query over the person's
    active grants, direct or through `group_memberships`, joined to `connector_mappings` on the
    external group across connected systems, excluding revoked or expired grants and the one
    removed.
  - Support direct `access` entitlement grants for these five apps in context resolution and the
    guard (today `PluginHost.server.ts:61` rejects any grant with no `roleId`; the seeded
    family/friends grants are of this kind), keeping the original grant id. Test entitlement-only
    and overlapping role/entitlement grants.
  - Backfill: inventory every active grant on the five apps by role or entitlement, resolve any
    that has no provisioning target before enforcement, then re-enqueue the rest.
  - Tests in `app/lib/plugins/PluginHost.server.test.ts` and a `GroupSyncService` test, on real
    PGlite: a group grant adds every member; a revoke after membership rows are deleted still
    removes them; one failing member does not block the others; a user holding Sonarr directly
    and Radarr through a group stays in `arr-user` when one is revoked; an enqueue failure does
    not fail `syncGroups`.
- [x] Phase 3 — homelab, Authelia rules, last:
  - `kubernetes/homelab/apps/authelia/configmap-base.yaml`: before the wildcard rule, for
    `seerr.daddyshome.fr` allow at `two_factor` with
    `subject` listing `group:seerr-user` and `group:lldap_admin`, then a `deny` rule for that host; the
    same for sonarr, radarr, prowlarr and qbittorrent with `group:arr-user`. Without the `deny` the
    wildcard rule admits everyone.
  - `kubernetes/homelab/apps/seerr/dashboardapp.yaml` and the four arr siblings: `groups` set to
    `seerr-user`/`arr-user` plus `lldap_admin`, so the tile and the gate agree.
  - Gates before merge: LLDAP lists in `seerr-user`/`arr-user` exactly the holders of active duro
    grants on those apps (diff 0, read from the LLDAP API, not the job log); `authelia
validate-config` passes on the edited file; the OIDC assembler passes `access_control` through
    unchanged. Merge off-peak: one replica restarts and SSO blinks for every app.
- [ ] Phase 4 — deferred, own plan once Seerr and arr have run a week:
      `app/lib/plugins/builtins/lldap-group-membership/index.ts`,
      `kubernetes/homelab/apps/lldap/setup-groups-job.yaml` and
      `kubernetes/homelab/apps/authelia/configmap-base.yaml` per further app, with the Phase 3 gates
      repeated per app; group names follow `<app>-user`. Apps that enforce inside themselves
      (nextcloud, gitea, immich, plex) keep their own plugins.

## Verification

- Duro, in a worktree: `pnpm test` on the Phase 2 tests above, then the repo's gates at commit.
- After Phase 2 deploys: grant `seerr` viewer to a test user → `seerr-user` lists them; revoke →
  gone. Grant a duro group → every member listed. Backfill → diff 0 against active grants.
- Before and after Phase 3: every person with an active grant loads their apps. After it, with
  the `browser-check` agent in a cold context: a member loads `qbittorrent.daddyshome.fr`; a
  signed-in non-member gets Authelia's 403; `lldap_admin` passes. The prowlarr and seerr setup
  jobs still reach their targets. Authelia pod Ready after the reconcile.
- Measure: denied requests for the five hosts in the Authelia pod logs (`kubectl logs`, filtered on
  the hostname and a denied outcome), joined to the Phase 3 member list, must be 0 over 7 days; the
  first legitimate denial means revert Phase 3.

## Rollback

Revert Phase 3 first (restores the wildcard rule; the reloader restarts Authelia), then Phase 2.
LLDAP memberships written by Phase 2 stay. While Phase 2 is reverted a revoke removes nothing, so
never leave Phase 3 enforced across that gap.

## Non-goals

- Apps that enforce inside themselves (nextcloud, gitea, immich, plex) keep their own plugins.
- No reconciliation or drift job between LLDAP and grants.
- No change to the `lldap_admin` access rules for flux and nas.

## Code review

- duro-app: backend, lang:typescript, architect
- homelab: backend, platform, architect

## Observed before the push

- Phase 1 (homelab #1398, merged): `kustomize build kubernetes/homelab/apps/lldap` → exit 0 with both `create_group` calls and no `ensure_member` for them → observed. After Flux reconciled, the Job log read "Created group 'seerr-user'" and "Created group 'arr-user'" and the Job completed in 6 s.
- Phase 2, `pnpm exec vitest run app/lib/plugins app/lib/governance app/lib/db app/worker` → every file passes → observed: pass.
- A group grant provisions every member, one job per member, and a revoke after the membership rows are deleted still deprovisions them (`ProvisioningService.server.test.ts`, `PluginHost.server.test.ts`) → pass.
- A retried add after a revoke, and a stale deprovision after a remove and re-add, call no plugin (`PluginHost.server.test.ts`) → pass.
- Sonarr held directly and Radarr through a group: revoking one keeps the person in `arr-user` → pass.
- An entitlement-only `access` grant provisions and deprovisions through the app's viewer role → pass.
- A manual membership change rolls back with its enqueue when the enqueue fails (a trigger on `provisioning_jobs`) → pass.
- Backfill (`membership-provisioning.server.test.ts`): enqueues active grants on the five apps; skips revoked, expired and other-app grants; reports a grant whose app has no connected system; a second pass adds no jobs; a grant whose app gets its connected system after the first pass is provisioned by the next pass; a grant with a failed provision job is left to the worker → pass.
- Typecheck, lint and prettier pass at every commit gate.

The live checks of grant → group (a granted test user appears in `seerr-user`, a revoked one disappears) were not run before Phase 3: see "Observed after Phase 3". The LLDAP lists equal the active duro grants (both empty), which was the Phase 3 precondition.

## Implementation review

- implementation-review: round 1 approve-with-changes (backfill missing, banners, names, optional-and-nullable id, operation flag); four deltas fixed each, last approve on the code; the plan ticks and this section were the closing commit 4d1c5ec.
- backend, lang:typescript, architect: round 1 approve-with-changes; backend found a stale deprovision stripping regained access (fixed, tested); deltas approve.
- Deliberate: login sync keeps its detached, never-failing enqueue (`holds-until: a reconcile job exists`); the 10-minute backfill loop is a standing job that enqueues only grants that never had a provision job and never reads LLDAP, so it is not the reconcile job this plan lists as a non-goal; no job dedup (provisioning is idempotent); no Tag/Layer for the enqueue module; its lookups stay in one module and its types stay beside it; the new `sql<{...}>` rows are not Schema-decoded; `null` stays the grantee sentinel; concurrent replicas may add harmless duplicate jobs.

## Observed after Phase 3 (homelab #1401, merged and rolled out)

- The assembled `authelia-config` lists, for each of the five hosts, the allow rule then its deny rule, and `*.daddyshome.fr` last (rules 9-18 of 19) → matches the design.
- `authelia access-control check-policy --config /config/configuration.yml --url https://<host>/ --method GET --username <u> --groups <g>` on the live config, with made-up users because both groups are empty: `daddy` with `lldap_admin` → `two_factor` on all five hosts; `amy` with `seerr-user` → `two_factor` on seerr, `deny` on the four arr hosts; `ben` with `arr-user` → `two_factor` on the arr hosts, `deny` on seerr; `bob` with `family` → `deny` on all five; grafana unchanged (`two_factor`, rule 6) → as expected.
- `authelia validate-config` on the candidate config, before the merge, and on the live config → both "parsed and loaded successfully". After the merge the new Authelia pod came up Ready (2/2) and the rollout succeeded.
- An unauthenticated request to each host still answers 302 to `auth.daddyshome.fr`.
- Zero grants: the worker's two `access backfill done` lines (03:05 and 03:15 UTC) read `grantsEnqueued=0 alreadyProvisioned=0 unresolved=0 failed=0`, which is every active grant on the five apps counted as none; the LLDAP API listed `seerr-user` and `arr-user` empty and `lldap_admin` = admin, daddy, daddy2, so the diff against duro's grants is 0.
- The prowlarr and seerr setup jobs are expected to reach their targets through `*.svc.cluster.local`, which the host rules do not match. Not observed: no job was re-run since the reconcile.
- Not observed, and not observable from an agent session: an admin loading a host, and a non-member getting Authelia's 403 page. Both need a real login through Authelia's 2FA. The member case has no subject yet (both groups are empty).
- Not run: the live Phase 2 checks (grant a test user and see them in the group, revoke and see them gone, grant a duro group and see every member). They create grants for real people in production, so they wait for the person's first real grant.
- The standing measure is the 7-day count of denied requests for the five hosts. Family members who reached these apps through the wildcard rule are now denied until they are granted: that is the "admins only for now" choice, not a legitimate denial to revert on.

## Decision log

- 2026-11-30, at landing: the stale-retry race takes the recommended option; each job rechecks the desired membership when it runs (provision and deprovision).
- 2026-12-01: Phase 1 shipped in homelab #1398; the homelab pointer plan is closed.
- 2026-12-01: Phase 3 shipped in homelab #1401 with the person's choice "admins only for now": duro held no grants on the five apps, so only `lldap_admin` keeps access until people are granted in duro. The flat `subject` list was kept after the live check (the review's nested-list note was over-cautious).
- 2026-12-01: for grafana, drive, git and photos a non-member also reaches the `*.daddyshome.fr` rule, because nothing denies after their per-host rules; whether those apps refuse non-members themselves is not checked. Phase 4 covers them.
- 2026-12-01: the first backfill ran before app sync created the connected systems, so it became a loop that repeats every 10 minutes.

<!-- panel: repos=duro-app,homelab adds=contract reviewers=backend,architect,po,lang:typescript,platform,codex body-sha=e58df9945d02 -->
