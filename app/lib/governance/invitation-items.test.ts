import { describe, expect, it } from "vitest"
import {
  buildItemLabels,
  countByApp,
  encodeItem,
  MAX_ITEMS,
  parseInvitationItems,
  parseItem,
  replaceGroup,
  toItemInput,
  withoutItem,
  type ItemCatalog,
} from "./invitation-items"

const catalog: ItemCatalog = {
  rolesByApp: { a1: [{ id: "r1" }, { id: "r2" }], a2: [{ id: "r3" }] },
  entitlementsByApp: { a1: [{ id: "e1" }], a2: [] },
}

describe("parseItem", () => {
  it("decodes a role and an entitlement item", () => {
    expect(parseItem("a1|role|r1")).toEqual({ applicationId: "a1", kind: "role", targetId: "r1" })
    expect(parseItem("a1|ent|e1")).toEqual({ applicationId: "a1", kind: "ent", targetId: "e1" })
  })

  it.each(["", "a1", "a1|role", "a1|role|r1|x", "a1|group|r1", "|role|r1", "a1|role|", " | role | "])(
    "rejects the malformed value %j",
    (raw) => {
      expect(parseItem(raw)).toBeNull()
    },
  )

  it("round-trips through encodeItem", () => {
    const item = { applicationId: "a1", kind: "ent" as const, targetId: "e1" }
    expect(parseItem(encodeItem(item))).toEqual(item)
  })
})

describe("parseInvitationItems", () => {
  it("accepts valid role and entitlement items from several apps", () => {
    const result = parseInvitationItems(["a1|role|r1", "a1|ent|e1", "a2|role|r3"], catalog)
    expect(result).toEqual({
      ok: true,
      items: [
        { applicationId: "a1", kind: "role", targetId: "r1" },
        { applicationId: "a1", kind: "ent", targetId: "e1" },
        { applicationId: "a2", kind: "role", targetId: "r3" },
      ],
    })
  })

  it("reports items_required for no items", () => {
    expect(parseInvitationItems([], catalog)).toEqual({ ok: false, error: "items_required" })
  })

  it("reports items_invalid for malformed input", () => {
    expect(parseInvitationItems(["a1|role|r1", "nonsense"], catalog)).toEqual({ ok: false, error: "items_invalid" })
  })

  it("collapses duplicates", () => {
    const result = parseInvitationItems(["a1|role|r1", "a1|role|r1"], catalog)
    expect(result).toEqual({ ok: true, items: [{ applicationId: "a1", kind: "role", targetId: "r1" }] })
  })

  it("rejects more than the maximum number of distinct items", () => {
    const big: ItemCatalog = {
      rolesByApp: { a1: Array.from({ length: MAX_ITEMS + 1 }, (_, i) => ({ id: `r${i}` })) },
      entitlementsByApp: {},
    }
    const raw = (n: number) => Array.from({ length: n }, (_, i) => `a1|role|r${i}`)
    expect(parseInvitationItems(raw(MAX_ITEMS), big).ok).toBe(true)
    expect(parseInvitationItems(raw(MAX_ITEMS + 1), big)).toEqual({ ok: false, error: "items_too_many" })
  })

  it("rejects a role that belongs to another application", () => {
    expect(parseInvitationItems(["a1|role|r3"], catalog)).toEqual({ ok: false, error: "items_invalid" })
  })

  it("rejects an entitlement id given as a role, and an unknown application", () => {
    expect(parseInvitationItems(["a1|role|e1"], catalog)).toEqual({ ok: false, error: "items_invalid" })
    expect(parseInvitationItems(["zz|role|r1"], catalog)).toEqual({ ok: false, error: "items_invalid" })
  })
})

describe("selection helpers", () => {
  it("replaces only one group, keeping every other pick", () => {
    expect(replaceGroup(["a1|role|r1", "a2|role|r3", "a1|ent|e1"], "a1|role|", ["a1|role|r2"])).toEqual([
      "a2|role|r3",
      "a1|ent|e1",
      "a1|role|r2",
    ])
  })

  it("removes one item", () => {
    expect(withoutItem(["a1|role|r1", "a2|role|r3"], "a1|role|r1")).toEqual(["a2|role|r3"])
  })

  it("counts picks per application", () => {
    expect(countByApp(["a1|role|r1", "a1|ent|e1", "a2|role|r3"])).toEqual({ a1: 2, a2: 1 })
  })

  it("labels offered items with application and target", () => {
    const labels = buildItemLabels([{ id: "a1", displayName: "Immich" }], {
      rolesByApp: { a1: [{ id: "r1", displayName: "Viewer" }] },
      entitlementsByApp: { a1: [{ id: "e1", displayName: "Share" }] },
    })
    expect(labels.get("a1|role|r1")).toBe("Immich · Viewer")
    expect(labels.get("a1|ent|e1")).toBe("Immich · Share")
  })

  it("maps a parsed item to the repository input", () => {
    expect(toItemInput({ applicationId: "a1", kind: "role", targetId: "r1" })).toEqual({
      applicationId: "a1",
      roleId: "r1",
    })
    expect(toItemInput({ applicationId: "a1", kind: "ent", targetId: "e1" })).toEqual({
      applicationId: "a1",
      entitlementId: "e1",
    })
  })
})
