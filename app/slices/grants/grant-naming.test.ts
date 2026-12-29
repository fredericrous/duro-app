import { describe, it, expect } from "vitest"
import { nameGrant, type GrantNameMaps, type GrantWithNames } from "./grant-naming"
import type { Grant } from "~/shared/governance/types"

const MAPS: GrantNameMaps = {
  principalMap: new Map([
    ["p1", "Alice"],
    ["p2", "Root"],
  ]),
  appNameById: new Map([["a1", "Jellyfin"]]),
  roleInfoById: new Map([
    ["r1", { name: "Viewer", appId: "a1" }],
    ["r-orphan", { name: "Orphan", appId: "a-gone" }],
  ]),
  entInfoById: new Map([["e1", { name: "Download", appId: "a1" }]]),
}

const BASE: Grant = {
  id: "g1",
  principalId: "p1",
  roleId: "r1",
  entitlementId: null,
  resourceId: null,
  grantedBy: "p2",
  reason: null,
  expiresAt: null,
  revokedAt: null,
  revokedBy: null,
  createdAt: "2026-01-01T00:00:00.000Z",
}

const NAMED = {
  principalName: "Alice",
  applicationId: "a1",
  applicationName: "Jellyfin",
  roleName: "Viewer",
  entitlementName: null,
  grantedByName: "Root",
}

describe("nameGrant", () => {
  it.each<[string, Partial<Grant>, Partial<GrantWithNames>]>([
    ["role grant", {}, {}],
    ["entitlement grant", { roleId: null, entitlementId: "e1" }, { roleName: "—", entitlementName: "Download" }],
    ["unknown role", { roleId: "r9" }, { roleName: "r9", applicationId: null, applicationName: "—" }],
    [
      "unknown entitlement",
      { roleId: null, entitlementId: "e9" },
      { roleName: "—", entitlementName: "e9", applicationId: null, applicationName: "—" },
    ],
    [
      "unknown application",
      { roleId: "r-orphan" },
      { roleName: "Orphan", applicationId: "a-gone", applicationName: "a-gone" },
    ],
    ["unknown principal", { principalId: "p9" }, { principalName: "p9" }],
    ["unknown granter", { grantedBy: "p8" }, { grantedByName: "p8" }],
  ])("%s", (_case, patch, names) => {
    const grant = { ...BASE, ...patch }
    expect(nameGrant(grant, MAPS)).toEqual({ ...grant, ...NAMED, ...names })
  })
})
