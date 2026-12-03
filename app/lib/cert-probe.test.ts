import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { checkCert, checkCertMatch } from "./cert-probe"

const fetchMock = vi.fn()

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  fetchMock.mockReset()
})

const answer = (body: unknown, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) } as Response)

describe("checkCertMatch", () => {
  it("asks for the expected serial, cross-origin and past the cache", async () => {
    vi.stubGlobal("fetch", fetchMock.mockReturnValue(answer({ status: "ok", match: true })))
    await expect(checkCertMatch("https://home.example", "1a2b")).resolves.toBe("match")
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("https://home.example/health?expect=1a2b")
    expect(init).toMatchObject({ mode: "cors", cache: "no-store" })
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it.each([
    [false, "other"],
    [null, "unverified"],
    [undefined, "unverified"],
  ] as const)("reads match=%s as %s", async (match, expected) => {
    vi.stubGlobal("fetch", fetchMock.mockReturnValue(answer({ status: "ok", match })))
    await expect(checkCertMatch("https://home.example", "1a2b")).resolves.toBe(expected)
  })

  it("reads a non-ok answer and a body of the wrong shape as unverified: the handshake passed", async () => {
    vi.stubGlobal(
      "fetch",
      fetchMock
        .mockReturnValueOnce(answer({}, false))
        .mockReturnValueOnce(answer(null))
        .mockReturnValueOnce(
          Promise.resolve({ ok: true, json: () => Promise.reject(new SyntaxError("x")) } as Response),
        ),
    )
    await expect(checkCertMatch("https://home.example", "1a2b")).resolves.toBe("unverified")
    await expect(checkCertMatch("https://home.example", "1a2b")).resolves.toBe("unverified")
    await expect(checkCertMatch("https://home.example", "1a2b")).resolves.toBe("unverified")
  })

  it("reads a rejection (no certificate, CORS) as unreachable", async () => {
    vi.stubGlobal("fetch", fetchMock.mockRejectedValueOnce(new TypeError("x")))
    await expect(checkCertMatch("https://home.example", "1a2b")).resolves.toBe("unreachable")
  })

  it("aborts the request when the caller's signal fires", async () => {
    vi.stubGlobal(
      "fetch",
      fetchMock.mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
      ),
    )
    const caller = new AbortController()
    const pending = checkCertMatch("https://home.example", "1a2b", { signal: caller.signal })
    caller.abort()
    await expect(pending).resolves.toBe("unreachable")
    expect((fetchMock.mock.calls[0] as [string, RequestInit])[1].signal?.aborted).toBe(true)
  })

  it("keeps the timeout running while the body is read", async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      "fetch",
      fetchMock.mockImplementation((_url: string, init: RequestInit) =>
        Promise.resolve({
          ok: true,
          json: () =>
            new Promise((_resolve, reject) =>
              init.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
            ),
        } as Response),
      ),
    )
    const stalled = checkCertMatch("https://home.example", "1a2b", { timeoutMs: 8_000 })
    await vi.advanceTimersByTimeAsync(8_000)
    await expect(stalled).resolves.toBe("unverified")
  })

  it("gives up after the timeout, with no AbortSignal.timeout (Safari before 16)", async () => {
    vi.useFakeTimers()
    const timeout = AbortSignal.timeout
    Reflect.deleteProperty(AbortSignal, "timeout")
    onTestFinished(() => {
      AbortSignal.timeout = timeout
    })
    vi.stubGlobal(
      "fetch",
      fetchMock.mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
      ),
    )
    const pending = checkCertMatch("https://home.example", "1a2b", { timeoutMs: 8_000 })
    await vi.advanceTimersByTimeAsync(8_000)
    await expect(pending).resolves.toBe("unreachable")
  })
})

describe("checkCert", () => {
  it("is the liveness answer: ok or not", async () => {
    vi.stubGlobal("fetch", fetchMock.mockReturnValueOnce(answer({}, true)).mockRejectedValueOnce(new TypeError("x")))
    await expect(checkCert("/health")).resolves.toBe(true)
    await expect(checkCert("/health")).resolves.toBe(false)
  })
})
