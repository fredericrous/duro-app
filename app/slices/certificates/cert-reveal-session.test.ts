import { beforeEach, describe, expect, it } from "vitest"
import {
  REVEAL_SESSION_TTL_MS,
  clearRevealSession,
  loadRevealSession,
  revealSessionExpiry,
  saveRevealSession,
} from "./cert-reveal-session"

beforeEach(() => sessionStorage.clear())

describe("reveal session", () => {
  it("keeps the password and step per token", () => {
    saveRevealSession("tok", { password: "pw", step: 3, expiresAt: revealSessionExpiry(1_000) }, 1_000)
    expect(loadRevealSession("tok", 2_000)).toEqual({
      password: "pw",
      step: 3,
      expiresAt: 1_000 + REVEAL_SESSION_TTL_MS,
    })
    expect(loadRevealSession("other", 2_000)).toBeNull()
  })

  it("never pushes the expiry back: a step change past it writes nothing", () => {
    const expiresAt = revealSessionExpiry(1_000)
    saveRevealSession("tok", { password: "pw", step: 1, expiresAt }, 1_000)
    saveRevealSession("tok", { password: "pw", step: 2, expiresAt }, expiresAt - 1)
    expect(loadRevealSession("tok", expiresAt - 1)?.step).toBe(2)
    saveRevealSession("tok", { password: "pw", step: 3, expiresAt }, expiresAt)
    expect(sessionStorage.getItem("cert-reveal:tok")).toBeNull()
  })

  it("drops an expired entry on read", () => {
    saveRevealSession("tok", { password: "pw", step: 2, expiresAt: revealSessionExpiry(0) }, 0)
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
    saveRevealSession("tok", { password: "pw", step: 2, expiresAt: revealSessionExpiry() })
    clearRevealSession("tok")
    expect(loadRevealSession("tok")).toBeNull()
  })
})
