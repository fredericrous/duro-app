// @vitest-environment node
import { describe, expect } from "vitest"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { makeTestDbLayer } from "~/shared/db/client.server"
import { backfillAccessGrants } from "./membership-provisioning.server"

describe("backfillAccessGrants", () => {
  it.layer(makeTestDbLayer())("backfill", (it) => {
    it.effect(
      "enqueues active grants on the access apps, skips revoked, expired and other apps, reports unresolved",
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name, email)
                   VALUES ('p-admin', 'user', 'admin', 'Admin', 'ad@x'), ('p-alice', 'user', 'alice', 'Alice', 'a@x')`
          yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
                   VALUES ('app-sonarr', 'sonarr', 'Sonarr', 'request', 'p-admin'),
                          ('app-seerr', 'seerr', 'Seerr', 'request', 'p-admin'),
                          ('app-radarr', 'radarr', 'Radarr', 'request', 'p-admin'),
                          ('app-other', 'other', 'Other', 'request', 'p-admin')`
          yield* sql`INSERT INTO roles (id, application_id, slug, display_name)
                   VALUES ('role-sonarr', 'app-sonarr', 'viewer', 'Viewer'),
                          ('role-radarr', 'app-radarr', 'viewer', 'Viewer'),
                          ('role-other', 'app-other', 'viewer', 'Viewer')`
          yield* sql`INSERT INTO entitlements (id, application_id, slug, display_name)
                   VALUES ('ent-seerr', 'app-seerr', 'access', 'Access')`
          yield* sql`INSERT INTO connected_systems (id, application_id, connector_type, config, status, plugin_slug, plugin_version)
                   VALUES ('cs-sonarr', 'app-sonarr', 'plugin', '{}'::jsonb, 'active', 'p', '1.0.0'),
                          ('cs-seerr', 'app-seerr', 'plugin', '{}'::jsonb, 'active', 'p', '1.0.0'),
                          ('cs-other', 'app-other', 'plugin', '{}'::jsonb, 'active', 'p', '1.0.0')`
          yield* sql`INSERT INTO grants (id, principal_id, role_id, entitlement_id, granted_by, revoked_at, expires_at)
                   VALUES ('g-role', 'p-alice', 'role-sonarr', NULL, 'p-admin', NULL, NULL),
                          ('g-ent', 'p-alice', NULL, 'ent-seerr', 'p-admin', NULL, NULL),
                          ('g-revoked', 'p-alice', 'role-sonarr', NULL, 'p-admin', NOW(), NULL),
                          ('g-expired', 'p-alice', 'role-sonarr', NULL, 'p-admin', NULL, NOW() - INTERVAL '1 day'),
                          ('g-other', 'p-alice', 'role-other', NULL, 'p-admin', NULL, NULL),
                          ('g-unresolved', 'p-alice', 'role-radarr', NULL, 'p-admin', NULL, NULL)`

          const report = yield* backfillAccessGrants(sql)
          const jobs = yield* sql<{ grantId: string }>`SELECT grant_id FROM provisioning_jobs ORDER BY grant_id`

          expect(report.grantsEnqueued).toBe(2)
          expect(report.jobsEnqueued).toBe(2)
          expect(report.unresolved).toEqual([{ grantId: "g-unresolved", applicationSlug: "radarr" }])
          expect(jobs.map((job) => job.grantId)).toEqual(["g-ent", "g-role"])
        }),
    )

    it.effect("a grant whose app gets its connected system after the first pass is provisioned by the next pass", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name, email)
                   VALUES ('p-admin3', 'user', 'admin3', 'Admin', 'ad3@x'), ('p-carol', 'user', 'carol', 'Carol', 'c@x')`
        yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
                   VALUES ('app-qbit', 'qbittorrent', 'qBittorrent', 'request', 'p-admin3')`
        yield* sql`INSERT INTO roles (id, application_id, slug, display_name)
                   VALUES ('role-qbit', 'app-qbit', 'viewer', 'Viewer')`
        yield* sql`INSERT INTO grants (id, principal_id, role_id, granted_by)
                   VALUES ('g-qbit', 'p-carol', 'role-qbit', 'p-admin3')`

        const beforeSync = yield* backfillAccessGrants(sql)
        yield* sql`INSERT INTO connected_systems (id, application_id, connector_type, config, status, plugin_slug, plugin_version)
                   VALUES ('cs-qbit', 'app-qbit', 'plugin', '{}'::jsonb, 'active', 'p', '1.0.0')`
        const afterSync = yield* backfillAccessGrants(sql)
        const jobs = yield* sql<{ id: string }>`SELECT id FROM provisioning_jobs WHERE grant_id = 'g-qbit'`

        expect(beforeSync.unresolved.map((grant) => grant.grantId)).toContain("g-qbit")
        expect(afterSync.unresolved.map((grant) => grant.grantId)).not.toContain("g-qbit")
        expect(jobs).toHaveLength(1)
      }),
    )

    it.effect("a second run adds no jobs, so a restart or another replica does not grow the table", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name, email)
                   VALUES ('p-admin2', 'user', 'admin2', 'Admin', 'ad2@x'), ('p-bob', 'user', 'bob', 'Bob', 'b@x')`
        yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
                   VALUES ('app-prowlarr', 'prowlarr', 'Prowlarr', 'request', 'p-admin2')`
        yield* sql`INSERT INTO roles (id, application_id, slug, display_name)
                   VALUES ('role-prowlarr', 'app-prowlarr', 'viewer', 'Viewer')`
        yield* sql`INSERT INTO connected_systems (id, application_id, connector_type, config, status, plugin_slug, plugin_version)
                   VALUES ('cs-prowlarr', 'app-prowlarr', 'plugin', '{}'::jsonb, 'active', 'p', '1.0.0')`
        yield* sql`INSERT INTO grants (id, principal_id, role_id, granted_by)
                   VALUES ('g-prowlarr', 'p-bob', 'role-prowlarr', 'p-admin2')`

        const first = yield* backfillAccessGrants(sql)
        const second = yield* backfillAccessGrants(sql)
        const jobs = yield* sql<{ id: string }>`SELECT id FROM provisioning_jobs WHERE grant_id = 'g-prowlarr'`

        expect(first.grantsEnqueued).toBeGreaterThanOrEqual(1)
        expect(second.grantsEnqueued).toBe(0)
        expect(second.jobsEnqueued).toBe(0)
        expect(second.grantsAlreadyProvisioned).toBeGreaterThanOrEqual(1)
        expect(jobs).toHaveLength(1)
      }),
    )
  })

  it.layer(makeTestDbLayer())("backfill, failed jobs", (it) => {
    it.effect("a grant whose provision job failed is left to the worker's retries, not enqueued again", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name, email)
                   VALUES ('p-admin4', 'user', 'admin4', 'Admin', 'ad4@x'), ('p-dave', 'user', 'dave', 'Dave', 'd@x')`
        yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
                   VALUES ('app-radarr2', 'radarr', 'Radarr', 'request', 'p-admin4')`
        yield* sql`INSERT INTO roles (id, application_id, slug, display_name)
                   VALUES ('role-radarr2', 'app-radarr2', 'viewer', 'Viewer')`
        yield* sql`INSERT INTO connected_systems (id, application_id, connector_type, config, status, plugin_slug, plugin_version)
                   VALUES ('cs-radarr2', 'app-radarr2', 'plugin', '{}'::jsonb, 'active', 'p', '1.0.0')`
        yield* sql`INSERT INTO grants (id, principal_id, role_id, granted_by)
                   VALUES ('g-failed', 'p-dave', 'role-radarr2', 'p-admin4')`
        yield* sql`INSERT INTO provisioning_jobs (connected_system_id, grant_id, operation, status)
                   VALUES ('cs-radarr2', 'g-failed', 'provision', 'failed')`

        const report = yield* backfillAccessGrants(sql)
        const jobs = yield* sql<{ id: string }>`SELECT id FROM provisioning_jobs WHERE grant_id = 'g-failed'`

        expect(report.grantsAlreadyProvisioned).toBeGreaterThanOrEqual(1)
        expect(jobs).toHaveLength(1)
      }),
    )
  })
})
