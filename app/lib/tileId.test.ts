import { describe, it, expect } from "vitest"
import { slugOfTileId, tilesBySlug } from "./tileId"

describe("slugOfTileId", () => {
  it("drops the namespace of a qualified id", () => expect(slugOfTileId("media/jellyfin")).toBe("jellyfin"))
  it("leaves a bare id alone", () => expect(slugOfTileId("jellyfin")).toBe("jellyfin"))
})

describe("tilesBySlug", () => {
  it("keeps the first tile by id when two share a bare name", () => {
    const m = tilesBySlug([
      { id: "media/jellyfin", n: 1 },
      { id: "kids/jellyfin", n: 2 },
    ])
    expect(m.size).toBe(1)
    expect(m.get("jellyfin")?.n).toBe(2)
  })
})

describe("appsBySlug", () => {
  it("prefers a bare id, reports the shadowed ids", async () => {
    const { appsBySlug } = await import("./governance/AppSyncService.server")
    const mk = (id: string) => ({ id, name: id, url: "u", category: "c", groups: [], priority: 1 })
    const r = appsBySlug([mk("media/jellyfin"), mk("jellyfin"), mk("kids/jellyfin")])
    expect(r.apps.map((a) => a.id)).toEqual(["jellyfin"])
    expect(r.shadowed.sort()).toEqual(["kids/jellyfin", "media/jellyfin"])
  })
})
