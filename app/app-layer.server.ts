import { Layer } from "effect"
import { FetchHttpClient } from "@effect/platform"
import { LldapUserManagerLive } from "./shared/services/LldapClient.server"
import { VaultCertManagerLive } from "./slices/certificates/VaultPki.server"
import { ClientCaTrustLive, ClientCaTrustDev } from "./shared/services/ClientCaTrust.server"
import { EmailServiceLive, EmailServiceDev } from "./shared/services/EmailService.server"
import { OidcClientLive, OidcClientDev } from "./shared/services/OidcClient.server"
import { CertManagerDev } from "./slices/certificates/CertManager.server"
import { UserManagerDev } from "./shared/services/UserManager.server"
import { InviteRepoLive } from "./shared/services/InviteRepo.server"
import { PreferencesRepoLive } from "./shared/services/PreferencesRepo.server"
import { CertificateRepoLive } from "./shared/services/CertificateRepo.server"
import { CertRenewalRequestRepoLive } from "./slices/certificates/CertRenewalRequestRepo.server"
import { CertRevealRepoLive } from "./shared/services/CertRevealRepo.server"
import { RecoveryRepoLive } from "./slices/recovery/RecoveryRepo.server"
import { DiscordNotifierLive } from "./shared/services/DiscordNotifier.server"
import { DbLive, DbDevLive, makeEmbeddedDbLayer } from "~/shared/db/client.server"
import { OtelLayer } from "~/shared/telemetry.server"

// Governance services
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
import { AuditServiceLive, AuditServiceDev } from "~/shared/governance/AuditService.server"
import { ApiKeyRepoLive } from "~/shared/governance/ApiKeyRepo.server"
import { ProvisioningServiceLive, ProvisioningServiceDev } from "~/shared/governance/ProvisioningService.server"
import { GroupSyncServiceLive } from "~/shared/governance/GroupSyncService.server"
import { GroupMappingRepoLive } from "~/slices/grants/GroupMappingRepo.server"
import { config } from "~/shared/config.server"
import { OperatorClientLive, OperatorClientDev } from "./shared/services/OperatorClient.server"
import { ForgejoClientLive, ForgejoClientDev } from "./slices/git-keys/ForgejoClient.server"
import { AppSyncServiceLive } from "~/shared/governance/AppSyncService.server"

// Plugin system
import { PluginRegistryLive } from "~/shared/plugins/PluginRegistry.server"
import { PluginHostLive } from "~/shared/plugins/PluginHost.server"
import { LldapClientLive } from "~/shared/services/LldapClient.server"

const isDevServer = process.env.NODE_ENV === "development" && process.env.VITEST !== "true"

// DB layer selection:
//  - DURO_DB_PATH set  → embedded file-backed PGlite (chart's `mode: embedded`),
//    a single-pod deployment with no external Postgres.
//  - dev server        → in-memory PGlite + dev seed.
//  - otherwise (prod)  → real Postgres via DATABASE_URL.
const embeddedDbPath = process.env.DURO_DB_PATH
// Exported so the runtime can build a DB-only ManagedRuntime that shares this
// exact layer (one pool) with the full app runtime — see runtime.server.ts.
export const AppDbLive = embeddedDbPath ? makeEmbeddedDbLayer(embeddedDbPath) : isDevServer ? DbDevLive : DbLive

// Shared governance repos — extracted as a single Layer value so both the
// outer AppLayer merge and the PluginHostWired sub-provide resolve to the
// SAME memoized build. Same-value references = one build in Effect's Layer.
const GovernanceRepos = Layer.mergeAll(
  PrincipalRepoLive,
  RbacRepoLive,
  GrantRepoLive,
  ConnectedSystemRepoLive,
  ConnectorMappingRepoLive,
  ApprovalPolicyRepoLive,
)

// PluginHostLive depends on governance repos, LldapClient, AuditService,
// ApplicationRepo, and PluginRegistry. Build a dedicated wired layer so
// its Service Tag stays dependency-free and callers only need PluginHost.
const PluginHostWired = PluginHostLive.pipe(
  Layer.provide(
    Layer.mergeAll(
      GovernanceRepos,
      ApplicationRepoLive,
      PluginRegistryLive,
      LldapClientLive,
      isDevServer ? AuditServiceDev : AuditServiceLive,
    ),
  ),
)

// AppSyncServiceLive resolves its dependencies at layer build (Layer.effect),
// so provide them here — mirrors PluginHostWired. Same-value layer references
// (GovernanceRepos, ApplicationRepoLive, …) memoize to a single build.
const AppSyncServiceWired = AppSyncServiceLive.pipe(
  Layer.provide(
    Layer.mergeAll(
      GovernanceRepos,
      ApplicationRepoLive,
      PluginRegistryLive,
      isDevServer ? OperatorClientDev : OperatorClientLive,
    ),
  ),
)

export const AppLayer = Layer.mergeAll(
  // Existing services
  isDevServer ? UserManagerDev : LldapUserManagerLive,
  isDevServer ? CertManagerDev : VaultCertManagerLive,
  isDevServer ? ClientCaTrustDev : ClientCaTrustLive,
  isDevServer ? EmailServiceDev : EmailServiceLive,
  isDevServer ? OidcClientDev : OidcClientLive,
  InviteRepoLive,
  PreferencesRepoLive,
  CertificateRepoLive,
  CertRenewalRequestRepoLive,
  CertRevealRepoLive,
  RecoveryRepoLive,
  DiscordNotifierLive,
  // Governance services
  ApplicationRepoLive,
  GovernanceRepos,
  AuthzEngineLive,
  AccessRequestRepoLive,
  AccessInvitationRepoLive,
  isDevServer ? AuditServiceDev : AuditServiceLive,
  ApiKeyRepoLive,
  isDevServer ? ProvisioningServiceDev : ProvisioningServiceLive,
  GroupSyncServiceLive,
  GroupMappingRepoLive,
  isDevServer ? OperatorClientDev : OperatorClientLive,
  // Gated on config, not isDevServer: setting FORGEJO_URL in .env.dev opts a
  // local session into the Live client for hands-on testing.
  config.forgejoUrl ? ForgejoClientLive : ForgejoClientDev,
  AppSyncServiceWired,
  // Plugin system
  PluginRegistryLive,
  PluginHostWired,
).pipe(Layer.provideMerge(AppDbLive), Layer.provide(OtelLayer), Layer.provide(FetchHttpClient.layer))
