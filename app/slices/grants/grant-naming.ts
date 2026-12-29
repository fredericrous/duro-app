import type { Grant } from "~/shared/governance/types"

/** Display names for grants, as the admin grants table shows them. */

export type GrantWithNames = Grant & {
  principalName: string
  applicationId: string | null
  applicationName: string
  roleName: string
  entitlementName: string | null
  grantedByName: string
}

interface ScopedName {
  name: string
  appId: string
}

export interface GrantNameMaps {
  principalMap: ReadonlyMap<string, string>
  appNameById: ReadonlyMap<string, string>
  roleInfoById: ReadonlyMap<string, ScopedName>
  entInfoById: ReadonlyMap<string, ScopedName>
}

/** A grant is role XOR entitlement; both are scoped to one application, so the
 *  app comes from whichever side is set. An unknown name shows as its raw id. */
export function nameGrant(grant: Grant, maps: GrantNameMaps): GrantWithNames {
  const { principalMap, appNameById, roleInfoById, entInfoById } = maps
  const roleInfo = grant.roleId ? roleInfoById.get(grant.roleId) : undefined
  const entInfo = grant.entitlementId ? entInfoById.get(grant.entitlementId) : undefined
  const appId = roleInfo?.appId ?? entInfo?.appId ?? null
  return {
    ...grant,
    principalName: principalMap.get(grant.principalId) ?? grant.principalId,
    applicationId: appId,
    applicationName: appId ? (appNameById.get(appId) ?? appId) : "—",
    roleName: grant.roleId === null ? "—" : (roleInfo?.name ?? grant.roleId),
    entitlementName: grant.entitlementId === null ? null : (entInfo?.name ?? grant.entitlementId),
    grantedByName: principalMap.get(grant.grantedBy) ?? grant.grantedBy,
  }
}
