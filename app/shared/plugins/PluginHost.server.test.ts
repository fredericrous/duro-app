// @vitest-environment node
import { describe, expect, it, vi, beforeEach, afterAll } from "vitest"
import { Effect, Layer, ManagedRuntime, Schema } from "effect"
import { FetchHttpClient } from "@effect/platform"
import * as SqlClient from "@effect/sql/SqlClient"
import { makeTestDbLayer } from "~/shared/db/client.server"

// Each test creates its own ManagedRuntime — fresh PGlite WASM + 16
// migrations. ~1.5s in isolation, up to 15s under suite concurrency.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// Real governance repos against PGlite — PluginHost orchestrates reads
// from grants/principals/roles/applications/connected_systems/connector_mappings,
// so we need real SQL to hit the real branches.
import { PrincipalRepoLive } from "~/shared/governance/PrincipalRepo.server"
import { RbacRepoLive } from "~/shared/governance/RbacRepo.server"
import { GrantRepoLive } from "~/shared/governance/GrantRepo.server"
import { ApplicationRepoLive } from "~/shared/governance/ApplicationRepo.server"
import { ConnectedSystemRepoLive } from "~/shared/governance/ConnectedSystemRepo.server"
import { ConnectorMappingRepoLive } from "~/shared/governance/ConnectorMappingRepo.server"
import { AuditServiceDev } from "~/shared/governance/AuditService.server"

// LldapClient: stubbed via Layer.succeed below. PluginHost needs the tag
// resolved at layer-build time (for buildServices's makeScopedLldapClient),
// but the scoped client is only invoked when the declarative path actually
// dispatches lldap.* actions. Our fake plugin uses an empty action list, so
// these stub methods are never called.
import { LldapClient } from "~/shared/services/LldapClient.server"

// PluginRegistry stub: the real one validates + registers all four built-in
// plugins. For PluginHost tests we want full control over the plugin shape
// (manifest config schema, imperative flag, provision/deprovision behaviour).
import { PluginRegistry } from "./PluginRegistry.server"
import type { Plugin, GrantContext, PluginServices } from "./contracts"
import { PluginHost, PluginHostLive } from "./PluginHost.server"
import { PluginNotFound, PluginError } from "./errors"
import { Context } from "effect"
import { mkFakePlugin, makeStubService } from "~/test/factories"

// Repo tags — imported for the FK-gate tests below that override the Live
// repos with stubs returning null for findById, exercising the defensive
// branches the real DB schema prevents from firing.
import { PrincipalRepo } from "~/shared/governance/PrincipalRepo.server"
import { RbacRepo } from "~/shared/governance/RbacRepo.server"
import { ApplicationRepo } from "~/shared/governance/ApplicationRepo.server"

// ---------------------------------------------------------------------------
// Stub layers
// ---------------------------------------------------------------------------

// LldapClient stub typed against the real Service tag — drop the `as never`
// escape so a future interface change (a new method on LldapClient) breaks
// the type-check here instead of silently passing through.
const LldapStub: Layer.Layer<LldapClient> = Layer.succeed(LldapClient, {
  getUsers: Effect.succeed([]),
  getGroups: Effect.succeed([]),
  createUser: () => Effect.void,
  setUserPassword: () => Effect.void,
  addUserToGroup: () => Effect.void,
  removeUserFromGroup: () => Effect.void,
  createGroup: () => Effect.succeed({ id: 1, displayName: "stub" }),
  ensureGroup: () => Effect.succeed(1),
  deleteUser: () => Effect.void,
})

// fakePlugin shared with the wider test suite — see app/test/factories.ts.
const fakePlugin = mkFakePlugin

/**
 * Typed signature for a plugin lifecycle callback. Used to type vi.fn so
 * the `provision: provision as never` casts can drop.
 */
type PluginLifecycle = (
  grantContext: GrantContext,
  pluginServices: PluginServices,
) => ReturnType<NonNullable<Plugin["provision"]>>

// Mutable plugin map — lets us share a single ManagedRuntime across all
// tests in the file. Each `beforeEach` resets the map; individual tests
// register the plugins they need. Drastic test-time win: PGlite WASM +
// 16 migrations cost ~1.5s; sharing one runtime saves ~14 × 1.5s = 20s.
const sharedPlugins = new Map<string, Plugin>()
const RegistryStub = Layer.succeed(PluginRegistry, {
  get: (slug: string) =>
    sharedPlugins.has(slug) ? Effect.succeed(sharedPlugins.get(slug)!) : Effect.fail(new PluginNotFound({ slug })),
  list: () => Effect.succeed([...sharedPlugins.values()].map((p) => p.manifest)),
  getTemplatesForApp: () => [],
  provisionedAppSlugs: () => new Set(),
})

/**
 * Build a Registry layer for the FK-gate tests that need their own runtime
 * (those tests provide stubbed repos which can't be hot-swapped on a
 * shared layer). Used only by makeRuntimeWithRepoStubs below.
 */
const isolatedRegistryStub = (plugins: ReadonlyArray<Plugin>) => {
  const bySlug = new Map(plugins.map((p) => [p.manifest.slug, p]))
  return Layer.succeed(PluginRegistry, {
    get: (slug: string) =>
      bySlug.has(slug) ? Effect.succeed(bySlug.get(slug)!) : Effect.fail(new PluginNotFound({ slug })),
    list: () => Effect.succeed(plugins.map((p) => p.manifest)),
    getTemplatesForApp: () => [],
    provisionedAppSlugs: () => new Set(),
  })
}

// ---------------------------------------------------------------------------
// Runtime factory
// ---------------------------------------------------------------------------

const GovernanceRepos = Layer.mergeAll(
  PrincipalRepoLive,
  RbacRepoLive,
  GrantRepoLive,
  ConnectedSystemRepoLive,
  ConnectorMappingRepoLive,
)

// Single shared ManagedRuntime for the 14 tests that operate on the same
// layer composition. Built lazily; torn down at file end via afterAll.
// Tests register plugins via `sharedPlugins.set(...)` instead of passing
// them to makeRuntime.
let sharedRuntime: ManagedRuntime.ManagedRuntime<unknown, unknown> | null = null
function makeRuntime(plugins: ReadonlyArray<Plugin> = [fakePlugin()]): ManagedRuntime.ManagedRuntime<unknown, unknown> {
  if (!sharedRuntime) {
    const layer = PluginHostLive.pipe(
      Layer.provide(Layer.mergeAll(ApplicationRepoLive, GovernanceRepos, LldapStub, AuditServiceDev, RegistryStub)),
      Layer.provideMerge(makeTestDbLayer()),
      Layer.provide(FetchHttpClient.layer),
    )
    sharedRuntime = ManagedRuntime.make(layer) as ManagedRuntime.ManagedRuntime<unknown, unknown>
  }
  // Replace the plugins the shared registry can serve.
  sharedPlugins.clear()
  for (const p of plugins) sharedPlugins.set(p.manifest.slug, p)
  return sharedRuntime
}

afterAll(async () => {
  if (sharedRuntime) {
    await sharedRuntime.dispose()
    sharedRuntime = null
  }
})

// TRUNCATE between tests so seeded data doesn't leak.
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
// Seed helpers
// ---------------------------------------------------------------------------

interface SeedOpts {
  /** Skip inserting the principal row → triggers principal-not-found gate. */
  skipPrincipal?: boolean
  /** Skip inserting the role row → triggers role-not-found gate. */
  skipRole?: boolean
  /** Skip inserting the application row → triggers app-not-found gate. */
  skipApplication?: boolean
  /** Skip inserting the connected_system row → triggers system-not-found gate. */
  skipConnectedSystem?: boolean
  /** Insert a grant whose role_id is null → triggers no-roleId gate. */
  nullRoleId?: boolean
  /** Don't insert the grant at all → triggers grant-not-found gate. */
  skipGrant?: boolean
  /** Connected system config JSON; defaults to {} (object form). */
  systemConfig?: string
  /** Connector mapping rows — for over-revoke safety tests. */
  mappings?: Array<{
    id?: string
    connectedSystemId: string
    localRoleId: string | null
    externalRoleIdentifier: string
  }>
  /** Extra grants — for over-revoke safety (another active grant mapping to same target). */
  extraGrants?: Array<{ id: string; principalId: string; roleId: string }>
}

type Sql = SqlClient.SqlClient

const seedPrincipals = (sql: Sql, opts: SeedOpts) =>
  opts.skipPrincipal
    ? // Need an admin principal somewhere for `granted_by` FK below.
      sql`INSERT INTO principals (id, principal_type, external_id, display_name, email)
          VALUES ('p-admin', 'user', 'admin', 'Admin', 'ad@x')`
    : sql`INSERT INTO principals (id, principal_type, external_id, display_name, email)
          VALUES ('p-alice', 'user', 'alice-sub', 'Alice', 'a@example.com'),
                 ('p-admin', 'user', 'admin', 'Admin', 'ad@x')`

const seedApplicationRows = (sql: Sql, opts: SeedOpts) =>
  Effect.gen(function* () {
    if (opts.skipApplication) return
    yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
               VALUES ('app-1', 'app-1', 'App 1', 'request', 'p-admin')`
    if (!opts.skipRole) {
      yield* sql`INSERT INTO roles (id, application_id, slug, display_name)
                 VALUES ('role-editor', 'app-1', 'editor', 'Editor')`
    }
    if (!opts.skipConnectedSystem) {
      yield* sql`INSERT INTO connected_systems
                 (id, application_id, connector_type, config, status, plugin_slug, plugin_version)
                 VALUES ('cs-1', 'app-1', 'plugin',
                         ${opts.systemConfig ?? "{}"}::jsonb, 'active',
                         'fake-plugin', '1.0.0')`
    }
  })

const seedPrimaryGrant = (sql: Sql, opts: SeedOpts) =>
  Effect.gen(function* () {
    if (opts.skipGrant) return
    const principalVal = opts.skipPrincipal ? "p-admin" : "p-alice"
    if (opts.nullRoleId) {
      // The grants CHECK constraint requires exactly one of role_id /
      // entitlement_id. To exercise the "no roleId" gate we seed an
      // entitlement + entitlement-only grant.
      yield* sql`INSERT INTO entitlements (id, application_id, slug, display_name)
                 VALUES ('ent-1', 'app-1', 'read', 'Read')`
      yield* sql`INSERT INTO grants (id, principal_id, entitlement_id, granted_by, created_at)
                 VALUES ('g-1', ${principalVal}, 'ent-1', 'p-admin', NOW())`
    } else if (!opts.skipRole) {
      yield* sql`INSERT INTO grants (id, principal_id, role_id, granted_by, created_at)
                 VALUES ('g-1', ${principalVal}, 'role-editor', 'p-admin', NOW())`
    }
  })

const seedExtraRows = (sql: Sql, opts: SeedOpts) =>
  Effect.gen(function* () {
    for (const g of opts.extraGrants ?? []) {
      yield* sql`INSERT INTO grants (id, principal_id, role_id, granted_by, created_at)
                 VALUES (${g.id}, ${g.principalId}, ${g.roleId}, 'p-admin', NOW())`
    }
    for (const m of opts.mappings ?? []) {
      yield* sql`INSERT INTO connector_mappings
                 (id, connected_system_id, local_role_id, external_role_identifier, direction)
                 VALUES (${m.id ?? "m-" + Math.random().toString(36).slice(2)},
                         ${m.connectedSystemId}, ${m.localRoleId},
                         ${m.externalRoleIdentifier}, 'push')`
    }
  })

const seed = (opts: SeedOpts = {}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* seedPrincipals(sql, opts)
    yield* seedApplicationRows(sql, opts)
    yield* seedPrimaryGrant(sql, opts)
    yield* seedExtraRows(sql, opts)
  }) as Effect.Effect<void, never, never>

// ---------------------------------------------------------------------------
// Tests — loadGrantContext validation gates
// ---------------------------------------------------------------------------

describe("PluginHost.runProvision — loadGrantContext gates", () => {
  let rt: ReturnType<typeof makeRuntime>
  beforeEach(() => {
    rt = makeRuntime()
  })

  const runProvision = () =>
    rt.runPromiseExit(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runProvision("fake-plugin", "g-1", "cs-1", null)
      }),
    )

  it("fails PluginHostError when the grant doesn't exist", async () => {
    await rt.runPromise(seed({ skipGrant: true }))
    const exit = await runProvision()
    expect(exit._tag).toBe("Failure")
  })

  it("fails when the grant has no roleId (entitlement-only grants unsupported)", async () => {
    await rt.runPromise(seed({ nullRoleId: true }))
    const exit = await runProvision()
    expect(exit._tag).toBe("Failure")
  })

  it("fails when the connected system isn't found", async () => {
    // Pass a connectedSystemId that doesn't exist — this IS reachable since
    // the host accepts the id from caller args, not a FK.
    await rt.runPromise(seed())
    const exit = await rt.runPromiseExit(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runProvision("fake-plugin", "g-1", "cs-does-not-exist", null)
      }),
    )
    expect(exit._tag).toBe("Failure")
  })

  it.each(["runProvision", "runDeprovision"] as const)(
    "%s fails with a bare PluginNotFound when the plugin slug isn't registered",
    async (method) => {
      await rt.runPromise(seed())
      const refusal = await rt.runPromise(
        Effect.gen(function* () {
          const host = yield* PluginHost
          return yield* host[method]("does-not-exist", "g-1", "cs-1", null).pipe(Effect.flip)
        }),
      )
      // ProvisioningService fails a removed plugin's job for good on this tag:
      // wrapped in PluginHostError, it would be retried instead.
      expect(refusal).toMatchObject({ _tag: "PluginNotFound", slug: "does-not-exist" })
    },
  )
})

// ---------------------------------------------------------------------------
// Tests — happy path dispatch (imperative + declarative)
// ---------------------------------------------------------------------------

describe("PluginHost.runProvision — dispatch", () => {
  it("invokes the imperative plugin.provision when manifest.imperative is true", async () => {
    const provision = vi.fn<PluginLifecycle>(() => Effect.void)
    const rt = makeRuntime([fakePlugin({ imperative: true, provision })])
    await rt.runPromise(seed())

    await rt.runPromise(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runProvision("fake-plugin", "g-1", "cs-1", null)
      }),
    )

    expect(provision).toHaveBeenCalledTimes(1)
    // First arg is GrantContext; second is the PluginServices bundle. With
    // the typed vi.fn signature above, .mock.calls[0] is correctly typed.
    const [ctx] = provision.mock.calls[0]
    expect(ctx.applicationSlug).toBe("app-1")
    expect(ctx.role.slug).toBe("editor")
  })

  it("falls back to applyPermissionStrategy when the plugin is declarative", async () => {
    // declarative path = imperative:false, no plugin.provision called.
    // permissionStrategy with empty actions is a no-op — exercises the
    // host's dispatch + onExit audit emit without needing real scoped svcs.
    const provision = vi.fn<PluginLifecycle>(() => Effect.void)
    const rt = makeRuntime([fakePlugin({ imperative: false, provision })])
    await rt.runPromise(seed())

    const exit = await rt.runPromiseExit(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runProvision("fake-plugin", "g-1", "cs-1", null)
      }),
    )
    expect(exit._tag).toBe("Success")
    expect(provision).not.toHaveBeenCalled()
  })

  it("parses config when stored as JSON string in connected_systems.config", async () => {
    // Postgres jsonb is parsed by the pg driver into an object, but the host
    // also handles the legacy case where config is a raw JSON string.
    const provision = vi.fn<PluginLifecycle>(() => Effect.void)
    const rt = makeRuntime([fakePlugin({ imperative: true, provision })])
    await rt.runPromise(seed({ systemConfig: '{"foo":"bar"}' }))

    await rt.runPromise(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runProvision("fake-plugin", "g-1", "cs-1", null)
      }),
    )

    const [ctx] = provision.mock.calls[0]
    expect(ctx.config).toEqual({ foo: "bar" })
  })

  it("fails when config validation against the manifest schema fails", async () => {
    // Require config.required: "yes" — the seeded config is {} → decode fails.
    const strictSchema = Schema.Struct({ required: Schema.Literal("yes") })
    const rt = makeRuntime([fakePlugin({ configSchema: strictSchema as unknown as Schema.Schema<unknown, unknown> })])
    await rt.runPromise(seed())

    const exit = await rt.runPromiseExit(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runProvision("fake-plugin", "g-1", "cs-1", null)
      }),
    )
    expect(exit._tag).toBe("Failure")
  })

  it("surfaces an imperative plugin.provision failure as PluginHostError", async () => {
    const provision = vi.fn<PluginLifecycle>(() => Effect.fail(new PluginError({ message: "plugin boom" })))
    const rt = makeRuntime([fakePlugin({ imperative: true, provision })])
    await rt.runPromise(seed())

    const exit = await rt.runPromiseExit(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runProvision("fake-plugin", "g-1", "cs-1", null)
      }),
    )
    expect(exit._tag).toBe("Failure")
  })
})

// ---------------------------------------------------------------------------
// Tests — runDeprovision over-revoke safety
// ---------------------------------------------------------------------------

describe("PluginHost.runDeprovision — over-revoke safety", () => {
  it("skips when another active grant maps to the same external target (hasOtherActiveMappingTo)", async () => {
    const deprovision = vi.fn<PluginLifecycle>(() => Effect.void)
    const provision = vi.fn<PluginLifecycle>(() => Effect.void)
    const rt = makeRuntime([fakePlugin({ imperative: true, deprovision, provision })])

    // Seed: two grants from p-alice to the same role-editor → both map to
    // the same external_role_identifier through connector_mappings. Revoking
    // grant g-1 should be skipped because g-2 still maps to the same target.
    await rt.runPromise(
      Effect.gen(function* () {
        yield* seed({
          mappings: [{ connectedSystemId: "cs-1", localRoleId: "role-editor", externalRoleIdentifier: "ext-editor" }],
        })
        // g-1 already inserted; add a second grant for the same principal+role.
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO grants (id, principal_id, role_id, granted_by, created_at)
                   VALUES ('g-2', 'p-alice', 'role-editor', 'p-admin', NOW())`
      }) as Effect.Effect<void, never, never>,
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runDeprovision("fake-plugin", "g-1", "cs-1", null)
      }),
    )

    // The plugin.deprovision must NOT have run — the host skipped it.
    expect(deprovision).not.toHaveBeenCalled()
  })

  it("runs the deprovision when no other grant maps to the same target", async () => {
    const deprovision = vi.fn<PluginLifecycle>(() => Effect.void)
    const provision = vi.fn<PluginLifecycle>(() => Effect.void)
    const rt = makeRuntime([fakePlugin({ imperative: true, deprovision, provision })])
    await rt.runPromise(
      Effect.gen(function* () {
        yield* seed({
          mappings: [{ connectedSystemId: "cs-1", localRoleId: "role-editor", externalRoleIdentifier: "ext-editor" }],
        })
        const sql = yield* SqlClient.SqlClient
        yield* sql`UPDATE grants SET revoked_at = NOW() WHERE id = 'g-1'`
      }) as Effect.Effect<void, never, never>,
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runDeprovision("fake-plugin", "g-1", "cs-1", null)
      }),
    )

    expect(deprovision).toHaveBeenCalledTimes(1)
  })

  it("falls through to deprovision when there's no mapping row at all (mapping-less app)", async () => {
    // No connector_mapping seeded → host skips the safety check + runs.
    const deprovision = vi.fn<PluginLifecycle>(() => Effect.void)
    const provision = vi.fn<PluginLifecycle>(() => Effect.void)
    const rt = makeRuntime([fakePlugin({ imperative: true, deprovision, provision })])
    await rt.runPromise(
      Effect.gen(function* () {
        yield* seed()
        const sql = yield* SqlClient.SqlClient
        yield* sql`UPDATE grants SET revoked_at = NOW() WHERE id = 'g-1'`
      }) as Effect.Effect<void, never, never>,
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runDeprovision("fake-plugin", "g-1", "cs-1", null)
      }),
    )

    expect(deprovision).toHaveBeenCalledTimes(1)
  })
})

// ---------------------------------------------------------------------------
// Tests — FK-protected validation gates
// ---------------------------------------------------------------------------
//
// PluginHost has three more validation gates that the real DB schema makes
// unreachable from a healthy data plane (grants.principal_id, grants.role_id
// and roles.application_id are all NOT NULL FKs with ON DELETE CASCADE). They
// are application-level safety code: if a future migration relaxes one of the
// FKs, the gate becomes load-bearing and we'd want to know its error shape
// hasn't drifted.
//
// To exercise the gates we swap the Live repo whose findById matters for the
// gate under test with a Layer.succeed stub that returns null. Everything
// else stays Live. The grant row still exists; the host just gets `null`
// back from the repo lookup.

interface StubOverrides {
  principalById?: Effect.Effect<unknown, never>
  roleById?: Effect.Effect<unknown, never>
  applicationById?: Effect.Effect<unknown, never>
}

function makeRuntimeWithRepoStubs(overrides: StubOverrides) {
  // Each repo stubs just the method PluginHost actually calls (findById on
  // the three repos involved in loadGrantContext). `makeStubService`
  // proxies missing methods to `Effect.die(...)` so an unexpected call
  // surfaces with the method name. Grant + connected-system + connector-
  // mapping repos stay Live so the prior gates pass.
  type PrincipalSvc = Context.Tag.Service<typeof PrincipalRepo>
  type RbacSvc = Context.Tag.Service<typeof RbacRepo>
  type AppSvc = Context.Tag.Service<typeof ApplicationRepo>

  const principalStub =
    overrides.principalById !== undefined
      ? Layer.succeed(
          PrincipalRepo,
          makeStubService<PrincipalSvc>({
            findById: () =>
              overrides.principalById as PrincipalSvc["findById"] extends (...a: never[]) => infer R ? R : never,
          }),
        )
      : PrincipalRepoLiveForFkTests

  const rbacStub =
    overrides.roleById !== undefined
      ? Layer.succeed(
          RbacRepo,
          makeStubService<RbacSvc>({
            findRoleById: () =>
              overrides.roleById as RbacSvc["findRoleById"] extends (...a: never[]) => infer R ? R : never,
          }),
        )
      : RbacRepoLiveForFkTests

  const appStub =
    overrides.applicationById !== undefined
      ? Layer.succeed(
          ApplicationRepo,
          makeStubService<AppSvc>({
            findById: () =>
              overrides.applicationById as AppSvc["findById"] extends (...a: never[]) => infer R ? R : never,
          }),
        )
      : ApplicationRepoLiveForFkTests

  // Other repos PluginHost touches are still Live — they read the seeded DB.
  const layer = PluginHostLive.pipe(
    Layer.provide(
      Layer.mergeAll(
        appStub,
        principalStub,
        rbacStub,
        GrantRepoLiveForFkTests,
        ConnectedSystemRepoLiveForFkTests,
        ConnectorMappingRepoLiveForFkTests,
        LldapStub,
        AuditServiceDev,
        isolatedRegistryStub([fakePlugin()]),
      ),
    ),
    Layer.provideMerge(makeTestDbLayer()),
    Layer.provide(FetchHttpClient.layer),
  )
  return ManagedRuntime.make(layer)
}

// Re-imports of the Live repos at module level — kept here so the override
// helper above can fall back to Live when an override isn't supplied.
import { PrincipalRepoLive as PrincipalRepoLiveForFkTests } from "~/shared/governance/PrincipalRepo.server"
import { RbacRepoLive as RbacRepoLiveForFkTests } from "~/shared/governance/RbacRepo.server"
import { ApplicationRepoLive as ApplicationRepoLiveForFkTests } from "~/shared/governance/ApplicationRepo.server"
import { GrantRepoLive as GrantRepoLiveForFkTests } from "~/shared/governance/GrantRepo.server"
import { ConnectedSystemRepoLive as ConnectedSystemRepoLiveForFkTests } from "~/shared/governance/ConnectedSystemRepo.server"
import { ConnectorMappingRepoLive as ConnectorMappingRepoLiveForFkTests } from "~/shared/governance/ConnectorMappingRepo.server"

describe("PluginHost.runProvision — FK-protected gates (via repo stubs)", () => {
  it("fails PluginHostError when PrincipalRepo.findById returns null", async () => {
    const rt = makeRuntimeWithRepoStubs({ principalById: Effect.succeed(null) })
    await rt.runPromise(seed())
    const exit = await rt.runPromiseExit(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runProvision("fake-plugin", "g-1", "cs-1", null)
      }),
    )
    expect(exit._tag).toBe("Failure")
  })

  it("fails PluginHostError when RbacRepo.findRoleById returns null", async () => {
    const rt = makeRuntimeWithRepoStubs({ roleById: Effect.succeed(null) })
    await rt.runPromise(seed())
    const exit = await rt.runPromiseExit(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runProvision("fake-plugin", "g-1", "cs-1", null)
      }),
    )
    expect(exit._tag).toBe("Failure")
  })

  it("fails PluginHostError when ApplicationRepo.findById returns null", async () => {
    const rt = makeRuntimeWithRepoStubs({ applicationById: Effect.succeed(null) })
    await rt.runPromise(seed())
    const exit = await rt.runPromiseExit(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runProvision("fake-plugin", "g-1", "cs-1", null)
      }),
    )
    expect(exit._tag).toBe("Failure")
  })
})

/**
 * Sonarr and Radarr both map their viewer role to the one `arr-user` group on
 * their own connected system; Seerr has its own group and an `access`
 * entitlement. p-alice and p-bob are people, g-media is a group of them.
 */
const seedArrStack = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name, email)
             VALUES ('p-admin', 'user', 'admin', 'Admin', 'ad@x'),
                    ('p-alice', 'user', 'alice-sub', 'Alice', 'a@x'),
                    ('p-bob', 'user', 'bob-sub', 'Bob', 'b@x'),
                    ('p-nolldap', 'user', NULL, 'No Id', 'n@x')`
  yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name)
             VALUES ('g-media', 'group', 'media', 'Media')`
  yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
             VALUES ('app-sonarr', 'sonarr', 'Sonarr', 'request', 'p-admin'),
                    ('app-radarr', 'radarr', 'Radarr', 'request', 'p-admin'),
                    ('app-seerr', 'seerr', 'Seerr', 'request', 'p-admin')`
  yield* sql`INSERT INTO roles (id, application_id, slug, display_name)
             VALUES ('role-sonarr-viewer', 'app-sonarr', 'viewer', 'Viewer'),
                    ('role-radarr-viewer', 'app-radarr', 'viewer', 'Viewer'),
                    ('role-radarr-admin', 'app-radarr', 'admin', 'Admin'),
                    ('role-seerr-viewer', 'app-seerr', 'viewer', 'Viewer')`
  yield* sql`INSERT INTO entitlements (id, application_id, slug, display_name)
             VALUES ('ent-seerr-access', 'app-seerr', 'access', 'Access')`
  yield* sql`INSERT INTO connected_systems (id, application_id, connector_type, config, status, plugin_slug, plugin_version)
             VALUES ('cs-sonarr', 'app-sonarr', 'plugin', '{}'::jsonb, 'active', 'fake-plugin', '1.0.0'),
                    ('cs-radarr', 'app-radarr', 'plugin', '{}'::jsonb, 'active', 'fake-plugin', '1.0.0'),
                    ('cs-seerr', 'app-seerr', 'plugin', '{}'::jsonb, 'active', 'fake-plugin', '1.0.0')`
  yield* sql`INSERT INTO connector_mappings (id, connected_system_id, local_role_id, external_role_identifier, direction)
             VALUES ('m-sonarr', 'cs-sonarr', 'role-sonarr-viewer', 'arr-user', 'push'),
                    ('m-radarr-v', 'cs-radarr', 'role-radarr-viewer', 'arr-user', 'push'),
                    ('m-radarr-a', 'cs-radarr', 'role-radarr-admin', 'arr-user', 'push'),
                    ('m-seerr', 'cs-seerr', 'role-seerr-viewer', 'seerr-user', 'push')`
  yield* sql`INSERT INTO group_memberships (group_id, member_id)
             VALUES ('g-media', 'p-alice'), ('g-media', 'p-bob'), ('g-media', 'p-nolldap')`
}) as Effect.Effect<void, never, never>

const insertGrant = (id: string, principalId: string, target: { roleId: string } | { entitlementId: string }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    if ("roleId" in target) {
      yield* sql`INSERT INTO grants (id, principal_id, role_id, granted_by, created_at)
                 VALUES (${id}, ${principalId}, ${target.roleId}, 'p-admin', NOW())`
    } else {
      yield* sql`INSERT INTO grants (id, principal_id, entitlement_id, granted_by, created_at)
                 VALUES (${id}, ${principalId}, ${target.entitlementId}, 'p-admin', NOW())`
    }
  }) as Effect.Effect<void, never, never>

const revokeGrant = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`UPDATE grants SET revoked_at = NOW() WHERE id = ${id}`
  }) as Effect.Effect<void, never, never>

describe("PluginHost — access-enforced apps", () => {
  const provisionedPrincipals = (calls: ReadonlyArray<ReadonlyArray<unknown>>) =>
    calls.map(([grantContext]) => (grantContext as GrantContext).principal.id)

  it("provisions the member a group grant job names, not the group", async () => {
    const provision = vi.fn<PluginLifecycle>(() => Effect.void)
    const rt = makeRuntime([fakePlugin({ imperative: true, provision })])
    await rt.runPromise(
      Effect.gen(function* () {
        yield* seedArrStack
        yield* insertGrant("g-group", "g-media", { roleId: "role-sonarr-viewer" })
      }),
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runProvision("fake-plugin", "g-group", "cs-sonarr", "p-alice")
      }),
    )

    expect(provisionedPrincipals(provision.mock.calls)).toEqual(["p-alice"])
  })

  it("skips a member with no external id and the bare group principal", async () => {
    const provision = vi.fn<PluginLifecycle>(() => Effect.void)
    const rt = makeRuntime([fakePlugin({ imperative: true, provision })])
    await rt.runPromise(
      Effect.gen(function* () {
        yield* seedArrStack
        yield* insertGrant("g-group", "g-media", { roleId: "role-sonarr-viewer" })
      }),
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runProvision("fake-plugin", "g-group", "cs-sonarr", "p-nolldap")
        yield* host.runProvision("fake-plugin", "g-group", "cs-sonarr", null)
      }),
    )

    expect(provision).not.toHaveBeenCalled()
  })

  it("makes an add retried after the grant was revoked a no-op", async () => {
    const provision = vi.fn<PluginLifecycle>(() => Effect.void)
    const rt = makeRuntime([fakePlugin({ imperative: true, provision })])
    await rt.runPromise(
      Effect.gen(function* () {
        yield* seedArrStack
        yield* insertGrant("g-group", "g-media", { roleId: "role-sonarr-viewer" })
        yield* insertGrant("g-direct", "p-alice", { roleId: "role-radarr-viewer" })
        yield* revokeGrant("g-group")
        yield* revokeGrant("g-direct")
      }),
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runProvision("fake-plugin", "g-group", "cs-sonarr", "p-alice")
        yield* host.runProvision("fake-plugin", "g-direct", "cs-radarr", null)
      }),
    )

    expect(provision).not.toHaveBeenCalled()
  })

  it("makes an add for a member who left the group a no-op", async () => {
    const provision = vi.fn<PluginLifecycle>(() => Effect.void)
    const rt = makeRuntime([fakePlugin({ imperative: true, provision })])
    await rt.runPromise(
      Effect.gen(function* () {
        yield* seedArrStack
        yield* insertGrant("g-group", "g-media", { roleId: "role-sonarr-viewer" })
        const sql = yield* SqlClient.SqlClient
        yield* sql`DELETE FROM group_memberships WHERE group_id = 'g-media' AND member_id = 'p-bob'`
      }) as Effect.Effect<void, never, never>,
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runProvision("fake-plugin", "g-group", "cs-sonarr", "p-bob")
      }),
    )

    expect(provision).not.toHaveBeenCalled()
  })

  it("keeps the shared group while another grant, direct or through a group, still resolves to it", async () => {
    const deprovision = vi.fn<PluginLifecycle>(() => Effect.void)
    const rt = makeRuntime([fakePlugin({ imperative: true, provision: () => Effect.void, deprovision })])
    await rt.runPromise(
      Effect.gen(function* () {
        yield* seedArrStack
        // Alice holds Sonarr directly and Radarr through the group.
        yield* insertGrant("g-sonarr", "p-alice", { roleId: "role-sonarr-viewer" })
        yield* insertGrant("g-radarr-group", "g-media", { roleId: "role-radarr-viewer" })
        yield* revokeGrant("g-sonarr")
      }),
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runDeprovision("fake-plugin", "g-sonarr", "cs-sonarr", null)
      }),
    )
    expect(deprovision).not.toHaveBeenCalled()

    // Bob only had the group; once it is the last grant to go, he leaves.
    await rt.runPromise(
      Effect.gen(function* () {
        yield* revokeGrant("g-radarr-group")
        const host = yield* PluginHost
        yield* host.runDeprovision("fake-plugin", "g-radarr-group", "cs-radarr", "p-alice")
        yield* host.runDeprovision("fake-plugin", "g-radarr-group", "cs-radarr", "p-bob")
      }),
    )
    expect(provisionedPrincipals(deprovision.mock.calls)).toEqual(["p-alice", "p-bob"])
  })

  it("provisions and deprovisions a direct access entitlement grant as the viewer role", async () => {
    const provision = vi.fn<PluginLifecycle>(() => Effect.void)
    const deprovision = vi.fn<PluginLifecycle>(() => Effect.void)
    const rt = makeRuntime([fakePlugin({ imperative: true, provision, deprovision })])
    await rt.runPromise(
      Effect.gen(function* () {
        yield* seedArrStack
        yield* insertGrant("g-access", "p-alice", { entitlementId: "ent-seerr-access" })
      }),
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runProvision("fake-plugin", "g-access", "cs-seerr", null)
      }),
    )
    expect(provision).toHaveBeenCalledTimes(1)
    const grantContext = provision.mock.calls[0][0]
    expect(grantContext.role.id).toBe("role-seerr-viewer")
    expect(grantContext.grant.id).toBe("g-access")

    await rt.runPromise(
      Effect.gen(function* () {
        yield* revokeGrant("g-access")
        const host = yield* PluginHost
        yield* host.runDeprovision("fake-plugin", "g-access", "cs-seerr", null)
      }),
    )
    expect(deprovision).toHaveBeenCalledTimes(1)
  })

  it("keeps a person in the group while a role grant overlaps their revoked entitlement grant", async () => {
    const deprovision = vi.fn<PluginLifecycle>(() => Effect.void)
    const rt = makeRuntime([fakePlugin({ imperative: true, provision: () => Effect.void, deprovision })])
    await rt.runPromise(
      Effect.gen(function* () {
        yield* seedArrStack
        yield* insertGrant("g-access", "p-alice", { entitlementId: "ent-seerr-access" })
        yield* insertGrant("g-role", "p-alice", { roleId: "role-seerr-viewer" })
        yield* revokeGrant("g-access")
      }),
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runDeprovision("fake-plugin", "g-access", "cs-seerr", null)
      }),
    )
    expect(deprovision).not.toHaveBeenCalled()
  })

  it("keeps a person in the group while an entitlement grant overlaps their revoked role grant", async () => {
    const deprovision = vi.fn<PluginLifecycle>(() => Effect.void)
    const rt = makeRuntime([fakePlugin({ imperative: true, provision: () => Effect.void, deprovision })])
    await rt.runPromise(
      Effect.gen(function* () {
        yield* seedArrStack
        yield* insertGrant("g-access", "p-alice", { entitlementId: "ent-seerr-access" })
        yield* insertGrant("g-role", "p-alice", { roleId: "role-seerr-viewer" })
        yield* revokeGrant("g-role")
      }),
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runDeprovision("fake-plugin", "g-role", "cs-seerr", null)
      }),
    )
    expect(deprovision).not.toHaveBeenCalled()
  })

  it("skips a stale deprovision when the member was removed and re-added", async () => {
    const deprovision = vi.fn<PluginLifecycle>(() => Effect.void)
    const rt = makeRuntime([fakePlugin({ imperative: true, provision: () => Effect.void, deprovision })])
    await rt.runPromise(
      Effect.gen(function* () {
        yield* seedArrStack
        yield* insertGrant("g-group", "g-media", { roleId: "role-sonarr-viewer" })
        const sql = yield* SqlClient.SqlClient
        yield* sql`DELETE FROM group_memberships WHERE group_id = 'g-media' AND member_id = 'p-alice'`
        yield* sql`INSERT INTO group_memberships (group_id, member_id) VALUES ('g-media', 'p-alice')`
      }) as Effect.Effect<void, never, never>,
    )

    await rt.runPromise(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runDeprovision("fake-plugin", "g-group", "cs-sonarr", "p-alice")
      }),
    )

    expect(deprovision).not.toHaveBeenCalled()
  })

  it("still refuses an entitlement grant that is not an access grant", async () => {
    const provision = vi.fn<PluginLifecycle>(() => Effect.void)
    const rt = makeRuntime([fakePlugin({ imperative: true, provision })])
    await rt.runPromise(
      Effect.gen(function* () {
        yield* seedArrStack
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO entitlements (id, application_id, slug, display_name)
                   VALUES ('ent-seerr-read', 'app-seerr', 'read', 'Read')`
        yield* insertGrant("g-read", "p-alice", { entitlementId: "ent-seerr-read" })
      }) as Effect.Effect<void, never, never>,
    )

    const exit = await rt.runPromiseExit(
      Effect.gen(function* () {
        const host = yield* PluginHost
        yield* host.runProvision("fake-plugin", "g-read", "cs-seerr", null)
      }),
    )
    expect(exit._tag).toBe("Failure")
    expect(provision).not.toHaveBeenCalled()
  })
})
