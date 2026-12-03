import { beforeEach, describe, expect, it } from "vitest"
import { REVEAL_SESSION_TTL_MS, clearRevealSession, loadRevealSession, saveRevealSession } from "./cert-reveal-session"

beforeEach(() => sessionStorage.clear())

describe("reveal session", () => {
  it("keeps the password and step per token", () => {
    saveRevealSession("tok", "pw", 3, 1_000)
    expect(loadRevealSession("tok", 2_000)).toEqual({
      password: "pw",
      step: 3,
      expiresAt: 1_000 + REVEAL_SESSION_TTL_MS,
    })
    expect(loadRevealSession("other", 2_000)).toBeNull()
  })

  it("counts the expiry from the first save, not from each step", () => {
    saveRevealSession("tok", "pw", 1, 1_000)
    saveRevealSession("tok", "pw", 2, 1_000 + REVEAL_SESSION_TTL_MS - 1)
    expect(loadRevealSession("tok", 1_000 + REVEAL_SESSION_TTL_MS)).toBeNull()
  })

  it("drops an expired entry on read", () => {
    saveRevealSession("tok", "pw", 2, 0)
    expect(loadRevealSession("tok", REVEAL_SESSION_TTL_MS + 1)).toBeNull()
    expect(sessionStorage.getItem("cert-reveal:tok")).toBeNull()
  })

  it("ignores what it did not write", () => {
    sessionStorage.setItem("cert-reveal:tok", "{not json")
    expect(loadRevealSession("tok")).toBeNull()
    sessionStorage.setItem("cert-reveal:tok", JSON.stringify({ password: "pw", step: 9, expiresAt: Date.now() + 1000 }))
    expect(loadRevealSession("tok")).toBeNull()
  })

  it("clears on demand", () => {
    saveRevealSession("tok", "pw", 2)
    clearRevealSession("tok")
    expect(loadRevealSession("tok")).toBeNull()
  })
})
