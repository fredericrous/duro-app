import { Effect, Layer, ManagedRuntime } from "effect"
import { FetchHttpClient } from "@effect/platform"
import * as SqlClient from "@effect/sql/SqlClient"
import { makeTestDbLayer } from "~/shared/db/client.server"

// Governance — all Live; tests run real Effect against real PGlite.
import { PrincipalRepoLive } from "~/shared/governance/PrincipalRepo.server"
import { ApplicationRepoLive } from "~/shared/governance/ApplicationRepo.server"
import { RbacRepoLive } from "~/shared/governance/RbacRepo.server"
import { GrantRepoLive } from "~/shared/governance/GrantRepo.server"
import { ConnectedSystemRepoLive } from "~/shared/governance/ConnectedSystemRepo.server"
import { ConnectorMappingRepoLive } from "~/shared/governance/ConnectorMappingRepo.server"
import { ApprovalPolicyRepoLive } from "~/slices/applications/ApprovalPolicyRepo.server"
import { AuthzEngineLive } from "~/shared/governance/AuthzEngine.server"
import { AccessRequestRepoLive } from "~/shared/governance/AccessRequestRepo.server"
import { AccessInvitationRepoLive } from "~/slices/invitations/AccessInvitationRepo.server"
import { AuditServiceDev } from "~/shared/governance/AuditService.server"
import { ApiKeyRepoLive } from "~/shared/governance/ApiKeyRepo.server"
import { ProvisioningServiceDev } from "~/shared/governance/ProvisioningService.server"
import { GroupSyncServiceLive } from "~/shared/governance/GroupSyncService.server"
import { GroupMappingRepoLive } from "~/slices/grants/GroupMappingRepo.server"
import { AppSyncServiceLive } from "~/shared/governance/AppSyncService.server"

// Services — Live repos, Dev variants of external clients. No real HTTP/LDAP/Vault.
import { InviteRepoLive } from "~/shared/services/InviteRepo.server"
import { PreferencesRepoLive } from "~/shared/services/PreferencesRepo.server"
import { CertificateRepoLive } from "~/shared/services/CertificateRepo.server"
import { CertRevealRepoLive } from "~/shared/services/CertRevealRepo.server"
import { RecoveryRepoLive } from "~/slices/recovery/RecoveryRepo.server"
import { DiscordNotifierDev } from "~/shared/services/DiscordNotifier.server"
import { CertManagerDev } from "~/slices/certificates/CertManager.server"
import { ClientCaTrustDev } from "~/shared/services/ClientCaTrust.server"
import { EmailServiceDev } from "~/shared/services/EmailService.server"
import { OidcClientDev } from "~/shared/services/OidcClient.server"
import { OperatorClientDev } from "~/shared/services/OperatorClient.server"
import { UserManagerDev } from "~/shared/services/UserManager.server"

// Plugins
import { PluginRegistryLive } from "~/shared/plugins/PluginRegistry.server"

/**
 * Test AppLayer: mirrors production AppLayer but swaps the DB for PGlite
 * (in-memory) and external clients for their Dev variants. Repos themselves
 * are all Live — tests exercise real SQL against the in-memory database.
 *
 * Use this when you want a route loader/action to run end-to-end without
 * hand-crafted mocks. Seed via `seedTestDb(effect)`, call the loader, assert.
 */
const GovernanceRepos = Layer.mergeAll(
  PrincipalRepoLive,
  RbacRepoLive,
  GrantRepoLive,
  ConnectedSystemRepoLive,
  ConnectorMappingRepoLive,
  ApprovalPolicyRepoLive,
)

// PluginHost intentionally NOT included by default. It pulls LldapClientLive
// which reads LLDAP_ADMIN_PASS from the environment, and the tests that don't
// exercise plugin provisioning shouldn't be forced to set that. Tests that
// need PluginHost can compose it via Layer.provideMerge over `TestAppLayer`.

// AppSyncServiceLive resolves its dependencies at layer build (Layer.effect),
// so provide them here — mirrors AppSyncServiceWired in AppLayer.server.ts.
const AppSyncServiceWired = AppSyncServiceLive.pipe(
  Layer.provide(Layer.mergeAll(GovernanceRepos, ApplicationRepoLive, PluginRegistryLive, OperatorClientDev)),
)

export const TestAppLayer = Layer.mergeAll(
  UserManagerDev,
  CertManagerDev,
  // Route tests present fixture certs no real CA signed; issuer rejection is
  // covered by ClientCaTrust and resolvePendingCertInvite's own tests.
  ClientCaTrustDev,
  EmailServiceDev,
  OidcClientDev,
  InviteRepoLive,
  PreferencesRepoLive,
  CertificateRepoLive,
  CertRevealRepoLive,
  RecoveryRepoLive,
  DiscordNotifierDev,
  ApplicationRepoLive,
  GovernanceRepos,
  AuthzEngineLive,
  AccessRequestRepoLive,
  AccessInvitationRepoLive,
  AuditServiceDev,
  ApiKeyRepoLive,
  ProvisioningServiceDev,
  GroupSyncServiceLive,
  GroupMappingRepoLive,
  OperatorClientDev,
  AppSyncServiceWired,
  PluginRegistryLive,
).pipe(Layer.provideMerge(makeTestDbLayer()), Layer.provide(FetchHttpClient.layer))

// Lazily-built singleton runtime. Cheap to keep across tests within a file:
// the PGlite layer is built once per ManagedRuntime; truncating between tests
// gives us a clean DB without rebuilding the runtime.
let runtime: ManagedRuntime.ManagedRuntime<unknown, never> | null = null

function getRuntime(): ManagedRuntime.ManagedRuntime<unknown, never> {
  if (!runtime) {
    runtime = ManagedRuntime.make(TestAppLayer) as ManagedRuntime.ManagedRuntime<unknown, never>
  }
  return runtime
}

/**
 * `runEffect` replacement bound to the test AppLayer. Use this in a
 * `vi.mock("~/runtime.server", ...)` so route loaders/actions execute
 * against the real test runtime instead of needing per-call mocks.
 */
// `any` requirements: the runtime provides every service in TestAppLayer
// (SqlClient + all repos + dev clients). Narrowing the requirement type would
// just force every test call site to assert which layer services they touch.
export function testRunEffect<A, E>(effect: Effect.Effect<A, E, any>): Promise<A> {
  return getRuntime().runPromise(effect) as Promise<A>
}

/**
 * Wipe every data table between tests. Call from `beforeEach` to keep tests
 * isolated. The PGlite instance + migration state is preserved (fast).
 *
 * SQL kept in sync with `makeTestDbLayer()` in `app/shared/db/client.server.ts`.
 */
export function truncateAll(): Promise<void> {
  return testRunEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`TRUNCATE
        provisioning_jobs, connector_mappings, connected_systems,
        api_keys, audit_events, access_invitation_items, access_invitations,
        request_approvals, access_requests, approval_policies,
        grants, role_entitlements, entitlements, roles, resources,
        group_mappings, applications, group_memberships, principals,
        invites, user_revocations, user_preferences, user_certificates,
        recovery_requests, cert_reveal_tokens
        RESTART IDENTITY CASCADE`
    }) as Effect.Effect<void, never, never>,
  )
}

/**
 * Run an arbitrary seeding Effect against the test DB. Thin wrapper around
 * `testRunEffect` named for intent — readability matters in test files.
 */
export function seedTestDb<A, E>(effect: Effect.Effect<A, E, any>): Promise<A> {
  return testRunEffect(effect)
}

/** Tear down the runtime (call from `afterAll` if you want a fully fresh runtime per file). */
export async function disposeTestRuntime(): Promise<void> {
  if (runtime) {
    await runtime.dispose()
    runtime = null
  }
}
