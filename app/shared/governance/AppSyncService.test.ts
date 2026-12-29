// Stays in the default jsdom env — this file spins up its own
// setupServer() alongside the global central MSW server in setup.ts,
// and the two-server fetch interception chain has subtle ordering
// issues under the node env in this MSW version.
//
// Set operator URL before module imports read config
process.env.OPERATOR_API_URL = "http://operator.test:9090"

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest"
import { Context, Effect, Layer, Logger } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"

// PGlite migration + truncation takes ~2-3s per test under parallel load.
// Default 5s timeout is too tight when many test files run concurrently.
vi.setConfig({ testTimeout: 30000 })
import { http, HttpResponse } from "msw"
import { setupServer } from "msw/node"
import { FetchHttpClient } from "@effect/platform"
import { AppSyncService, AppSyncServiceLive } from "./AppSyncService.server"
import { OperatorClient, OperatorClientLive, type ClusterApp } from "~/shared/services/OperatorClient.server"
import { ApplicationRepo, ApplicationRepoLive } from "./ApplicationRepo.server"
import { RbacRepo, RbacRepoLive, RbacRepoError } from "./RbacRepo.server"
import { ConnectedSystemRepo, ConnectedSystemRepoLive } from "./ConnectedSystemRepo.server"
import { ConnectorMappingRepo, ConnectorMappingRepoLive } from "./ConnectorMappingRepo.server"
import { PluginRegistryLive } from "~/shared/plugins/PluginRegistry.server"
import { makeTestDbLayer } from "~/shared/db/client.server"
import { ACCESS_ENTITLEMENT, STARTER_ENTITLEMENTS, STARTER_ROLES } from "./defaultRbac"

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const clusterApps: ClusterApp[] = [
  {
    id: "jellyfin",
    name: "Jellyfin",
    url: "https://jellyfin.local",
    category: "media",
    groups: ["media"],
    priority: 10,
  },
  { id: "gitea", name: "Gitea", url: "https://gitea.local", category: "dev", groups: ["dev"], priority: 20 },
  {
    id: "grafana",
    name: "Grafana",
    url: "https://grafana.local",
    category: "monitoring",
    groups: ["admin"],
    priority: 30,
  },
]

// ---------------------------------------------------------------------------
// Layer composition — real DB via PGlite, only OperatorClient is stubbed.
// ---------------------------------------------------------------------------

type OperatorClientService = Context.Tag.Service<typeof OperatorClient>

const stubOperatorClient = (apps: ClusterApp[], etag = "etag-1"): OperatorClientService => ({
  listApps: () => Effect.succeed(apps),
  listAppsIfChanged: (seen) =>
    Effect.succeed(seen === etag ? { changed: false as const } : { changed: true as const, apps, etag }),
})

/**
 * Build a full layer for a single test. PGlite is fresh per test (truncated
 * in makeTestDbLayer), so tests don't share state.
 */
function layersFor(operatorApps: ClusterApp[]) {
  // AppSyncServiceLive resolves its dependencies at layer build (Layer.effect),
  // so provideMerge them in — merged back so tests can still yield the repos.
  return AppSyncServiceLive.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(OperatorClient, stubOperatorClient(operatorApps)),
        ApplicationRepoLive,
        RbacRepoLive,
        ConnectedSystemRepoLive,
        ConnectorMappingRepoLive,
        PluginRegistryLive,
      ),
    ),
    Layer.provideMerge(makeTestDbLayer()),
  )
}

/**
 * Seed existing apps (mimicking what a previous sync / manual insert would
 * have produced) before the sync runs. Takes the same Application-shape
 * objects the old mock used. Called inside the Effect so SQL is available.
 */
const seedExistingApps = (
  apps: Array<{
    slug: string
    displayName: string
    enabled?: boolean
    accessMode?: string
    ownerId?: string
    lastSyncedAt?: string | null
  }>,
) =>
  Effect.gen(function* () {
    const repo = yield* ApplicationRepo
    for (const a of apps) {
      const created = yield* repo.create({
        slug: a.slug,
        displayName: a.displayName,
        accessMode: a.accessMode ?? "invite_only",
        ownerId: a.ownerId,
        // Seeded "existing" apps represent apps discovered by a *prior* sync, so
        // default them to a set last_synced_at. Pass `null` to simulate a
        // migration-seeded app (e.g. the duro portal) that never came from a sync.
        lastSyncedAt: a.lastSyncedAt === null ? undefined : (a.lastSyncedAt ?? "2020-01-01T00:00:00.000Z"),
      })
      if (a.enabled === false) {
        yield* repo.update(created.id, { enabled: false })
      }
    }
  })

// ---------------------------------------------------------------------------
// Tests: sync logic
// ---------------------------------------------------------------------------

describe("AppSyncService", () => {
  const qualified: ClusterApp[] = clusterApps.map((a) => ({ ...a, id: `media/${a.id}` }))

  it("keys applications on the bare name of a namespace-qualified tile id", async () => {
    const result = await Effect.gen(function* () {
      yield* seedExistingApps([{ slug: "jellyfin", displayName: "Jellyfin" }])
      const sync = yield* AppSyncService
      const r = yield* sync.syncFromCluster()
      const apps = yield* (yield* ApplicationRepo).list()
      return { r, slugs: apps.map((a) => a.slug).sort(), jelly: apps.find((a) => a.slug === "jellyfin") }
    }).pipe(Effect.provide(layersFor(qualified)), Effect.runPromise)

    expect(result.r.created).toBe(2)
    expect(result.r.disabled).toBe(0)
    expect(result.slugs).toEqual(expect.arrayContaining(["gitea", "grafana", "jellyfin"]))
    expect(result.slugs.some((s) => s.includes("/"))).toBe(false)
    expect(result.jelly?.enabled).toBe(true)
  })

  it("gives a bare name shared by two namespaces one application", async () => {
    const twins: ClusterApp[] = [
      { ...clusterApps[0], id: "media/jellyfin" },
      { ...clusterApps[0], id: "kids/jellyfin" },
    ]
    const result = await Effect.gen(function* () {
      const sync = yield* AppSyncService
      const r = yield* sync.syncFromCluster()
      const apps = yield* (yield* ApplicationRepo).list()
      return { r, slugs: apps.map((a) => a.slug) }
    }).pipe(Effect.provide(layersFor(twins)), Effect.runPromise)

    expect(result.r.created).toBe(1)
    expect(result.slugs.filter((s) => s === "jellyfin")).toHaveLength(1)
  })

  it("creates apps that don't exist in DB", async () => {
    const result = await Effect.gen(function* () {
      const sync = yield* AppSyncService
      return yield* sync.syncFromCluster()
    }).pipe(Effect.provide(layersFor(clusterApps)), Effect.runPromise)

    expect(result.created).toBe(3)
    expect(result.updated).toBe(0)
    expect(result.disabled).toBe(0)
    expect(result.total).toBe(3)
  })

  it("does not duplicate existing apps", async () => {
    const result = await Effect.gen(function* () {
      yield* seedExistingApps([{ slug: "jellyfin", displayName: "Jellyfin" }])
      const sync = yield* AppSyncService
      return yield* sync.syncFromCluster()
    }).pipe(Effect.provide(layersFor(clusterApps)), Effect.runPromise)

    expect(result.created).toBe(2) // gitea + grafana
    expect(result.updated).toBe(0) // jellyfin name matches
  })

  it("updates displayName when it differs", async () => {
    const result = await Effect.gen(function* () {
      yield* seedExistingApps([{ slug: "jellyfin", displayName: "Old Name" }])
      const sync = yield* AppSyncService
      return yield* sync.syncFromCluster()
    }).pipe(Effect.provide(layersFor(clusterApps)), Effect.runPromise)

    expect(result.updated).toBe(1)
    expect(result.created).toBe(2)
  })

  it("disables apps no longer in the cluster", async () => {
    const result = await Effect.gen(function* () {
      yield* seedExistingApps([
        { slug: "jellyfin", displayName: "Jellyfin" },
        { slug: "removed-app", displayName: "Removed App" },
      ])
      const sync = yield* AppSyncService
      return yield* sync.syncFromCluster()
    }).pipe(Effect.provide(layersFor(clusterApps)), Effect.runPromise)

    expect(result.disabled).toBe(1)
    expect(result.created).toBe(2) // gitea + grafana
  })

  it("does not disable already-disabled apps", async () => {
    const result = await Effect.gen(function* () {
      yield* seedExistingApps([
        { slug: "jellyfin", displayName: "Jellyfin" },
        { slug: "removed-app", displayName: "Removed App", enabled: false },
      ])
      const sync = yield* AppSyncService
      return yield* sync.syncFromCluster()
    }).pipe(Effect.provide(layersFor(clusterApps)), Effect.runPromise)

    expect(result.disabled).toBe(0)
  })

  it("never disables an app that never came from a sync (last_synced_at NULL), e.g. the duro portal", async () => {
    const state = await Effect.gen(function* () {
      yield* seedExistingApps([
        // Migration-seeded portal app, intentionally absent from the operator
        // list and never synced — must survive the disable sweep.
        { slug: "duro", displayName: "Duro", lastSyncedAt: null },
        // Previously-synced app now gone from the cluster — should be disabled.
        { slug: "removed-app", displayName: "Removed App" },
      ])
      const sync = yield* AppSyncService
      yield* sync.syncFromCluster()
      const appRepo = yield* ApplicationRepo
      const apps = yield* appRepo.list()
      return {
        duroEnabled: apps.find((a) => a.slug === "duro")!.enabled,
        removedEnabled: apps.find((a) => a.slug === "removed-app")!.enabled,
      }
    }).pipe(Effect.provide(layersFor(clusterApps)), Effect.runPromise)

    expect(state.duroEnabled).toBe(true) // portal app protected — admin gate stays intact
    expect(state.removedEnabled).toBe(false) // previously-synced + now absent → disabled
  })

  it("refuses to sync an empty list instead of disabling everything", async () => {
    // An operator whose cache is not filled yet answers []; syncing that used to
    // disable every app. Now it is an error and nothing changes.
    const state = await Effect.gen(function* () {
      yield* seedExistingApps([
        { slug: "jellyfin", displayName: "Jellyfin" },
        { slug: "gitea", displayName: "Gitea" },
      ])
      const sync = yield* AppSyncService
      const outcome = yield* sync.syncFromCluster().pipe(Effect.either)
      const apps = yield* (yield* ApplicationRepo).list()
      return {
        outcome,
        enabled: apps
          .filter((a) => a.enabled)
          .map((a) => a.slug)
          .sort(),
      }
    }).pipe(Effect.provide(layersFor([])), Effect.runPromise)

    expect(state.outcome._tag).toBe("Left")
    expect(state.enabled).toEqual(["gitea", "jellyfin"])
  })

  it("refuses to disable many apps at once, but still creates and updates", async () => {
    // 6 synced apps, 4 missing from the list: more than max(2, 20%) = 2, so this
    // looks like a broken list rather than four real removals.
    const state = await Effect.gen(function* () {
      yield* seedExistingApps([
        { slug: "jellyfin", displayName: "Jellyfin" },
        { slug: "a", displayName: "A" },
        { slug: "b", displayName: "B" },
        { slug: "c", displayName: "C" },
        { slug: "d", displayName: "D" },
        { slug: "e", displayName: "E" },
      ])
      const sync = yield* AppSyncService
      const result = yield* sync.syncFromCluster()
      const apps = yield* (yield* ApplicationRepo).list()
      return { result, disabledSlugs: apps.filter((a) => !a.enabled).map((a) => a.slug) }
    }).pipe(Effect.provide(layersFor([clusterApps[0]!])), Effect.runPromise)

    expect(state.result.disabled).toBe(0)
    expect(state.result.disableRefused).toBe(5)
    expect(state.disabledSlugs).toEqual([])
  })

  it("still disables a genuine, small removal", async () => {
    const result = await Effect.gen(function* () {
      yield* seedExistingApps([
        { slug: "jellyfin", displayName: "Jellyfin" },
        { slug: "gitea", displayName: "Gitea" },
        { slug: "grafana", displayName: "Grafana" },
        { slug: "old-1", displayName: "Old 1" },
        { slug: "old-2", displayName: "Old 2" },
      ])
      const sync = yield* AppSyncService
      return yield* sync.syncFromCluster()
    }).pipe(Effect.provide(layersFor(clusterApps)), Effect.runPromise)

    expect(result.disabled).toBe(2)
    expect(result.disableRefused).toBeUndefined()
  })

  it("syncIfChanged does nothing when the operator's list is unchanged", async () => {
    const state = await Effect.gen(function* () {
      const sync = yield* AppSyncService
      const first = yield* sync.syncIfChanged(null)
      const second = yield* sync.syncIfChanged(first.changed ? first.etag : null)
      const apps = yield* (yield* ApplicationRepo).list()
      return { first, second, count: apps.length }
    }).pipe(Effect.provide(layersFor(clusterApps)), Effect.runPromise)

    expect(state.first.changed).toBe(true)
    expect(state.first.changed && state.first.etag).toBe("etag-1")
    expect(state.first.changed && state.first.result.created).toBe(3)
    expect(state.second).toEqual({ changed: false })
    expect(state.count).toBe(3)
  })

  it("handles empty DB (creates all)", async () => {
    const result = await Effect.gen(function* () {
      const sync = yield* AppSyncService
      return yield* sync.syncFromCluster()
    }).pipe(Effect.provide(layersFor(clusterApps)), Effect.runPromise)

    expect(result.created).toBe(3)
    expect(result.disabled).toBe(0)
  })

  it("preserves governance fields on sync", async () => {
    const jf = await Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      // Seed an admin principal so the owner_id FK resolves.
      yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name, email)
                 VALUES ('admin-user', 'user', 'admin-user', 'Admin', 'admin@localhost')`
      yield* seedExistingApps([
        { slug: "jellyfin", displayName: "Jellyfin", accessMode: "open", ownerId: "admin-user" },
      ])
      const sync = yield* AppSyncService
      yield* sync.syncFromCluster()
      const repo = yield* ApplicationRepo
      return yield* repo.findBySlug("jellyfin")
    }).pipe(Effect.provide(layersFor(clusterApps)), Effect.runPromise)

    expect(jf).not.toBeNull()
    expect(jf!.accessMode).toBe("open")
    expect(jf!.ownerId).toBe("admin-user")
  })

  it("seeds starter roles and entitlements when an app is first synced", async () => {
    const { app, roles, ents } = await Effect.gen(function* () {
      const sync = yield* AppSyncService
      yield* sync.syncFromCluster()
      const appRepo = yield* ApplicationRepo
      const rbac = yield* RbacRepo
      const app = yield* appRepo.findBySlug("jellyfin")
      if (!app) throw new Error("app missing")
      const roles = yield* rbac.listRoles(app.id)
      const ents = yield* rbac.listEntitlements(app.id)
      return { app, roles, ents }
    }).pipe(Effect.provide(layersFor(clusterApps)), Effect.runPromise)

    expect(new Set(roles.map((r) => r.slug))).toEqual(new Set(STARTER_ROLES.map((r) => r.slug)))
    expect(new Set(ents.map((e) => e.slug))).toEqual(
      new Set([...STARTER_ENTITLEMENTS.map((e) => e.slug), ACCESS_ENTITLEMENT.slug]),
    )
    expect(app.lastSyncedAt).not.toBeNull()
  })

  it("bundles each synced app's access entitlement into the duro admin role", async () => {
    // makeTestDbLayer truncates governance tables, so the duro app + admin role
    // (normally seeded by migration 0025) don't exist — seed them here so the
    // "admins see all apps" bundling has a target.
    const { adminEntSlugs, adminEntAppSlugs } = await Effect.gen(function* () {
      const appRepo = yield* ApplicationRepo
      const rbac = yield* RbacRepo
      const duro = yield* appRepo.create({ slug: "duro", displayName: "Duro" })
      const adminRole = yield* rbac.ensureRole(duro.id, "admin", "Admin")

      const sync = yield* AppSyncService
      yield* sync.syncFromCluster()

      const bundled = yield* rbac.listRoleEntitlements(adminRole.id)
      // Resolve each bundled entitlement's app slug for a readable assertion.
      const apps = yield* appRepo.list()
      const slugByAppId = new Map(apps.map((a) => [a.id, a.slug]))
      return {
        adminEntSlugs: new Set(bundled.map((e) => e.slug)),
        adminEntAppSlugs: new Set(bundled.map((e) => slugByAppId.get(e.applicationId))),
      }
    }).pipe(Effect.provide(layersFor(clusterApps)), Effect.runPromise)

    // Only `access` entitlements are bundled, one per synced app.
    expect(adminEntSlugs).toEqual(new Set(["access"]))
    expect(adminEntAppSlugs).toEqual(new Set(["jellyfin", "gitea", "grafana"]))
  })

  it("backfills starter rbac for existing apps that had none", async () => {
    const rolesAfter = await Effect.gen(function* () {
      yield* seedExistingApps([{ slug: "jellyfin", displayName: "Jellyfin" }])
      const sync = yield* AppSyncService
      yield* sync.syncFromCluster()
      const appRepo = yield* ApplicationRepo
      const rbac = yield* RbacRepo
      const jellyfin = yield* appRepo.findBySlug("jellyfin")
      return yield* rbac.listRoles(jellyfin!.id)
    }).pipe(Effect.provide(layersFor(clusterApps)), Effect.runPromise)

    expect(new Set(rolesAfter.map((r) => r.slug))).toEqual(new Set(STARTER_ROLES.map((r) => r.slug)))
  })

  it("writes lastSyncedAt on every sync for both new and existing apps", async () => {
    const beforeTs = new Date().toISOString()

    const all = await Effect.gen(function* () {
      yield* seedExistingApps([{ slug: "jellyfin", displayName: "Jellyfin" }])
      const sync = yield* AppSyncService
      yield* sync.syncFromCluster()
      const appRepo = yield* ApplicationRepo
      return yield* appRepo.list()
    }).pipe(Effect.provide(layersFor(clusterApps)), Effect.runPromise)

    for (const a of all) {
      if (clusterApps.some((c) => c.id === a.slug)) {
        expect(a.lastSyncedAt).not.toBeNull()
        expect(a.lastSyncedAt! >= beforeTs).toBe(true)
      }
    }
  })

  it("backfills LDAP connected system and connector mappings for known slugs", async () => {
    const nextcloudCluster: ClusterApp[] = [
      { id: "nextcloud", name: "Nextcloud", url: "x", category: "cloud", groups: ["family"], priority: 50 },
    ]

    const result = await Effect.gen(function* () {
      const sync = yield* AppSyncService
      yield* sync.syncFromCluster()
      const appRepo = yield* ApplicationRepo
      const rbac = yield* RbacRepo
      const systems = yield* ConnectedSystemRepo
      const mappings = yield* ConnectorMappingRepo

      const app = yield* appRepo.findBySlug("nextcloud")
      const system = yield* systems.findByApplicationAndType(app!.id, "plugin")
      const roles = yield* rbac.listRoles(app!.id)

      const mappingsFor = new Map<string, string>()
      for (const r of roles) {
        const m = yield* mappings.findByConnectedSystemAndRole(system!.id, r.id)
        if (m) mappingsFor.set(r.slug, m.externalRoleIdentifier)
      }

      return { system, mappingsFor }
    }).pipe(Effect.provide(layersFor(nextcloudCluster)), Effect.runPromise)

    expect(result.system).not.toBeNull()
    expect(result.system!.connectorType).toBe("plugin")
    expect(result.mappingsFor.get("viewer")).toBe("nextcloud-user")
    expect(result.mappingsFor.get("editor")).toBe("nextcloud-user")
    expect(result.mappingsFor.get("admin")).toBe("nextcloud-admin")
  })

  it("does NOT create an LDAP connected system for apps outside the allow-list", async () => {
    const system = await Effect.gen(function* () {
      const sync = yield* AppSyncService
      yield* sync.syncFromCluster()
      const appRepo = yield* ApplicationRepo
      const systems = yield* ConnectedSystemRepo
      const app = yield* appRepo.findBySlug("jellyfin")
      return yield* systems.findByApplicationAndType(app!.id, "plugin")
    }).pipe(Effect.provide(layersFor(clusterApps)), Effect.runPromise)

    expect(system).toBeNull()
  })

  it("is idempotent — re-syncing a known-slug app does not duplicate connected systems or mappings", async () => {
    const nextcloudCluster: ClusterApp[] = [
      { id: "nextcloud", name: "Nextcloud", url: "x", category: "cloud", groups: ["family"], priority: 50 },
    ]

    const counts = await Effect.gen(function* () {
      const sync = yield* AppSyncService
      yield* sync.syncFromCluster() // first sync
      yield* sync.syncFromCluster() // second sync — must not duplicate
      const appRepo = yield* ApplicationRepo
      const systems = yield* ConnectedSystemRepo
      const mappings = yield* ConnectorMappingRepo
      const app = yield* appRepo.findBySlug("nextcloud")
      const systemList = yield* systems.listByApplication(app!.id)
      const system = systemList[0]
      const mappingList = yield* mappings.listByConnectedSystem(system!.id)
      return { systems: systemList.length, mappings: mappingList.length }
    }).pipe(Effect.provide(layersFor(nextcloudCluster)), Effect.runPromise)

    expect(counts.systems).toBe(1)
    // 3 starter roles × 1 mapping each
    expect(counts.mappings).toBe(STARTER_ROLES.length)
  })
})

// ---------------------------------------------------------------------------
// Tests: transactional rollback — uses a Layer override to inject a failing
// RbacRepo variant into the same real-DB layer.
// ---------------------------------------------------------------------------

type RbacRepoService = Context.Tag.Service<typeof RbacRepo>

const forcedError = new RbacRepoError({ message: "forced" })

/** A RbacRepo that fails on ensureEntitlement (first step of seedDefaultRbac). */
const FailingRbacRepo: RbacRepoService = {
  createEntitlement: () => Effect.fail(forcedError),
  ensureEntitlement: () => Effect.fail(forcedError),
  createRole: () => Effect.fail(forcedError),
  ensureRole: () => Effect.fail(forcedError),
  attachEntitlement: () => Effect.void,
  detachEntitlement: () => Effect.void,
  listRoles: () => Effect.succeed([]),
  listAllRoles: () => Effect.succeed([]),
  findRoleById: () => Effect.succeed(null),
  deleteRole: () => Effect.void,
  listEntitlements: () => Effect.succeed([]),
  listAllEntitlements: () => Effect.succeed([]),
  findEntitlementById: () => Effect.succeed(null),
  deleteEntitlement: () => Effect.void,
  listRoleEntitlements: () => Effect.succeed([]),
  createResource: () => Effect.fail(forcedError),
  listResources: () => Effect.succeed([]),
  listAllResources: () => Effect.succeed([]),
  getResourceAncestors: () => Effect.succeed([]),
}

describe("AppSyncService — transactional seeding (real DB)", () => {
  it("rolls back app creation when starter rbac seed fails", { timeout: 30000 }, async () => {
    const layers = AppSyncServiceLive.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Layer.succeed(OperatorClient, stubOperatorClient([clusterApps[0]])),
          ApplicationRepoLive,
          Layer.succeed(RbacRepo, FailingRbacRepo),
          ConnectedSystemRepoLive,
          ConnectorMappingRepoLive,
          PluginRegistryLive,
        ),
      ),
      Layer.provideMerge(makeTestDbLayer()),
    )

    const { syncResult, apps } = await Effect.gen(function* () {
      const sync = yield* AppSyncService
      const syncResult = yield* Effect.either(sync.syncFromCluster())
      const repo = yield* ApplicationRepo
      const apps = yield* repo.list()
      return { syncResult, apps }
    }).pipe(Effect.provide(layers), Effect.runPromise)

    expect(syncResult._tag).toBe("Left")
    expect(apps.find((a) => a.slug === "jellyfin")).toBeUndefined()
  })

  it("commits app + starter rbac + LDAP backfill together when seed succeeds", { timeout: 30000 }, async () => {
    const nextcloudCluster: ClusterApp[] = [
      { id: "nextcloud", name: "Nextcloud", url: "x", category: "cloud", groups: ["family"], priority: 50 },
    ]

    const { app, roles, ents, system } = await Effect.gen(function* () {
      const sync = yield* AppSyncService
      yield* sync.syncFromCluster()
      const appRepo = yield* ApplicationRepo
      const rbac = yield* RbacRepo
      const systems = yield* ConnectedSystemRepo
      const app = yield* appRepo.findBySlug("nextcloud")
      if (!app) throw new Error("app missing")
      const roles = yield* rbac.listRoles(app.id)
      const ents = yield* rbac.listEntitlements(app.id)
      const system = yield* systems.findByApplicationAndType(app.id, "plugin")
      return { app, roles, ents, system }
    }).pipe(Effect.provide(layersFor(nextcloudCluster)), Effect.runPromise)

    expect(app.lastSyncedAt).not.toBeNull()
    expect(new Set(roles.map((r) => r.slug))).toEqual(new Set(["viewer", "editor", "admin"]))
    expect(new Set(ents.map((e) => e.slug))).toEqual(new Set(["read", "write", "manage", "access"]))
    expect(system).not.toBeNull()
  })
})

/**
 * One layer, one database, an operator list the test changes between syncs: a
 * new layer would truncate the database.
 */
function returningHarness() {
  const state = { apps: clusterApps, seedFails: false }
  const logs: string[] = []
  const operator: OperatorClientService = {
    listApps: () => Effect.sync(() => state.apps),
    listAppsIfChanged: () => Effect.sync(() => ({ changed: true as const, apps: state.apps, etag: "e" })),
  }
  const flakyRbac = Layer.effect(
    RbacRepo,
    Effect.map(RbacRepo, (real) => ({
      ...real,
      ensureEntitlement: (...args: Parameters<RbacRepoService["ensureEntitlement"]>) =>
        state.seedFails ? Effect.fail(forcedError) : real.ensureEntitlement(...args),
    })),
  ).pipe(Layer.provide(RbacRepoLive))
  const layers = AppSyncServiceLive.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(OperatorClient, operator),
        ApplicationRepoLive,
        flakyRbac,
        ConnectedSystemRepoLive,
        ConnectorMappingRepoLive,
        PluginRegistryLive,
      ),
    ),
    Layer.provideMerge(makeTestDbLayer()),
    Layer.provideMerge(
      Logger.replace(
        Logger.defaultLogger,
        Logger.make(({ message }) => void logs.push([message].flat().join(" "))),
      ),
    ),
  )
  const sync = Effect.flatMap(AppSyncService, (s) => s.syncFromCluster())
  const jellyfin = Effect.flatMap(ApplicationRepo, (r) => r.findBySlug("jellyfin")).pipe(Effect.map((a) => a!))
  const without = clusterApps.filter((a) => a.id !== "jellyfin")
  const reenableLogs = () => logs.filter((m) => m.includes("re-enabled jellyfin"))
  return { state, layers, sync, jellyfin, without, reenableLogs }
}

describe("AppSyncService — a returning DashboardApp", () => {
  it("re-enables, once, an app it disabled and that comes back renamed", async () => {
    const harness = returningHarness()
    const out = await Effect.gen(function* () {
      yield* harness.sync
      harness.state.apps = harness.without
      const gone = yield* harness.sync
      const disabled = yield* harness.jellyfin
      harness.state.apps = [...harness.without, { ...clusterApps[0], name: "Jellyfin 2" }]
      const back = yield* harness.sync
      return { gone, disabled, back, app: yield* harness.jellyfin }
    }).pipe(Effect.provide(harness.layers), Effect.runPromise)

    expect(out.gone.disabled).toBe(1)
    expect(out.disabled.enabled).toBe(false)
    expect(out.back.updated).toBe(1)
    expect(out.app.enabled).toBe(true)
    expect(out.app.displayName).toBe("Jellyfin 2")
    expect(harness.reenableLogs()).toHaveLength(1)
  })

  it("leaves an app a person disabled alone", async () => {
    const harness = returningHarness()
    const app = await Effect.gen(function* () {
      yield* harness.sync
      const repo = yield* ApplicationRepo
      yield* repo.update((yield* harness.jellyfin).id, { enabled: false })
      yield* harness.sync
      return yield* harness.jellyfin
    }).pipe(Effect.provide(harness.layers), Effect.runPromise)

    expect(app.enabled).toBe(false)
    expect(harness.reenableLogs()).toHaveLength(0)
  })

  it("forgets its own disable once a person enables and disables the app", async () => {
    const harness = returningHarness()
    const app = await Effect.gen(function* () {
      yield* harness.sync
      harness.state.apps = harness.without
      yield* harness.sync
      const repo = yield* ApplicationRepo
      const { id } = yield* harness.jellyfin
      yield* repo.update(id, { enabled: true })
      yield* repo.update(id, { enabled: false })
      harness.state.apps = clusterApps
      yield* harness.sync
      return yield* harness.jellyfin
    }).pipe(Effect.provide(harness.layers), Effect.runPromise)

    expect(app.enabled).toBe(false)
  })

  it("keeps its marker when settings are saved without changing enabled", async () => {
    const harness = returningHarness()
    const app = await Effect.gen(function* () {
      yield* harness.sync
      harness.state.apps = harness.without
      yield* harness.sync
      const repo = yield* ApplicationRepo
      yield* repo.update((yield* harness.jellyfin).id, { enabled: false, accessMode: "open" })
      harness.state.apps = clusterApps
      yield* harness.sync
      return yield* harness.jellyfin
    }).pipe(Effect.provide(harness.layers), Effect.runPromise)

    expect(app.enabled).toBe(true)
  })

  it("rolls the re-enable back with a failed sync and applies it on the retry", async () => {
    const harness = returningHarness()
    const out = await Effect.gen(function* () {
      yield* harness.sync
      harness.state.apps = harness.without
      yield* harness.sync
      harness.state.apps = [clusterApps[0]]
      harness.state.seedFails = true
      const failed = yield* Effect.either(harness.sync)
      const afterFailure = yield* harness.jellyfin
      const logsAfterFailure = harness.reenableLogs().length
      harness.state.seedFails = false
      harness.state.apps = clusterApps
      const retried = yield* harness.sync
      return { failed, afterFailure, logsAfterFailure, retried, app: yield* harness.jellyfin }
    }).pipe(Effect.provide(harness.layers), Effect.runPromise)

    expect(out.failed._tag).toBe("Left")
    expect(out.afterFailure.enabled).toBe(false)
    expect(out.logsAfterFailure).toBe(0)
    expect(out.retried.updated).toBe(1)
    expect(out.app.enabled).toBe(true)
    expect(harness.reenableLogs()).toHaveLength(1)
  })
})

// ---------------------------------------------------------------------------
// Tests: OperatorClientLive via MSW (HTTP integration — unchanged)
// ---------------------------------------------------------------------------

const server = setupServer()

beforeAll(() => server.listen({ onUnhandledRequest: "error" }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe("OperatorClientLive with MSW", () => {
  const layer = Layer.mergeAll(OperatorClientLive).pipe(Layer.provide(FetchHttpClient.layer))

  it("fetches and decodes apps from the operator API", async () => {
    server.use(
      http.get("*/api/v1/apps", () => {
        return HttpResponse.json(clusterApps)
      }),
    )

    const result = await Effect.gen(function* () {
      const client = yield* OperatorClient
      return yield* client.listApps()
    }).pipe(Effect.provide(layer), Effect.runPromise)

    expect(result).toHaveLength(3)
    expect(result[0].id).toBe("jellyfin")
    expect(result[0].name).toBe("Jellyfin")
  })

  it("returns error when operator is unreachable", async () => {
    server.use(
      http.get("*/api/v1/apps", () => {
        return HttpResponse.json({ error: "internal" }, { status: 500 })
      }),
    )

    const result = await Effect.gen(function* () {
      const client = yield* OperatorClient
      return yield* client.listApps()
    }).pipe(Effect.provide(layer), Effect.either, Effect.runPromise)

    expect(result._tag).toBe("Left")
  })
})
