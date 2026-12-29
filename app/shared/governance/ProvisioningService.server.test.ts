// @vitest-environment node
import { describe, expect, it, vi, beforeEach, afterAll } from "vitest"
import { Effect, Layer, ManagedRuntime } from "effect"
import { FetchHttpClient } from "@effect/platform"
import * as SqlClient from "@effect/sql/SqlClient"
import { makeTestDbLayer } from "~/shared/db/client.server"

// First-test PGlite + 16-migration init still costs ~5-15s under suite
// concurrency, even though subsequent tests reuse the shared runtime.
// Bump the file's test timeout to absorb the cold start.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

import {
  ProvisioningService,
  ProvisioningServiceLive,
  exhaustedJobCount,
  staleFailedJobs,
} from "./ProvisioningService.server"
import m0039 from "~/shared/db/migrations/pg/0039_fail_removed_plugin_jobs"
import { PluginHost } from "~/shared/plugins/PluginHost.server"
import { PluginHostError, PluginNotFound } from "~/shared/plugins/errors"

// ---------------------------------------------------------------------------
// Shared mutable PluginHost stub + shared ManagedRuntime
// ---------------------------------------------------------------------------
//
// Each test used to spin up its own ManagedRuntime (~1.5s PGlite + 16
// migrations); ~11 tests × 1.5s = ~16s of overhead. We share one runtime
// across the file by routing every PluginHost call through a mutable
// `currentHostBehaviour` flag + a `hostCalls` array that tests reset in
// beforeEach.

interface HostCall {
  method: "runProvision" | "runDeprovision"
  pluginSlug: string
  grantId: string
  connectedSystemId: string
}

let currentHostShouldFail = false
let currentHostPluginMissing = false
const sharedHostCalls: HostCall[] = []

function makeHostStub(opts: { fail?: boolean; pluginMissing?: boolean } = {}): { layer: null; calls: HostCall[] } {
  // Reset shared state, return a reference to the (still-shared) calls
  // array so existing tests asserting `expect(calls).toEqual(...)` still
  // work. The `layer` field is kept for back-compat with the previous
  // tuple shape; it's no longer used since the SharedHostLayer is baked
  // into the shared runtime.
  currentHostShouldFail = opts.fail ?? false
  currentHostPluginMissing = opts.pluginMissing ?? false
  sharedHostCalls.length = 0
  return { layer: null, calls: sharedHostCalls }
}

const SharedHostLayer = Layer.succeed(PluginHost, {
  runProvision: (pluginSlug: string, grantId: string, connectedSystemId: string, _memberPrincipalId: string | null) => {
    sharedHostCalls.push({ method: "runProvision", pluginSlug, grantId, connectedSystemId })
    return currentHostPluginMissing
      ? Effect.fail(new PluginNotFound({ slug: pluginSlug }))
      : currentHostShouldFail
        ? Effect.fail(new PluginHostError({ pluginSlug, grantId, message: "boom" }))
        : Effect.void
  },
  runDeprovision: (
    pluginSlug: string,
    grantId: string,
    connectedSystemId: string,
    _memberPrincipalId: string | null,
  ) => {
    sharedHostCalls.push({ method: "runDeprovision", pluginSlug, grantId, connectedSystemId })
    return currentHostPluginMissing
      ? Effect.fail(new PluginNotFound({ slug: pluginSlug }))
      : currentHostShouldFail
        ? Effect.fail(new PluginHostError({ pluginSlug, grantId, message: "boom" }))
        : Effect.void
  },
})

// Single shared ManagedRuntime — built once, torn down at file end.
let sharedRuntime: ManagedRuntime.ManagedRuntime<unknown, unknown> | null = null
function makeRuntime(_unused?: unknown): ManagedRuntime.ManagedRuntime<unknown, unknown> {
  if (!sharedRuntime) {
    const layer = ProvisioningServiceLive.pipe(
      Layer.provideMerge(makeTestDbLayer()),
      Layer.provideMerge(SharedHostLayer),
      Layer.provide(FetchHttpClient.layer),
    )
    sharedRuntime = ManagedRuntime.make(layer) as ManagedRuntime.ManagedRuntime<unknown, unknown>
  }
  return sharedRuntime
}

afterAll(async () => {
  if (sharedRuntime) {
    await sharedRuntime.dispose()
    sharedRuntime = null
  }
})

beforeEach(async () => {
  if (sharedRuntime) {
    await sharedRuntime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`TRUNCATE
          provisioning_jobs, connector_mappings, connected_systems,
          api_keys, audit_events, access_invitations,
          request_approvals, access_requests, approval_policies,
          grants, role_entitlements, entitlements, roles, resources,
          group_mappings, applications, group_memberships, principals,
          invites, user_revocations, user_preferences, user_certificates
          RESTART IDENTITY CASCADE`
      }) as Effect.Effect<void, never, never>,
    )
  }
})

// ---------------------------------------------------------------------------
// Seed: app + role + grant + connected_system. Variants control
// connector_type + config.
// ---------------------------------------------------------------------------

interface SeedOpts {
  /** "plugin" | "http" | "ldap" etc — drives processJobInternal dispatch. */
  connectorType?: "plugin" | "http" | "ldap" | "scim" | "webhook"
  pluginSlug?: string
  /** Connected system config JSON. Default "{}". */
  config?: string
  /** Status of the connected system. Default "active". */
  systemStatus?: "active" | "disabled" | "error"
  /** Insert a second connected_system on the same app — exercises enqueue-for-all. */
  twoSystems?: boolean
}

const seed = (opts: SeedOpts = {}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name, email)
               VALUES ('p-alice', 'user', 'alice-sub', 'Alice', 'a@x'),
                      ('p-admin', 'user', 'admin', 'Admin', 'ad@x')`
    yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
               VALUES ('app-1', 'app-1', 'App 1', 'request', 'p-admin')`
    yield* sql`INSERT INTO roles (id, application_id, slug, display_name)
               VALUES ('role-editor', 'app-1', 'editor', 'Editor')`
    yield* sql`INSERT INTO grants (id, principal_id, role_id, granted_by, created_at)
               VALUES ('g-1', 'p-alice', 'role-editor', 'p-admin', NOW())`

    const ct = opts.connectorType ?? "plugin"
    const cfg = opts.config ?? "{}"
    const status = opts.systemStatus ?? "active"
    if (ct === "plugin") {
      yield* sql`INSERT INTO connected_systems
                 (id, application_id, connector_type, config, status, plugin_slug, plugin_version)
                 VALUES ('cs-1', 'app-1', 'plugin', ${cfg}::jsonb, ${status},
                         ${opts.pluginSlug ?? "fake-plugin"}, '1.0.0')`
    } else {
      yield* sql`INSERT INTO connected_systems
                 (id, application_id, connector_type, config, status)
                 VALUES ('cs-1', 'app-1', ${ct}, ${cfg}::jsonb, ${status})`
    }

    if (opts.twoSystems) {
      yield* sql`INSERT INTO connected_systems
                 (id, application_id, connector_type, config, status, plugin_slug, plugin_version)
                 VALUES ('cs-2', 'app-1', 'plugin', '{}'::jsonb, 'active', 'fake-plugin', '1.0.0')`
    }
  }) as Effect.Effect<void, never, never>

// ---------------------------------------------------------------------------
// onGrantActivated / onGrantRevoked — enqueue jobs
// ---------------------------------------------------------------------------

describe("ProvisioningService — onGrantActivated / onGrantRevoked", () => {
  it("enqueues one provisioning job per active connected_system for the grant's app", async () => {
    const { layer } = makeHostStub()
    const rt = makeRuntime(layer)
    await rt.runPromise(seed({ twoSystems: true }))

    const jobIds = await rt.runPromise(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        return yield* provisioning.onGrantActivated("g-1")
      }),
    )

    expect(jobIds).toHaveLength(2)

    // Verify the rows landed with `operation='provision'` and `status='pending'`.
    const rows = await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql<{ operation: string; status: string; grantId: string }>`
          SELECT operation, status, grant_id FROM provisioning_jobs ORDER BY created_at ASC`
      }) as Effect.Effect<Array<{ operation: string; status: string; grantId: string }>, never, never>,
    )
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.operation === "provision")).toBe(true)
    expect(rows.every((r) => r.status === "pending")).toBe(true)
    expect(rows.every((r) => r.grantId === "g-1")).toBe(true)
  })

  it("onGrantRevoked enqueues with operation='deprovision'", async () => {
    const { layer } = makeHostStub()
    const rt = makeRuntime(layer)
    await rt.runPromise(seed())

    await rt.runPromise(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        return yield* provisioning.onGrantRevoked("g-1")
      }),
    )

    const rows = await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql<{ operation: string }>`SELECT operation FROM provisioning_jobs`
      }) as Effect.Effect<Array<{ operation: string }>, never, never>,
    )
    expect(rows[0]?.operation).toBe("deprovision")
  })

  it("skips disabled connected systems", async () => {
    const { layer } = makeHostStub()
    const rt = makeRuntime(layer)
    await rt.runPromise(seed({ systemStatus: "disabled" }))

    const jobIds = await rt.runPromise(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        return yield* provisioning.onGrantActivated("g-1")
      }),
    )
    expect(jobIds).toEqual([]) // findConnectedSystems filters status='active'
  })
})

// ---------------------------------------------------------------------------
// processJob — dispatch on connector_type
// ---------------------------------------------------------------------------

describe("ProvisioningService — processJob dispatch", () => {
  it("dispatches connector_type='plugin' jobs into PluginHost.runProvision", async () => {
    const { layer, calls } = makeHostStub()
    const rt = makeRuntime(layer)
    await rt.runPromise(seed())

    // Manually enqueue a job (skip onGrantActivated for isolation).
    const jobId = await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ id: string }>`
          INSERT INTO provisioning_jobs (connected_system_id, grant_id, operation)
          VALUES ('cs-1', 'g-1', 'provision') RETURNING id`
        return rows[0].id
      }) as Effect.Effect<string, never, never>,
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        return yield* provisioning.processJob(jobId)
      }),
    )

    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual({
      method: "runProvision",
      pluginSlug: "fake-plugin",
      grantId: "g-1",
      connectedSystemId: "cs-1",
    })

    // Status should be 'completed' on success.
    const status = await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ status: string }>`
          SELECT status FROM provisioning_jobs WHERE id = ${jobId}`
        return rows[0].status
      }) as Effect.Effect<string, never, never>,
    )
    expect(status).toBe("completed")
  })

  it("fails a job terminally when its plugin is no longer registered", async () => {
    const { layer } = makeHostStub({ pluginMissing: true })
    const rt = makeRuntime(layer)
    await rt.runPromise(seed({ pluginSlug: "gitea-teams" }))

    const jobId = await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ id: string }>`
          INSERT INTO provisioning_jobs (connected_system_id, grant_id, operation)
          VALUES ('cs-1', 'g-1', 'provision') RETURNING id`
        return rows[0].id
      }) as Effect.Effect<string, never, never>,
    )

    const exit = await rt.runPromiseExit(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        return yield* provisioning.processJob(jobId)
      }),
    )
    expect(exit._tag).toBe("Failure")

    const row = await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ status: string; attempts: number; lastError: string | null }>`
          SELECT status, attempts, last_error FROM provisioning_jobs WHERE id = ${jobId}`
        // The worker's stale-retry query: failed, older than 5 minutes, attempts < 5.
        const requeueable = yield* sql`
          SELECT id FROM provisioning_jobs WHERE id = ${jobId} AND status = 'failed' AND attempts < 5`
        return { ...rows[0], requeueable: requeueable.length }
      }) as Effect.Effect<
        { status: string; attempts: number; lastError: string | null; requeueable: number },
        never,
        never
      >,
    )
    expect(row).toEqual({ status: "failed", attempts: 5, lastError: "plugin removed", requeueable: 0 })
  })

  it("lists only retryable failed jobs as stale and counts terminal ones as exhausted", async () => {
    makeHostStub({ pluginMissing: true })
    const rt = makeRuntime()
    await rt.runPromise(seed())

    await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO connected_systems
                   (id, application_id, connector_type, config, status, plugin_slug, plugin_version)
                   VALUES ('cs-removed', 'app-1', 'plugin', '{}'::jsonb, 'active', 'gitea-teams', '1.0.0')`
        yield* sql`INSERT INTO provisioning_jobs (id, connected_system_id, grant_id, operation, status, attempts)
                   VALUES ('j-retryable', 'cs-1', 'g-1', 'provision', 'failed', 2),
                          ('j-last-chance', 'cs-1', 'g-1', 'provision', 'failed', 4),
                          ('j-by-migration', 'cs-removed', 'g-1', 'provision', 'pending', 0),
                          ('j-by-not-found', 'cs-1', 'g-1', 'provision', 'pending', 0)`
        yield* m0039
      }) as Effect.Effect<void, never, never>,
    )
    await rt.runPromiseExit(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        return yield* provisioning.processJob("j-by-not-found")
      }),
    )
    await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`UPDATE provisioning_jobs SET created_at = NOW() - INTERVAL '1 hour'`
      }) as Effect.Effect<void, never, never>,
    )

    const staleIds = await rt.runPromise(
      staleFailedJobs(10).pipe(Effect.map((jobs) => jobs.map((job) => job.id).sort())) as Effect.Effect<
        string[],
        never,
        never
      >,
    )
    expect(staleIds).toEqual(["j-last-chance", "j-retryable"])
    expect(await rt.runPromise(exhaustedJobCount() as Effect.Effect<number, never, never>)).toBe(2)
  })

  it("marks the job 'failed' + records last_error when PluginHost fails", async () => {
    const { layer } = makeHostStub({ fail: true })
    const rt = makeRuntime(layer)
    await rt.runPromise(seed())

    const jobId = await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ id: string }>`
          INSERT INTO provisioning_jobs (connected_system_id, grant_id, operation)
          VALUES ('cs-1', 'g-1', 'provision') RETURNING id`
        return rows[0].id
      }) as Effect.Effect<string, never, never>,
    )

    // processJob surfaces the error AFTER onExit has marked the row 'failed'.
    // runPromiseExit lets us assert both: dispatch failed AND the row was
    // recorded as failed via the cleanup branch.
    const exit = await rt.runPromiseExit(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        return yield* provisioning.processJob(jobId)
      }),
    )
    expect(exit._tag).toBe("Failure")

    const row = await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ status: string; lastError: string | null }>`
          SELECT status, last_error FROM provisioning_jobs WHERE id = ${jobId}`
        return rows[0]
      }) as Effect.Effect<{ status: string; lastError: string | null }, never, never>,
    )
    expect(row.status).toBe("failed")
    expect(row.lastError).toBeTruthy()
  })

  it("dispatches connector_type='http' to executeHttpConnector (fails when URL not configured)", async () => {
    const { layer } = makeHostStub()
    const rt = makeRuntime(layer)
    // HTTP connector with no provisionUrl in config → executeHttpConnector throws.
    await rt.runPromise(seed({ connectorType: "http", config: "{}" }))

    const jobId = await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ id: string }>`
          INSERT INTO provisioning_jobs (connected_system_id, grant_id, operation)
          VALUES ('cs-1', 'g-1', 'provision') RETURNING id`
        return rows[0].id
      }) as Effect.Effect<string, never, never>,
    )

    const exit = await rt.runPromiseExit(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        return yield* provisioning.processJob(jobId)
      }),
    )
    expect(exit._tag).toBe("Failure")

    // Missing URL → onExit marks 'failed'.
    const row = await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ status: string; lastError: string | null }>`
          SELECT status, last_error FROM provisioning_jobs WHERE id = ${jobId}`
        return rows[0]
      }) as Effect.Effect<{ status: string; lastError: string | null }, never, never>,
    )
    expect(row.status).toBe("failed")
    expect(row.lastError).toMatch(/No provision URL configured|HTTP connector failed/i)
  })

  it("fails with 'Connector type not implemented' for unknown connector_type", async () => {
    const { layer } = makeHostStub()
    const rt = makeRuntime(layer)
    // Use 'scim' (passes the CHECK constraint, but ProvisioningService doesn't dispatch it).
    await rt.runPromise(seed({ connectorType: "scim" }))

    const jobId = await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ id: string }>`
          INSERT INTO provisioning_jobs (connected_system_id, grant_id, operation)
          VALUES ('cs-1', 'g-1', 'provision') RETURNING id`
        return rows[0].id
      }) as Effect.Effect<string, never, never>,
    )

    const exit = await rt.runPromiseExit(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        return yield* provisioning.processJob(jobId)
      }),
    )
    expect(exit._tag).toBe("Failure")

    const row = await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ status: string; lastError: string | null }>`
          SELECT status, last_error FROM provisioning_jobs WHERE id = ${jobId}`
        return rows[0]
      }) as Effect.Effect<{ status: string; lastError: string | null }, never, never>,
    )
    expect(row.status).toBe("failed")
    expect(row.lastError).toMatch(/not implemented/i)
  })
})

// ---------------------------------------------------------------------------
// Idempotency + processNextPending
// ---------------------------------------------------------------------------

describe("ProvisioningService — idempotency + processNextPending", () => {
  it("is a no-op on already-completed jobs (idempotent re-run)", async () => {
    const { layer, calls } = makeHostStub()
    const rt = makeRuntime(layer)
    await rt.runPromise(seed())

    const jobId = await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ id: string }>`
          INSERT INTO provisioning_jobs (connected_system_id, grant_id, operation, status, completed_at)
          VALUES ('cs-1', 'g-1', 'provision', 'completed', NOW()) RETURNING id`
        return rows[0].id
      }) as Effect.Effect<string, never, never>,
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        return yield* provisioning.processJob(jobId)
      }),
    )

    expect(calls).toHaveLength(0) // PluginHost never invoked
  })

  it("does not re-dispatch a job already claimed as 'running' (atomic-claim guard)", async () => {
    const { calls } = makeHostStub()
    const rt = makeRuntime()
    await rt.runPromise(seed())

    // A job another dispatcher already claimed (running). The conditional claim
    // (UPDATE ... WHERE status='pending') must fail, so PluginHost is never hit
    // — this is what prevents the web fast-path + worker from double-processing.
    const jobId = await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ id: string }>`
          INSERT INTO provisioning_jobs (connected_system_id, grant_id, operation, status, started_at)
          VALUES ('cs-1', 'g-1', 'provision', 'running', NOW()) RETURNING id`
        return rows[0].id
      }) as Effect.Effect<string, never, never>,
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        return yield* provisioning.processJob(jobId)
      }),
    )

    expect(calls).toHaveLength(0) // claim failed → no duplicate dispatch
  })

  it("processNextPending picks up the oldest pending job", async () => {
    const { layer, calls } = makeHostStub()
    const rt = makeRuntime(layer)
    await rt.runPromise(seed())
    await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO provisioning_jobs (id, connected_system_id, grant_id, operation, status, created_at)
                   VALUES ('j-old', 'cs-1', 'g-1', 'provision', 'pending', NOW() - INTERVAL '1 hour'),
                          ('j-new', 'cs-1', 'g-1', 'provision', 'pending', NOW())`
      }) as Effect.Effect<void, never, never>,
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        return yield* provisioning.processNextPending()
      }),
    )

    // Only the older job got dispatched.
    expect(calls).toHaveLength(1)
    const status = await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ id: string; status: string }>`
          SELECT id, status FROM provisioning_jobs ORDER BY created_at ASC`
        return rows
      }) as Effect.Effect<Array<{ id: string; status: string }>, never, never>,
    )
    expect(status[0]).toEqual({ id: "j-old", status: "completed" })
    expect(status[1]).toEqual({ id: "j-new", status: "pending" })
  })

  it("processNextPending is a no-op when there are no pending rows", async () => {
    const { layer, calls } = makeHostStub()
    const rt = makeRuntime(layer)
    await rt.runPromise(seed())
    // Pre-existing completed row only.
    await rt.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO provisioning_jobs (connected_system_id, grant_id, operation, status, completed_at)
                   VALUES ('cs-1', 'g-1', 'provision', 'completed', NOW())`
      }) as Effect.Effect<void, never, never>,
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        return yield* provisioning.processNextPending()
      }),
    )
    expect(calls).toHaveLength(0)
  })
})

describe("ProvisioningService — group grant expansion", () => {
  const seedGroupGrant = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name, email)
               VALUES ('p-admin', 'user', 'admin', 'Admin', 'ad@x'),
                      ('p-alice', 'user', 'alice-sub', 'Alice', 'a@x'),
                      ('p-bob', 'user', 'bob-sub', 'Bob', 'b@x')`
    yield* sql`INSERT INTO principals (id, principal_type, display_name) VALUES ('g-media', 'group', 'Media')`
    yield* sql`INSERT INTO group_memberships (group_id, member_id) VALUES ('g-media', 'p-alice'), ('g-media', 'p-bob')`
    yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
               VALUES ('app-1', 'sonarr', 'Sonarr', 'request', 'p-admin')`
    yield* sql`INSERT INTO roles (id, application_id, slug, display_name) VALUES ('role-1', 'app-1', 'viewer', 'Viewer')`
    yield* sql`INSERT INTO grants (id, principal_id, role_id, granted_by) VALUES ('g-1', 'g-media', 'role-1', 'p-admin')`
    yield* sql`INSERT INTO connected_systems (id, application_id, connector_type, config, status, plugin_slug, plugin_version)
               VALUES ('cs-1', 'app-1', 'plugin', '{}'::jsonb, 'active', 'lldap-group-membership', '1.0.0')`
  }) as Effect.Effect<void, never, never>

  const jobMembers = (operation: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* sql<{ memberPrincipalId: string | null }>`
        SELECT member_principal_id FROM provisioning_jobs WHERE operation = ${operation} ORDER BY member_principal_id`
      return rows.map((row) => row.memberPrincipalId)
    }) as Effect.Effect<Array<string | null>, never, never>

  it("enqueues one provision job per member carrying the member principal id", async () => {
    makeHostStub()
    const rt = makeRuntime()
    await rt.runPromise(seedGroupGrant)
    const jobIds = await rt.runPromise(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        return yield* provisioning.onGrantActivated("g-1")
      }),
    )
    expect(jobIds).toHaveLength(2)
    expect(await rt.runPromise(jobMembers("provision"))).toEqual(["p-alice", "p-bob"])
  })

  it("still deprovisions every member when the membership rows are gone by the time the jobs run", async () => {
    makeHostStub()
    const rt = makeRuntime()
    await rt.runPromise(seedGroupGrant)
    await rt.runPromise(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        yield* provisioning.onGrantActivated("g-1")
        const sql = yield* SqlClient.SqlClient
        yield* sql`DELETE FROM group_memberships WHERE group_id = 'g-media'`
        yield* sql`UPDATE grants SET revoked_at = NOW() WHERE id = 'g-1'`
        yield* provisioning.onGrantRevoked("g-1")
      }) as Effect.Effect<void, never, never>,
    )
    expect(await rt.runPromise(jobMembers("deprovision"))).toEqual(["p-alice", "p-bob"])
  })

  it("does not let one failing member job block the others", async () => {
    const { calls } = makeHostStub()
    const rt = makeRuntime()
    await rt.runPromise(seedGroupGrant)
    await rt.runPromise(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        return yield* provisioning.onGrantActivated("g-1")
      }),
    )
    currentHostShouldFail = true
    const failedRun = await rt.runPromiseExit(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        yield* provisioning.processNextPending()
      }),
    )
    currentHostShouldFail = false
    await rt.runPromise(
      Effect.gen(function* () {
        const provisioning = yield* ProvisioningService
        yield* provisioning.processNextPending()
      }),
    )
    const statuses = await rt.runPromise(
      Effect.gen(function* () {
        const db = yield* SqlClient.SqlClient
        return yield* db<{ status: string }>`SELECT status FROM provisioning_jobs ORDER BY status`
      }) as Effect.Effect<Array<{ status: string }>, never, never>,
    )
    expect(failedRun._tag).toBe("Failure")
    expect(statuses.map((row) => row.status)).toEqual(["completed", "failed"])
    expect(calls).toHaveLength(2)
  })
})
