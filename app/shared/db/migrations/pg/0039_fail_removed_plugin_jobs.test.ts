// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { Effect, Layer, ManagedRuntime } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { makeTestDbLayer } from "~/shared/db/client.server"
import { ProvisioningService, ProvisioningServiceLive } from "~/shared/governance/ProvisioningService.server"
import m0039 from "./0039_fail_removed_plugin_jobs"

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const runtime = ManagedRuntime.make(ProvisioningServiceLive.pipe(Layer.provideMerge(makeTestDbLayer())))

beforeAll(async () => {
  await runtime.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name, email)
                 VALUES ('p-alice', 'user', 'alice-sub', 'Alice', 'a@x'),
                        ('p-admin', 'user', 'admin', 'Admin', 'ad@x')`
      yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
                 VALUES ('app-gitea', 'app-gitea', 'Gitea', 'request', 'p-admin'),
                        ('app-other', 'app-other', 'Other', 'request', 'p-admin')`
      yield* sql`INSERT INTO roles (id, application_id, slug, display_name)
                 VALUES ('role-gitea', 'app-gitea', 'editor', 'Editor'),
                        ('role-other', 'app-other', 'editor', 'Editor')`
      yield* sql`INSERT INTO grants (id, principal_id, role_id, granted_by, created_at)
                 VALUES ('g-gitea', 'p-alice', 'role-gitea', 'p-admin', NOW()),
                        ('g-other', 'p-alice', 'role-other', 'p-admin', NOW())`
      yield* sql`INSERT INTO connected_systems (id, application_id, connector_type, config, status, plugin_slug, plugin_version)
                 VALUES ('cs-gitea', 'app-gitea', 'plugin', '{}'::jsonb, 'active', 'gitea-teams', '1.0.0'),
                        ('cs-other', 'app-other', 'plugin', '{}'::jsonb, 'active', 'forgejo-teams', '1.0.0')`
      yield* sql`INSERT INTO provisioning_jobs (id, connected_system_id, grant_id, operation, status, attempts, completed_at)
                 VALUES ('j-pending', 'cs-gitea', 'g-gitea', 'provision', 'pending', 0, NULL),
                        ('j-running', 'cs-gitea', 'g-gitea', 'provision', 'running', 1, NULL),
                        ('j-failed', 'cs-gitea', 'g-gitea', 'provision', 'failed', 2, NULL),
                        ('j-done', 'cs-gitea', 'g-gitea', 'provision', 'completed', 1, NOW()),
                        ('j-other', 'cs-other', 'g-other', 'provision', 'pending', 0, NULL)`
      yield* m0039
    }) as Effect.Effect<void, never, never>,
  )
})

afterAll(async () => {
  await runtime.dispose()
})

const query = <A>(run: (sql: SqlClient.SqlClient) => Effect.Effect<A, unknown>) =>
  runtime.runPromise(
    Effect.gen(function* () {
      return yield* run(yield* SqlClient.SqlClient)
    }) as Effect.Effect<A, never, never>,
  )

describe("migration 0039 fail_removed_plugin_jobs", () => {
  it("disables the gitea-teams connector and leaves other connectors alone", async () => {
    const rows = await query(
      (sql) => sql<{ id: string; status: string }>`SELECT id, status FROM connected_systems ORDER BY id`,
    )
    expect(rows).toEqual([
      { id: "cs-gitea", status: "disabled" },
      { id: "cs-other", status: "active" },
    ])
  })

  it("fails unfinished jobs terminally and keeps completed history and other jobs", async () => {
    const rows = await query(
      (sql) =>
        sql<{ id: string; status: string; attempts: number; lastError: string | null }>`
          SELECT id, status, attempts, last_error FROM provisioning_jobs ORDER BY id`,
    )
    const removed = { status: "failed", attempts: 5, lastError: "plugin removed" }
    expect(rows).toEqual([
      { id: "j-done", status: "completed", attempts: 1, lastError: null },
      { id: "j-failed", ...removed },
      { id: "j-other", status: "pending", attempts: 0, lastError: null },
      { id: "j-pending", ...removed },
      { id: "j-running", ...removed },
    ])
  })

  it("enqueues no job for the disabled connector on grant activation", async () => {
    const jobIds = await runtime.runPromise(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        return yield* provisioning.onGrantActivated("g-gitea")
      }) as Effect.Effect<string[], never, ProvisioningService>,
    )
    expect(jobIds).toEqual([])
  })
})
