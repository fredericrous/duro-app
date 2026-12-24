import { Clock, Context, Effect, Data, Layer, Config, Redacted } from "effect"
import * as client from "openid-client"

export interface OidcUser {
  sub: string
  name: string
  email: string
  groups: string[]
  /** ID token `auth_time` (seconds since the epoch): when the person last authenticated. Null when the token has none. */
  authTime: number | null
  /** ID token `amr`: how they authenticated. Empty when the token has none. */
  amr: string[]
}

/** Asks the identity provider to authenticate the person again instead of reusing its session. */
export interface AuthRequestOptions {
  readonly maxAge?: number
  readonly prompt?: "login"
}

export class OidcError extends Data.TaggedError("OidcError")<{
  readonly message: string
  readonly cause?: unknown
}> {}

export class OidcClient extends Context.Tag("OidcClient")<
  OidcClient,
  {
    readonly buildAuthRequest: (
      options?: AuthRequestOptions,
    ) => Effect.Effect<{ authorizationUrl: URL; codeVerifier: string; state: string }, OidcError>
    readonly exchangeCode: (
      callbackUrl: URL,
      codeVerifier: string,
      expectedState: string,
    ) => Effect.Effect<OidcUser, OidcError>
    readonly getEndSessionUrl: () => Effect.Effect<string, OidcError>
  }
>() {}

const authParameters = (options: AuthRequestOptions = {}): Record<string, string> => ({
  ...(options.maxAge === undefined ? {} : { max_age: String(options.maxAge) }),
  ...(options.prompt === undefined ? {} : { prompt: options.prompt }),
})

export const OidcClientDev = Layer.succeed(OidcClient, {
  buildAuthRequest: (options) =>
    Effect.sync(() => {
      const authorizationUrl = new URL("http://localhost/auth/dev")
      for (const [name, value] of Object.entries(authParameters(options))) {
        authorizationUrl.searchParams.set(name, value)
      }
      return { authorizationUrl, codeVerifier: "dev-verifier", state: "dev-state" }
    }),
  exchangeCode: () =>
    Effect.map(Clock.currentTimeMillis, (now) => ({
      sub: "dev",
      name: "dev",
      email: "dev@localhost",
      groups: ["family", "media", "lldap_admin"],
      authTime: Math.floor(now / 1000),
      amr: ["pwd", "mfa"],
    })),
  getEndSessionUrl: () => Effect.succeed("/"),
})

/**
 * Read a required OIDC config value via the ambient ConfigProvider (env),
 * mapping a missing value to OidcError. Read lazily at first use — same timing
 * as the old process.env reads — so the layer still builds without OIDC env
 * (the failure surfaces at login, where these are always set in production),
 * and the client secret goes through Config.redacted so it never lands in logs.
 */
export const requireConfig = (name: string) =>
  Config.string(name).pipe(Effect.mapError((e) => new OidcError({ message: `Missing OIDC config ${name}`, cause: e })))

export const requireSecret = (name: string) =>
  Config.redacted(name).pipe(
    Effect.mapError((e) => new OidcError({ message: `Missing OIDC config ${name}`, cause: e })),
  )

export const OidcClientLive = Layer.effect(
  OidcClient,
  Effect.sync(() => {
    let oidcConfig: client.Configuration | null = null

    const getConfig = (): Effect.Effect<client.Configuration, OidcError> =>
      oidcConfig
        ? Effect.succeed(oidcConfig)
        : Effect.gen(function* () {
            const issuerUrl = yield* requireConfig("OIDC_ISSUER_URL")
            const clientId = yield* requireConfig("OIDC_CLIENT_ID")
            const clientSecret = yield* requireSecret("OIDC_CLIENT_SECRET")
            const discovered = yield* Effect.tryPromise({
              try: () => client.discovery(new URL(issuerUrl), clientId, Redacted.value(clientSecret)),
              catch: (e) => new OidcError({ message: "OIDC discovery failed", cause: e }),
            })
            oidcConfig = discovered
            return discovered
          })

    return {
      buildAuthRequest: (options?: AuthRequestOptions) =>
        Effect.gen(function* () {
          const config = yield* getConfig()
          const redirectUri = yield* requireConfig("OIDC_REDIRECT_URI")
          const codeVerifier = client.randomPKCECodeVerifier()
          const codeChallenge = yield* Effect.tryPromise({
            try: () => client.calculatePKCECodeChallenge(codeVerifier),
            catch: (e) => new OidcError({ message: "PKCE challenge calculation failed", cause: e }),
          })
          const state = client.randomState()

          const authorizationUrl = client.buildAuthorizationUrl(config, {
            redirect_uri: redirectUri,
            scope: "openid profile email groups",
            code_challenge: codeChallenge,
            code_challenge_method: "S256",
            state,
            ...authParameters(options),
          })

          return { authorizationUrl, codeVerifier, state }
        }),

      exchangeCode: (callbackUrl: URL, codeVerifier: string, expectedState: string) =>
        Effect.gen(function* () {
          const config = yield* getConfig()

          const tokens = yield* Effect.tryPromise({
            try: () =>
              client.authorizationCodeGrant(config, callbackUrl, {
                pkceCodeVerifier: codeVerifier,
                expectedState,
                idTokenExpected: true,
              }),
            catch: (e) => new OidcError({ message: "Authorization code exchange failed", cause: e }),
          })

          const claims = tokens.claims()!

          return {
            sub: claims.sub,
            name: (claims.preferred_username ?? claims.name ?? claims.sub) as string,
            email: (claims.email ?? "") as string,
            groups: (claims.groups ?? []) as string[],
            authTime: typeof claims.auth_time === "number" ? claims.auth_time : null,
            amr: Array.isArray(claims.amr) ? claims.amr.filter((m): m is string => typeof m === "string") : [],
          }
        }),

      getEndSessionUrl: () =>
        Effect.gen(function* () {
          const config = yield* getConfig()
          const metadata = config.serverMetadata()
          if (metadata.end_session_endpoint) return metadata.end_session_endpoint
          return yield* requireConfig("OIDC_ISSUER_URL")
        }),
    }
  }),
)
