// @vitest-environment node
import { describe, expect, it, vi } from "vitest"
import { Effect, ManagedRuntime, ConfigProvider, Redacted } from "effect"
import { OidcClient, OidcClientDev, OidcClientLive, requireConfig, requireSecret } from "./OidcClient.server"

const claims = vi.fn()
vi.mock("openid-client", () => ({
  discovery: vi.fn().mockResolvedValue({}),
  randomPKCECodeVerifier: () => "verifier",
  calculatePKCECodeChallenge: async () => "challenge",
  randomState: () => "state",
  buildAuthorizationUrl: (_config: unknown, parameters: Record<string, string>) =>
    new URL(`https://idp.example/authorize?${new URLSearchParams(parameters)}`),
  authorizationCodeGrant: async () => ({ claims }),
}))

describe("OidcClient config helpers", () => {
  const withEnv = (map: Record<string, string>) => ConfigProvider.fromMap(new Map(Object.entries(map)))

  it("requireConfig reads a present value", async () => {
    const v = await Effect.runPromise(
      requireConfig("OIDC_ISSUER_URL").pipe(Effect.withConfigProvider(withEnv({ OIDC_ISSUER_URL: "https://idp" }))),
    )
    expect(v).toBe("https://idp")
  })

  it("requireConfig maps a missing value to OidcError", async () => {
    const exit = await Effect.runPromiseExit(
      requireConfig("OIDC_ISSUER_URL").pipe(Effect.withConfigProvider(withEnv({}))),
    )
    expect(exit._tag).toBe("Failure")
  })

  it("requireSecret reads a present secret (redacted)", async () => {
    const secret = await Effect.runPromise(
      requireSecret("OIDC_CLIENT_SECRET").pipe(Effect.withConfigProvider(withEnv({ OIDC_CLIENT_SECRET: "shh" }))),
    )
    expect(Redacted.value(secret)).toBe("shh")
  })

  it("requireSecret maps a missing secret to OidcError", async () => {
    const exit = await Effect.runPromiseExit(
      requireSecret("OIDC_CLIENT_SECRET").pipe(Effect.withConfigProvider(withEnv({}))),
    )
    expect(exit._tag).toBe("Failure")
  })
})

// The Live variant pulls `openid-client` + hits a real OIDC discovery URL,
// which is integration territory. The Dev variant covers the surface used
// by every test that touches /admin or /home as a logged-in user.

describe("OidcClient (Dev) — auth flow", () => {
  const rt = ManagedRuntime.make(OidcClientDev)

  it("buildAuthRequest returns a deterministic fixture", async () => {
    const result = await rt.runPromise(
      Effect.gen(function* () {
        const c = yield* OidcClient
        return yield* c.buildAuthRequest()
      }),
    )
    expect(result.authorizationUrl).toBeInstanceOf(URL)
    expect(result.codeVerifier).toBe("dev-verifier")
    expect(result.state).toBe("dev-state")
  })

  it("buildAuthRequest sends max_age and prompt when asked", async () => {
    const authRequest = await rt.runPromise(
      Effect.flatMap(OidcClient, (c) => c.buildAuthRequest({ maxAge: 0, prompt: "login" })),
    )
    expect(authRequest.authorizationUrl.searchParams.get("max_age")).toBe("0")
    expect(authRequest.authorizationUrl.searchParams.get("prompt")).toBe("login")
  })

  it("exchangeCode resolves to the dev user with admin group memberships", async () => {
    const user = await rt.runPromise(
      Effect.gen(function* () {
        const c = yield* OidcClient
        return yield* c.exchangeCode(new URL("http://localhost/cb"), "v", "s")
      }),
    )
    expect(user.sub).toBe("dev")
    expect(user.email).toBe("dev@localhost")
    expect(user.groups).toEqual(["family", "media", "lldap_admin"])
    expect(user.authTime).toEqual(expect.any(Number))
    expect(user.amr).toContain("mfa")
  })

  it("getEndSessionUrl returns '/' (no real IdP in dev)", async () => {
    const url = await rt.runPromise(
      Effect.gen(function* () {
        const c = yield* OidcClient
        return yield* c.getEndSessionUrl()
      }),
    )
    expect(url).toBe("/")
  })
})

describe("OidcClient (Live) — fresh login", () => {
  const env = ConfigProvider.fromMap(
    new Map([
      ["OIDC_ISSUER_URL", "https://idp.example"],
      ["OIDC_CLIENT_ID", "duro"],
      ["OIDC_CLIENT_SECRET", "secret"],
      ["OIDC_REDIRECT_URI", "https://home.example/auth/callback"],
    ]),
  )
  const run = <A, E>(effect: Effect.Effect<A, E, OidcClient>) =>
    Effect.runPromise(effect.pipe(Effect.provide(OidcClientLive), Effect.withConfigProvider(env)))

  it("sends max_age and prompt only when asked", async () => {
    const asked = await run(Effect.flatMap(OidcClient, (c) => c.buildAuthRequest({ maxAge: 0, prompt: "login" })))
    expect(asked.authorizationUrl.searchParams.get("max_age")).toBe("0")
    expect(asked.authorizationUrl.searchParams.get("prompt")).toBe("login")

    const plain = await run(Effect.flatMap(OidcClient, (c) => c.buildAuthRequest()))
    expect(plain.authorizationUrl.searchParams.has("max_age")).toBe(false)
    expect(plain.authorizationUrl.searchParams.has("prompt")).toBe(false)
  })

  it("returns the ID token's auth_time and amr, or their absence", async () => {
    const exchange = Effect.flatMap(OidcClient, (c) => c.exchangeCode(new URL("https://home.example/cb"), "v", "s"))
    claims.mockReturnValueOnce({ sub: "a", auth_time: 1_700_000_000, amr: ["pwd", "mfa"] })
    expect(await run(exchange)).toMatchObject({ authTime: 1_700_000_000, amr: ["pwd", "mfa"] })
    claims.mockReturnValueOnce({ sub: "a" })
    expect(await run(exchange)).toMatchObject({ authTime: null, amr: [] })
  })
})
