import { Cause, Context, Duration, Effect, Exit, Layer, Schema } from "effect"
import { PluginRegistry } from "./PluginRegistry.server"
import { PluginHostError, type PluginNotFound } from "./errors"
import { applyPermissionStrategy, reversePermissionStrategy } from "./interpreter"
import { makeScopedLldapClient } from "./scoped/ScopedLldapClient"
import { makeScopedHttpClient } from "./scoped/ScopedHttpClient"
import { makeScopedVaultClient } from "./scoped/ScopedVaultClient"
import { makeScopedAuditService } from "./scoped/ScopedAuditService"
import type { GrantContext, PluginManifest, PluginServices } from "./contracts"
import { ACCESS_GRANT_APP_SLUGS, type Grant } from "~/shared/governance/types"
import { GrantRepo } from "~/shared/governance/GrantRepo.server"
import { PrincipalRepo } from "~/shared/governance/PrincipalRepo.server"
import { RbacRepo } from "~/shared/governance/RbacRepo.server"
import { ApplicationRepo } from "~/shared/governance/ApplicationRepo.server"
import { ConnectedSystemRepo } from "~/shared/governance/ConnectedSystemRepo.server"
import { ConnectorMappingRepo } from "~/shared/governance/ConnectorMappingRepo.server"
import { LldapClient } from "~/shared/services/LldapClient.server"
import { AuditService } from "~/shared/governance/AuditService.server"

// ---------------------------------------------------------------------------
// Service tag
// ---------------------------------------------------------------------------

export class PluginHost extends Context.Tag("PluginHost")<
  PluginHost,
  {
    readonly runProvision: (
      pluginSlug: string,
      grantId: string,
      connectedSystemId: string,
      memberPrincipalId: string | null,
    ) => Effect.Effect<void, PluginHostError | PluginNotFound>
    readonly runDeprovision: (
      pluginSlug: string,
      grantId: string,
      connectedSystemId: string,
      memberPrincipalId: string | null,
    ) => Effect.Effect<void, PluginHostError | PluginNotFound>
  }
>() {}

// ---------------------------------------------------------------------------
// Live layer — captures all dependencies at build time
// ---------------------------------------------------------------------------

export const PluginHostLive = Layer.effect(
  PluginHost,
  Effect.gen(function* () {
    const registry = yield* PluginRegistry
    const grantRepo = yield* GrantRepo
    const principalRepo = yield* PrincipalRepo
    const rbac = yield* RbacRepo
    const appRepo = yield* ApplicationRepo
    const connectedSystems = yield* ConnectedSystemRepo
    const connectorMappings = yield* ConnectorMappingRepo
    const lldap = yield* LldapClient
    const audit = yield* AuditService

    /**
     * The role whose mapping a grant resolves to. A role grant is its own role;
     * an `access` entitlement grant on one of the access-enforced apps resolves
     * to that app's viewer role, which every template maps to the app's group.
     */
    const resolveEffectiveRole = (grant: Grant, grantId: string) =>
      Effect.gen(function* () {
        if (grant.roleId) {
          const role = yield* rbac.findRoleById(grant.roleId)
          if (!role)
            return yield* new PluginHostError({ pluginSlug: "", grantId, message: `Role ${grant.roleId} not found` })
          return role
        }
        const entitlement = grant.entitlementId ? yield* rbac.findEntitlementById(grant.entitlementId) : null
        if (!entitlement || entitlement.slug !== "access")
          return yield* new PluginHostError({
            pluginSlug: "",
            grantId,
            message: "Only role grants and access entitlement grants are supported by the plugin host",
          })
        const entitlementApp = yield* appRepo.findById(entitlement.applicationId)
        if (!entitlementApp || !ACCESS_GRANT_APP_SLUGS.includes(entitlementApp.slug))
          return yield* new PluginHostError({
            pluginSlug: "",
            grantId,
            message: `Access entitlement grants are not supported for application ${entitlement.applicationId}`,
          })
        const roles = yield* rbac.listRoles(entitlement.applicationId)
        const viewer = roles.find((candidate) => candidate.slug === "viewer")
        if (!viewer)
          return yield* new PluginHostError({
            pluginSlug: "",
            grantId,
            message: `Application ${entitlementApp.slug} has no viewer role to resolve its access entitlement`,
          })
        return viewer
      })

    const loadGrantContext = (grantId: string, connectedSystemId: string, memberPrincipalId: string | null) =>
      Effect.gen(function* () {
        const grant = yield* grantRepo.findById(grantId)
        if (!grant)
          return yield* new PluginHostError({ pluginSlug: "", grantId, message: `Grant ${grantId} not found` })

        const principal = yield* principalRepo.findById(memberPrincipalId ?? grant.principalId)
        if (!principal)
          return yield* new PluginHostError({
            pluginSlug: "",
            grantId,
            message: `Principal ${memberPrincipalId ?? grant.principalId} not found`,
          })

        const role = yield* resolveEffectiveRole(grant, grantId)

        const app = yield* appRepo.findById(role.applicationId)
        if (!app)
          return yield* new PluginHostError({
            pluginSlug: "",
            grantId,
            message: `Application ${role.applicationId} not found`,
          })

        // Load the SPECIFIC connected system for this job, not just
        // any plugin system on the app. Critical for multi-plugin apps.
        const system = yield* connectedSystems.findById(connectedSystemId)
        if (!system)
          return yield* new PluginHostError({
            pluginSlug: "",
            grantId,
            message: `ConnectedSystem ${connectedSystemId} not found`,
          })

        const config: Record<string, unknown> =
          typeof system.config === "string"
            ? (JSON.parse(system.config) as Record<string, unknown>)
            : ((system.config ?? {}) as Record<string, unknown>)

        return {
          grant,
          role,
          principal,
          applicationId: role.applicationId,
          applicationSlug: app.slug,
          config,
          connectedSystemId,
        } satisfies GrantContext & { connectedSystemId: string }
      }).pipe(
        Effect.mapError((e) =>
          e instanceof PluginHostError
            ? e
            : new PluginHostError({ pluginSlug: "", message: `Failed to load grant context: ${e}`, cause: e }),
        ),
      )

    const buildServices = (
      pluginSlug: string,
      manifest: PluginManifest,
      config: Record<string, unknown>,
    ): PluginServices => {
      const scopedVault = makeScopedVaultClient(manifest)
      return {
        lldap: makeScopedLldapClient(lldap, manifest, config),
        http: makeScopedHttpClient(manifest, scopedVault),
        vault: scopedVault,
        audit: makeScopedAuditService(audit, manifest),
        log: (message, annotations) =>
          Effect.log(message).pipe(Effect.annotateLogs({ ...annotations, plugin: pluginSlug })),
      }
    }

    const emitSkipped = (
      pluginSlug: string,
      grantId: string,
      grantContext: GrantContext,
      operation: "provision" | "deprovision",
      reason: string,
    ) =>
      audit
        .emit({
          eventType: "plugin.action.skipped",
          targetType: "grant",
          targetId: grantId,
          applicationId: grantContext.applicationId,
          metadata: { plugin: pluginSlug, operation, reason },
        })
        .pipe(
          Effect.catchAll((e) => Effect.logWarning("plugin.action.skipped audit emit failed", { error: String(e) })),
        )

    /** A group principal or a principal with no external id names no LLDAP user to act on. */
    const hasNoUserToActOn = (grantContext: GrantContext) =>
      grantContext.principal.principalType === "group" || !grantContext.principal.externalId

    return {
      runProvision: (pluginSlug, grantId, connectedSystemId, memberPrincipalId) =>
        Effect.gen(function* () {
          const plugin = yield* registry.get(pluginSlug)
          const grantContext = yield* loadGrantContext(grantId, connectedSystemId, memberPrincipalId)
          const { manifest } = plugin

          // Validate config against schema
          yield* Effect.try({
            try: () => Schema.decodeUnknownSync(manifest.configSchema)(grantContext.config),
            catch: (e) =>
              new PluginHostError({ pluginSlug, grantId, message: `Config validation failed: ${e}`, cause: e }),
          })

          if (hasNoUserToActOn(grantContext)) {
            yield* emitSkipped(pluginSlug, grantId, grantContext, "provision", "principal_has_no_external_user")
            return
          }

          // A retried add must not outlive the access it was enqueued for: the
          // desired membership is recomputed now, so an add that runs after a
          // revoke or a membership removal is a no-op.
          const stillDesired = yield* grantRepo
            .isActiveFor(grantId, grantContext.principal.id)
            .pipe(
              Effect.mapError(
                (e) =>
                  new PluginHostError({ pluginSlug, grantId, message: `Desired-membership check failed`, cause: e }),
              ),
            )
          if (!stillDesired) {
            yield* emitSkipped(pluginSlug, grantId, grantContext, "provision", "grant_no_longer_active_for_principal")
            return
          }

          const pluginServices = buildServices(pluginSlug, manifest, grantContext.config)

          // Audit: invoked
          yield* audit
            .emit({
              eventType: "plugin.action.invoked",
              targetType: "grant",
              targetId: grantId,
              applicationId: grantContext.applicationId,
              metadata: {
                plugin: pluginSlug,
                operation: "provision",
                roleSlug: grantContext.role.slug,
                principalId: grantContext.principal.id,
              },
            })
            .pipe(
              Effect.catchAll((e) =>
                Effect.logWarning("plugin.action.invoked audit emit failed", { error: String(e) }),
              ),
            )

          // Dispatch: declarative or imperative
          const work =
            manifest.imperative && plugin.provision
              ? plugin.provision(grantContext, pluginServices)
              : applyPermissionStrategy(
                  manifest.permissionStrategy.byRoleSlug[grantContext.role.slug] ?? [],
                  grantContext,
                  pluginServices,
                )

          // Timeout + audit envelope
          yield* work.pipe(
            Effect.timeout(Duration.millis(manifest.timeoutMs)),
            Effect.mapError(
              (e) =>
                new PluginHostError({
                  pluginSlug,
                  grantId,
                  message: e instanceof Error ? e.message : String(e),
                  cause: e,
                }),
            ),
            Effect.onExit((exit) =>
              audit
                .emit({
                  eventType: Exit.isSuccess(exit) ? "plugin.action.completed" : "plugin.action.failed",
                  targetType: "grant",
                  targetId: grantId,
                  applicationId: grantContext.applicationId,
                  metadata: {
                    plugin: pluginSlug,
                    operation: "provision",
                    ...(Exit.isFailure(exit) ? { cause: Cause.pretty(exit.cause) } : {}),
                  },
                })
                .pipe(
                  Effect.catchAll((e) => Effect.logWarning("plugin.action audit emit failed", { error: String(e) })),
                ),
            ),
          )
        }),

      runDeprovision: (pluginSlug, grantId, connectedSystemId, memberPrincipalId) =>
        Effect.gen(function* () {
          const plugin = yield* registry.get(pluginSlug)
          const grantContext = yield* loadGrantContext(grantId, connectedSystemId, memberPrincipalId)
          const { manifest } = plugin

          yield* Effect.try({
            try: () => Schema.decodeUnknownSync(manifest.configSchema)(grantContext.config),
            catch: (e) =>
              new PluginHostError({ pluginSlug, grantId, message: `Config validation failed: ${e}`, cause: e }),
          })

          if (hasNoUserToActOn(grantContext)) {
            yield* emitSkipped(pluginSlug, grantId, grantContext, "deprovision", "principal_has_no_external_user")
            return
          }

          // A stale deprovision must not outlive a re-grant: when the member
          // has regained access since the job was enqueued, there is nothing to remove.
          const regainedAccess = yield* grantRepo
            .isActiveFor(grantId, grantContext.principal.id)
            .pipe(
              Effect.mapError(
                (e) =>
                  new PluginHostError({ pluginSlug, grantId, message: `Desired-membership check failed`, cause: e }),
              ),
            )
          if (regainedAccess) {
            yield* emitSkipped(pluginSlug, grantId, grantContext, "deprovision", "member_regained_access")
            return
          }

          // Over-revoke safety check (invariant 1): use the SPECIFIC
          // connected system for this job, not any system on the app.
          const mapping = yield* connectorMappings
            .findByConnectedSystemAndRole(connectedSystemId, grantContext.role.id)
            .pipe(
              Effect.mapError(
                (e) => new PluginHostError({ pluginSlug, grantId, message: `Failed to load mapping`, cause: e }),
              ),
            )

          if (mapping) {
            const hasOther = yield* grantRepo
              .hasOtherActiveMappingTo({
                excludeGrantId: grantId,
                principalId: grantContext.principal.id,
                connectedSystemId: mapping.connectedSystemId,
                externalRoleIdentifier: mapping.externalRoleIdentifier,
              })
              .pipe(
                Effect.mapError(
                  (e) => new PluginHostError({ pluginSlug, grantId, message: `Over-revoke check failed`, cause: e }),
                ),
              )

            if (hasOther) {
              yield* audit
                .emit({
                  eventType: "plugin.action.skipped",
                  targetType: "grant",
                  targetId: grantId,
                  applicationId: grantContext.applicationId,
                  metadata: {
                    plugin: pluginSlug,
                    operation: "deprovision",
                    reason: "other_active_grant_maps_to_same_target",
                  },
                })
                .pipe(
                  Effect.catchAll((e) =>
                    Effect.logWarning("plugin.action.skipped audit emit failed", { error: String(e) }),
                  ),
                )
              return
            }
          }

          const pluginServices = buildServices(pluginSlug, manifest, grantContext.config)

          yield* audit
            .emit({
              eventType: "plugin.action.invoked",
              targetType: "grant",
              targetId: grantId,
              applicationId: grantContext.applicationId,
              metadata: {
                plugin: pluginSlug,
                operation: "deprovision",
                roleSlug: grantContext.role.slug,
                principalId: grantContext.principal.id,
              },
            })
            .pipe(
              Effect.catchAll((e) =>
                Effect.logWarning("plugin.action.invoked audit emit failed", { error: String(e) }),
              ),
            )

          const work =
            manifest.imperative && plugin.deprovision
              ? plugin.deprovision(grantContext, pluginServices)
              : reversePermissionStrategy(
                  manifest.permissionStrategy.byRoleSlug[grantContext.role.slug] ?? [],
                  grantContext,
                  pluginServices,
                )

          yield* work.pipe(
            Effect.timeout(Duration.millis(manifest.timeoutMs)),
            Effect.mapError(
              (e) =>
                new PluginHostError({
                  pluginSlug,
                  grantId,
                  message: e instanceof Error ? e.message : String(e),
                  cause: e,
                }),
            ),
            Effect.onExit((exit) =>
              audit
                .emit({
                  eventType: Exit.isSuccess(exit) ? "plugin.action.completed" : "plugin.action.failed",
                  targetType: "grant",
                  targetId: grantId,
                  applicationId: grantContext.applicationId,
                  metadata: {
                    plugin: pluginSlug,
                    operation: "deprovision",
                    ...(Exit.isFailure(exit) ? { cause: Cause.pretty(exit.cause) } : {}),
                  },
                })
                .pipe(
                  Effect.catchAll((e) => Effect.logWarning("plugin.action audit emit failed", { error: String(e) })),
                ),
            ),
          )
        }),
    }
  }),
)
