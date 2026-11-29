---
status: done
branch: fix/half-built-audit
repos: [duro-app, homelab]
adrs: []
plan-id: p-01M8HAN9652M8871AZBDX3N8FY
---

# duro-app: finish the nine half-built items from the 2026-11-28 audit

## Review panel

📄 Full reviews: [2026-11-28-half-built-audit.reviews.md](2026-11-28-half-built-audit.reviews.md)
👉 **Decide:** none — approve if retiring the gitea-teams plugin and the homelab-first alert order suit you.
📍 duro-app, homelab · 5 phases · 2 PRs · next: Phase 1. Panel: backend, lang:typescript, platform, react, ui-design, po, architect (opus), codex.
**Changed by review:** audit `actor_id` is a principal UUID (FK), not a username/sub; Alert inside its section, empty state hidden; homelab alerts merge first.
**Verdicts:** 6 approve-with-changes, backend approve-with-changes; codex rework → its blocker fixed; 12 carried; words 1432 → 2059 (×1.44, mostly blocking/high); remove 0, merge 0.

## Picture

```
 today                            after this plan
 -----                            ---------------
 failure --> "success" / []       failure --> error, Alert, audit row
   |                                |
   `--> silence (log line)          `--> gauge --> alert --> admin
```

A failure used to end in a false success, an empty list or a log line;
after this plan it reaches the person as an error, an audit row or an alert.

## Context

An audit of duro-app on 2026-11-28 found nine half-built features: a delete
that reports success and deletes nothing, governance writes with no audit
event, a plugin for a decommissioned forge, revocations and provisioning jobs
that give up without a signal, worker loops that switch off without a metric,
and loaders that show "nothing here" when the database failed. The person
asked to act on all nine now, grouped into slices. Outcome: each item is
either finished or removed, with a test, on one duro-app branch (one commit
per slice), plus one homelab PR for the alerts the new metrics feed.

## Phases

- Phase 1 — application mutations (items 1–3): `app/lib/mutations/admin-applications.ts`, `app/lib/mutations/admin-applications.test.ts`, `app/lib/mutations/admin-application.server.ts`, `app/lib/mutations/admin-application.server.test.ts`
- Phase 2 — worker signals (items 5, 6, 8): `app/lib/services/CrlDb.server.ts`, `app/lib/services/CrlDb.server.test.ts`, `app/lib/services/CrlPublisher.server.ts`, `app/worker/metrics.ts`, `app/worker/metrics.test.ts`, `app/worker/revocation-loop.ts`, `app/worker/revocation-loop.test.ts`, `app/worker/worker.ts`
- Phase 3 — loaders that hide failures (item 7): `app/routes/settings.api-keys.tsx`, `app/routes/devices.tsx`, `app/components/ApiKeysSection/ApiKeysSection.tsx`, `app/components/DevicesSection/DevicesSection.tsx`, `app/routes/settings.api-keys.test.tsx`, `app/routes/devices.test.tsx`, `app/locales/en/translation.json`, `app/locales/fr/translation.json`
- Phase 4 — principal identity (items 4, 9): `app/lib/plugins/builtins/gitea-teams/index.ts`, `app/lib/plugins/PluginRegistry.server.ts`, `app/lib/plugins/builtins/builtins.test.ts`, `app/lib/plugins/builtins/forgejo-teams/manifest.ts`, `app/lib/workflows/recovery.server.ts`, `app/routes/admin.recovery.tsx`, `app/lib/mutations/settings.ts`, `app/lib/mutations/settings.test.ts`, `app/lib/mutations/admin-users.ts`, `app/lib/mutations/admin-users.test.ts`, `app/lib/workflows/recovery.server.test.ts`, `app/routes/admin.recovery.test.tsx`, `app/lib/plugins/builtins/forgejo-teams/index.ts`, `app/lib/plugins/scoped/ScopedHttpClient.ts`, `app/lib/governance/ProvisioningService.server.ts`, `app/lib/governance/ProvisioningService.server.test.ts`, `app/lib/db/migrations/pg/0039_fail_removed_plugin_jobs.test.ts`, `app/worker/worker.ts`, `app/lib/db/migrations/pg/0039_fail_removed_plugin_jobs.ts`, `app/lib/db/client.server.ts`, `docs/programmes/follow-ups/t18-audit-actor-on-sub.md`
- Phase 5 — homelab alerts, merged before the duro-app deploy: `kubernetes/homelab/monitoring/configs/client-crl-alerts.yaml`, `tests/prometheus/client-crl-alerts.test.yaml`

## Phase detail

### Phase 1. Application mutations (items 1, 2, 3)

Facts: the list page `app/routes/admin.applications.tsx` only posts
`intent=syncFromCluster` (line 151). The `update`, `delete`, `createRole` and
`createEntitlement` branches of `app/lib/mutations/admin-applications.ts` have
no caller. The detail page uses its own audited handler,
`app/lib/mutations/admin-application.server.ts`. Applications come from the
cluster sync, which disables an application that leaves the operator list, so
disabling is the end of an application's life in Duro. There is no delete.

- Remove the four dead intents, with their parser cases and types, from
  `admin-applications.ts`. Leave only `syncFromCluster`. Update
  `admin-applications.test.ts`: drop the test that pins the stub (it covers only removed code, so ADR-0040 does not apply), and assert
  that an unknown intent is refused.
- Item 2 is settled by this: no delete control is added, because the
  lifecycle is sync and disable.
- Item 3: `updateSettings` in `admin-application.server.ts:164` writes
  `accessMode`, `enabled` and `ownerId` without an audit event. Emit
  `application.settings_updated` through `AuditService`, in the same
  `createGrant` shape at line 209:
  - `actorId` is `actor.id`, like the other emits in this file (lines 221, 286, 303).
  - `targetType` is `application`, `targetId` is `appId`.
  - `metadata` holds the changed fields, before and after. Read the row
    before the update.
  - Read, update and emit inside one `sql.withTransaction`, as `createGrant` does: an audit failure fails the write.
  - Add a test that the event is emitted with those fields.
- Item 3 also covers the live detail handler's `createRole`, `createEntitlement` and `createResource` branches. Emit `role.created`, `entitlement.created` and `resource.created` respectively, with `actor.id`, `applicationId: appId`, the returned entity ID as targetId, and creation metadata. Wrap each write and emit in one transaction. Test persisted events and rollback on audit failure for all three.

### Phase 2. Worker signals (items 5, 6, 8)

Facts: a revocation is abandoned on a permanent CA refusal, or after 20
attempts (`markRevokeAbandoned`, `CertificateRepo.server.ts:319`). Nothing
retries it, but `duro_revocations_pending` (`CrlDb.server.ts:36`) still
counts it, so `ClientCertRevocationsPending` (homelab
`monitoring/configs/client-crl-alerts.yaml:102`) fires with no hint of which
case it is. A missing Vault config turns the sweeper or the CRL publisher off
until the process restarts (`app/worker/revocation-loop.ts:34-67`). A config
problem does not heal on its own, so retrying would add nothing. Provisioning
jobs stop after 5 attempts (`app/worker/worker.ts:97`) and no metric shows it.

- `CrlDb`:
  - `pendingRevocations` adds `AND revoke_attempts < MAX_REVOKE_ATTEMPTS`.
  - A new `abandonedRevocations` counts unexpired, unrevoked rows at the cap.
- `app/worker/metrics.ts` gains three always-present gauges:
  - `duro_revocations_abandoned`
  - `duro_worker_loop_enabled{loop="revocation_sweep"|"crl_publisher"}`, 1 or 0. The `catchAll` branches in `revocation-loop.ts` set that loop's own `Ref` to 0. Its initial value is 1. Each `Ref` is a parameter, like `state`. A labelled-family helper writes one HELP/TYPE pair for both series.
  - `duro_provisioning_jobs_exhausted`: count of `provisioning_jobs` with
    `status='failed' AND attempts >= 5`. Name the 5 as a constant shared with
    `worker.ts`.
- Extend the snapshot type (`CrlPublisher.server.ts:316`, or a worker-level
  snapshot beside it). Update the metrics tests (`metrics.test.ts`,
  `revocation-loop.test.ts`), including the disabled-loop case.
- Homelab PR, in `client-crl-alerts.yaml` and its test
  `tests/prometheus/client-crl-alerts.test.yaml`:
  - `ClientCertRevocationAbandoned` fires when abandoned is above 0, with
    `for: 5m` and severity warning. The description says the device stays
    trusted until it expires, and says where to read `revoke_error` (the gauge carries no row data): `kubectl -n duro logs deploy/duro-worker | grep -i revok` or a SQL query on the certificates rows at the attempt cap.
  - `DuroWorkerLoopDisabled`: `duro_worker_loop_enabled{namespace="duro"} == 0`, `for: 5m`, severity warning, component client-crl, summary naming `{{ $labels.loop }}`.
  - `DuroProvisioningJobsExhausted`: `delta(duro_provisioning_jobs_exhausted{namespace="duro"}[1h]) > 0` (fires on a new exhaustion and clears after an hour; the gauge counts failed rows forever), severity warning, component duro-provisioning.
  - Pending now excludes abandoned rows; say so in its description.
  - The homelab PR merges before the duro-app deploy: a rule on a series
    that does not exist yet stays silent, and abandoned rows are never
    unwatched between the two.
  - Rollback: revert duro-app first; the rules then watch absent series and
    Pending counts abandoned rows again, both harmless; then revert homelab.
  - Test cases: the healthy case adds the three series at healthy values
    with `exp_alerts: []`; one firing case per new rule; the Pending
    description updated.

### Phase 3. Loaders that hide failures (item 7)

Facts: `app/routes/settings.api-keys.tsx:24` and `app/routes/devices.tsx:32,35`
turn a repository failure into `[]` or `null`. The page then shows its empty
state.

- The loader returns `loadFailed: true` beside the fallback data, and logs
  the cause at `logError`. Per catch: `apiKeys`, `certificates` and
  `pendingClaim`. Devices returns two flags, `certificatesFailed` and `pendingClaimFailed`, each with its own copy.
- The page passes `loadFailed` to its section (`ApiKeysSection`,
  `DevicesSection`), which renders a greenrack `Alert variant="error"` as the
  first child of its existing `Stack`, where its other Alerts sit (no new
  wrapper or spacing). It says the list could not be loaded, and to reload or try again
  later. Use the same `Alert` usage as `app/routes/requests.tsx`. Add the
  copy as i18n keys in `app/locales/en` and `app/locales/fr`.
- While a list failed to load, its empty state (`settings.apiKeys.empty`,
  the devices empty copy) is not rendered. When the pending-claim lookup
  failed, the issue-certificate buttons are disabled, because a second claim
  would spend the budget.
- Tests: (a) loader tests run the real Effect (`mockRunEffect.mockImplementation`)
  against a failing `CertificateRepo` / `ApiKeyRepo` layer and assert the flag
  and a `logError`; (b) render tests with the flag set find the alert by role
  and accessible name, no empty-state text, the rest of the page, and
  (devices) issuing disabled on a claim failure.
- The PR's UI handoff section says `Mockup: none`, because the change is one
  alert in an existing page using an existing component. It includes a
  browser-check screenshot of each page with the failure forced in dev, and the person approves that localhost preview before the push (ADR-0057).

### Phase 4. Principal identity (items 4, 9)

Facts: Gitea is decommissioned (homelab `apps/duro/helm-release.yaml:74`:
"the plugin has no forge left to talk to"). `gitea-teams` sends the OIDC
`sub` as the forge username. t18: recovery approve and deny pass
`auth.user ?? auth.sub ?? "admin"` as the audit actor, and the settings
self-revoke passes `actorId: auth.user!`. Admin revokes already pass
`auth.sub`.

- Remove the `gitea-teams` plugin:
  - Delete `app/lib/plugins/builtins/gitea-teams/`, plus its entry in
    `PluginRegistry.server.ts:136` and in `builtins.test.ts`.
  - Update the `forgejo-teams` manifest sentence ("Runs alongside
    gitea-teams…") and the comment in `forgejo-teams/index.ts:52`.
  - Fix the stale mention in `scoped/ScopedHttpClient.ts:17`.
  - Check how a queued provisioning job naming the plugin slug behaves once
    `PluginRegistry.get` fails with `PluginNotFound`. `markFailed` leaves attempts below 5, so `worker.ts:98` requeues it. A migration, registered in `client.server.ts` as `[39, "fail_removed_plugin_jobs", m0039]`, sets those jobs `failed`, `attempts = 5`, `last_error = 'plugin removed'`; they count as exhausted. Test it. The seeded `gitea` catalog rows stay: they are data.
- t18:
  - `audit_events.actor_id` references `principals.id`; OIDC `sub` is stored in `principals.external_id`. Existing admin revokes passing `sub` are not a valid precedent.
  - `approveRecovery` and `denyRecovery` take `{ principalId, username }`. Resolve the authenticated `sub` through `requirePrincipal` before any mutation; `actorId` is the resulting principal's `id`, including nested recovery certificate revocations. `reviewedBy` keeps the username.
  - `admin.recovery.tsx` refuses with 403 when `auth.sub` or its principal is missing. Infrastructure lookup errors remain failures.
  - Self-revoke likewise resolves `auth.sub` before marking revocation pending or contacting Vault, refuses missing identity with 403, and passes `principal.id` as `actorId`. Username ownership arguments stay `auth.user`.
  - Test all three paths with distinct username, OIDC subject and principal UUID. Use the real AuditService and database to assert persisted rows, including recovery's nested cert.revoked event; missing identity causes no mutation.
  - Close t18 with the corrected principal-ID contract and call-site list; fix the admin revoke call sites (`app/lib/mutations/admin-users.ts:103,118`, which pass `auth.sub`) the same way.

## Delivery

- One worktree from `origin/main` and one branch, `fix/half-built-audit`. The
  plan is the first commit, under
  `docs/plans/2026-11-28-half-built-audit.md`. Then one commit per slice, in the order S1, S4, S2, S3.
- S1 and S4 are bounded. Route each through relais, with its write scope as
  the files above.
- S2 and S3 also go through relais, one run each. Commit order is S1, S4, S2, S3, because S4 may touch the provisioning job path.
- File the three orphaned inbox lines (CertificateRepo date mapper, the
  `presented-cert` log level, the t20 rule) as follow-up tickets in the same
  branch.
- One duro-app PR. Code review profiles: `backend`, `react`, `lang:typescript`.
  After that come implementation-review, merge-when-green, the homelab
  alerts PR merged, the release (the chart bump CI makes), the deploy through
  homelab flux, and finally observation.

## Non-goals

- No application delete: the lifecycle stays cluster sync and disable.
- No admin re-arm of an abandoned revocation (filed as a follow-up).
- No retry of a disabled worker loop: a missing config needs a restart.
- t19 (TLS verification) and t20 (renew expired certs) stay their own work.

## Code review

- duro-app: backend, lang:typescript, react (ui-design left out: one existing Alert, no layout change)
- homelab: backend, platform

## Verification

- Locally, in the worktree: `pnpm typecheck`, `pnpm lint`, and `pnpm test`.
- Add `app/lib/services/CrlDb.server.test.ts`, `app/lib/governance/ProvisioningService.server.test.ts`, and `app/lib/db/migrations/pg/0039_fail_removed_plugin_jobs.test.ts` to the respective slice write scopes. Run them in the regular Vitest suite using `makeTestDbLayer`. Cover expiry and retry-cap boundaries, exhausted-job predicates, connector retirement, late jobs, and completed-history preservation. Exercise migration 0039 explicitly after seeding pre-migration rows. Add real-database audit persistence and rollback cases in the mutation/workflow tests already in scope.
- `vitest.integration.config.ts` currently supplies live LLDAP coverage, not the database verification required above.
- Browser check through the `verify-duro-app` skill, with the
  `browser-check` agent: `/settings/api-keys` and `/devices`, with the
  repository forced to fail, show the alert, and show their normal state when
  it works. `/admin/applications` still syncs.
- Homelab: `tests/prometheus/run.sh` (it extracts `spec.groups` into `client-crl-alerts.rules.yaml`, which bare promtool lacks).
- `updateSettings` on a test app → one `application.settings_updated` row with before and after; an audit failure rolls the update back.
- Approve and deny a test recovery against the real database → each audit row's `actor_id` equals the resolved principal UUID, and joining `principals` yields the admin's `sub` in `external_id`.
- A queued `gitea-teams` job after the migration → `failed`, attempts 5, not requeued by the next poll.
- Before the deploy, record today's abandoned-revocation and exhausted-job counts.
- After the deploy: the worker's `/metrics` shows `duro_revocations_abandoned`,
  `duro_worker_loop_enabled` with both loops at 1, and
  `duro_provisioning_jobs_exhausted`. Prometheus has the three new rules
  loaded and none firing, or firing on real rows, which is reported.
  Contract check: in Prometheus, `count(duro_revocations_abandoned{namespace="duro"})` = 1,
  `count(duro_worker_loop_enabled{namespace="duro"})` = 2 and
  `count(duro_provisioning_jobs_exhausted{namespace="duro"})` = 1. Any other count means
  a rule watches nothing: fix the name before closing. The header of `client-crl-alerts.yaml`
  lists these names as the contract with duro-app.
  Recovery approve, deny or settings self-revoke produce an audit row whose
  actor_id joins to a principal with external_id equal to the authenticated sub,
  checked on the next real event.

## Verification record

Observed 2026-11-28 in `duro-app-wt-half-built`, before the push (input → expected → actual):

- `pnpm typecheck && pnpm lint && pnpm test` on the branch → green → typecheck clean, lint 0 errors (3 warnings, which do not gate), 175 test files and 1673 tests passed on `fbbe80a`. The later fix commits ran their focused suites, and the push gate runs the whole suite on the final tree.
- `updateSettings` on a seeded app (`admin-application.server.test.ts`, real PGlite) → one `application.settings_updated` row with before and after; an audit failure rolls the update back; a missing app writes nothing and fails `ApplicationNotFound` (the route maps it to 404; no route test) → all pass. The same file covers `role.created`, `entitlement.created` and `resource.created`, each with its rollback.
- Recovery approve and deny (`admin.recovery.test.tsx`, real database) → the `actor_id` of `recovery.approved`, `recovery.denied` and the nested `cert.revoked` rows is the principal UUID, with username ≠ sub ≠ UUID, and no mutation without a sub or principal → passed. Self-revoke and admin revoke (`settings.test.ts`, `admin-users.test.ts`) → same → passed.
- Migration 0039 after seeding pre-migration rows (`0039_fail_removed_plugin_jobs.test.ts`) → the gitea-teams connector is disabled, its unfinished jobs are `failed`/5/`plugin removed`, completed history and other connectors are untouched → passed. A late job for an unregistered plugin (`ProvisioningService.server.test.ts`) → terminal after one processing, not in `staleFailedJobs`, counted by `exhaustedJobCount` → passed.
- Pending and abandoned boundaries (`app/worker/revocation-loop.test.ts`, "CrlDbLive on the real schema"; the plan named `CrlDb.server.test.ts`, and the cases sit beside the existing CrlDbLive ones instead) → a row at the cap is abandoned and not pending; a row at cap − 1 is pending; an expired row at the cap is neither → passed. `/metrics` text (`metrics.test.ts`) → one HELP/TYPE pair for `duro_worker_loop_enabled` with both series, and a disabled loop reads 0 → passed. A layer failure or defect sets the loop's Ref to false (`revocation-loop.test.ts`) → passed.
- Browser check (verify-duro-app, browser-check on chrome-devtools, isolated contexts, 1280×800 and 390×844), against a normal dev server and a throwaway copy whose repository calls are forced to fail:

  - normal → no load-error alert, lists rendered, no overflow → as expected;
  - forced failure → `/settings/api-keys` shows "Your API keys could not be loaded…" inside its section with no empty-state text; `/devices` shows both alerts, no empty text, "Add a device" disabled, scrollWidth = clientWidth at 390, and no console errors → as expected.

  Evidence: `~/.claude/greenbelay/attestations/eb7145a5cbe0/`. The run is repeated on the final tree before the push.

- Homelab `tests/prometheus/run.sh` → every file SUCCESS → SUCCESS, including the new `client-crl-alerts` cases (homelab `feat/duro-worker-signal-alerts`).

## Decision log

- 2026-11-28: the S4 relais run's verify successors exited with no outcome on a jammed host, so its kept candidate was applied by hand and verified by the commit gate and the full suite. The S3 and review-fix candidates hit host-slot and disk waits and were landed the same way.
- 2026-11-28: deliberate in implementation review:
  - loader failure flags rather than tagged unions (the reviewed plan chose them);
  - no `FOR UPDATE` on the audit "before" read (one family admin, and the value is audit context);
  - no shared `resolveActorPrincipal` (the three call sites refuse differently);
  - no `aria-describedby` on the disabled issue buttons, and no accessible name on the Alert (greenrack's Alert exposes none);
  - the fleet-pack refresh rides the branch as worktree-task's Start step requires.
- 2026-11-28: `revokeUser` still records the OIDC sub as audit actor and is filed as t23. Admin re-arm of an abandoned revocation is filed as t24.

## Implementation review

- implementation-review (opus): approve-with-changes in 3 rounds. Fixed:

  - the misplaced doc comment and the placeholder test names;
  - a missing app now answers 404 instead of dying;
  - recovery returns its 403s instead of throwing them;
  - the plan records its verification.

  Deliberate: the fleet-pack refresh on the branch.

- backend (opus): approve-with-changes. Fixed: provisioning queries moved to ProvisioningService with DB tests, a typed PluginNotFound pinned by a test, defects disable a loop's gauge, and not-found on updateSettings. Deliberate: no `FOR UPDATE`, and no route-level 404 test.
- lang:typescript (opus): approve-with-changes. Fixed: the typed PluginNotFound, the decoded count, the dropped cast, the squashed cause in the log, and the tag asserted in tests. Deliberate: flags over unions (as the plan chose them), no shared actor helper, the derived `ApplicationUpdate`, and a returned `Response` rather than `data()`.
- react (opus): approve. Fixed: the devices alerts moved first in their Stack. Deliberate: no `aria-describedby`, and no accessible name on the Alert (greenrack's Alert exposes none).

## Outcome

Live 2026-11-29. Order as planned: homelab #1378 merged first (its three new rules were loaded in the cluster before the deploy), then duro-app #201, release v1.69.0 (chart 1.69.0), and homelab #1380 deployed it at 12:44 UTC (HelmRelease `duro.v154`).

- Pre-deploy counts (psql on `duro`) → recorded → 0 abandoned revocations, 0 pending, 0 exhausted provisioning jobs, 0 unfinished gitea-teams jobs.
- Migration 0039 in production → applied, connector disabled → `_migrations` row 39 `fail_removed_plugin_jobs` at 12:44:10 UTC (the web pod; the worker then logged "already applied 39"); the `gitea-teams` connected system is `disabled`.
- Worker `/metrics` after the rollout → the three gauges, both loops at 1 → `duro_revocations_pending 0`, `duro_revocations_abandoned 0`, `duro_worker_loop_enabled{loop="revocation_sweep"} 1`, `{loop="crl_publisher"} 1`, `duro_provisioning_jobs_exhausted 0`.
- Prometheus contract counts → 1, 2, 1 → 1, 2, 1. None of `ClientCertRevocationAbandoned`, `DuroWorkerLoopDisabled` or `DuroProvisioningJobsExhausted` fires.
- Not caused by this change, found during observation: the CRL publisher's cycles fail with `ECONNRESET` on `nas-vault.vault.mesh:15443` from both the web and worker pods. `CrossClusterMeshUnreachable` has been firing since 07:59 UTC, and the last good publish was 02:18; the 08:18 cycle failed on the previous worker (`duro-worker-69886f67b5`, image 1.68.0), before this deploy. `ClientCRLPublishStale` fires about 14:30 if the mesh stays down; the CRL itself is valid until about 2026-12-06. The mesh outage is homelab's, tracked by its own firing alert, outside this plan.
- Still to observe, by 2026-12-13 with t23 (the same audit-actor contract): an audit row from recovery approve or deny, or from settings self-revoke, whose `actor_id` joins to a principal with `external_id` equal to the sub.

<!-- panel: repos=duro-app,homelab adds=contract reviewers=backend,lang:typescript,platform,react,ui-design,po,architect,codex body-sha=a8ead8176cd8 -->
