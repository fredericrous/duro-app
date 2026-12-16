import { Effect } from "effect"
import { RbacRepo } from "~/lib/governance/RbacRepo.server"
import type { Entitlement, Role } from "~/lib/governance/types"
import { mentionedAppIds } from "~/lib/governance/invitation-items"

/** Load the roles and entitlements of the applications the posted items name. */
export const loadItemCatalog = (rawValues: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const rbac = yield* RbacRepo
    const rolesByApp: Record<string, Role[]> = {}
    const entitlementsByApp: Record<string, Entitlement[]> = {}
    for (const appId of mentionedAppIds(rawValues)) {
      rolesByApp[appId] = yield* rbac.listRoles(appId)
      entitlementsByApp[appId] = yield* rbac.listEntitlements(appId)
    }
    return { rolesByApp, entitlementsByApp }
  })
