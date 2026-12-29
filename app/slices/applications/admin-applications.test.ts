// @vitest-environment node
import { describe, expect, it } from "vitest"
import { parseAdminApplicationsMutation } from "./admin-applications"

function fd(entries: Record<string, string>): FormData {
  const f = new FormData()
  for (const [k, v] of Object.entries(entries)) f.append(k, v)
  return f
}

describe("parseAdminApplicationsMutation", () => {
  it("parses syncFromCluster (no extra fields required)", () => {
    expect(parseAdminApplicationsMutation(fd({ intent: "syncFromCluster" }))).toEqual({
      intent: "syncFromCluster",
    })
  })

  it.each(["update", "delete", "createRole", "createEntitlement", "explode"])("refuses the %s intent", (intent) => {
    expect(parseAdminApplicationsMutation(fd({ intent, id: "app-1" }))).toEqual({ error: "Unknown action" })
  })

  it("refuses a missing intent", () => {
    expect(parseAdminApplicationsMutation(fd({}))).toEqual({ error: "Unknown action" })
  })
})
