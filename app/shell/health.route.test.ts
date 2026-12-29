import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("~/runtime.server", () => ({ runEffect: vi.fn() }))
vi.mock("~/shared/config.server", () => ({ config: { inviteBaseUrl: "https://join.example" } }))
vi.mock("~/slices/certificates/cert-reveal.server", () => ({ presentedMatchesCert: vi.fn(() => "effect") }))

import { runEffect } from "~/runtime.server"
import { presentedMatchesCert } from "~/slices/certificates/cert-reveal.server"
import { loader } from "./health.route"

const call = (query: string, headers: Record<string, string> = {}) =>
  loader({ request: new Request(`https://home.example/health${query}`, { headers }) } as never) as Promise<Response>

beforeEach(() => {
  vi.clearAllMocks()
})

describe("GET /health", () => {
  it("stays the liveness answer, with no identity work, when `expect` is absent", async () => {
    const res = await call("")
    expect(await res.json()).toEqual({ status: "ok" })
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://join.example")
    expect(runEffect).not.toHaveBeenCalled()
  })

  it("redirects `return` to the invite origin as before", async () => {
    await expect(call("?return=https://join.example/x")).rejects.toMatchObject({ status: 302 })
  })

  it.each([true, false, null])("answers match=%s from the identity check, uncached", async (match) => {
    vi.mocked(runEffect).mockResolvedValue(match as never)
    const res = await call("?expect=a1b2c3", { "x-forwarded-client-cert": "Cert=xyz" })
    expect(await res.json()).toEqual({ status: "ok", match })
    expect(res.headers.get("Cache-Control")).toBe("no-store")
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://join.example")
    expect(presentedMatchesCert).toHaveBeenCalledWith("Cert=xyz", "a1b2c3")
  })

  it("answers match=null, never a 500, when the identity check blows up", async () => {
    vi.mocked(runEffect).mockRejectedValue(new Error("pool closed"))
    const res = await call("?expect=a1b2c3")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: "ok", match: null })
  })

  it("answers match=null without any identity work for an expectation too long to be a serial", async () => {
    const res = await call(`?expect=${"a".repeat(129)}`)
    expect(await res.json()).toEqual({ status: "ok", match: null })
    expect(runEffect).not.toHaveBeenCalled()
  })

  it("the body carries only status and match", async () => {
    vi.mocked(runEffect).mockResolvedValue(false as never)
    const body = JSON.stringify(await (await call("?expect=SECRET", { "x-forwarded-client-cert": "Cert=PEM" })).json())
    expect(body).not.toContain("SECRET")
    expect(body).not.toContain("PEM")
  })
})
