import { describe, it, expect } from "vitest"
import { slugOfTileId } from "./tileId"

describe("slugOfTileId", () => {
  it("drops the namespace of a qualified id", () => expect(slugOfTileId("media/jellyfin")).toBe("jellyfin"))
  it("leaves a bare id alone", () => expect(slugOfTileId("jellyfin")).toBe("jellyfin"))
})
