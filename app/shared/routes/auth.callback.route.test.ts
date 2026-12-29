// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("~/runtime.server", () => ({ runEffect: vi.fn() }))

import { runEffect } from "~/runtime.server"
import { createPkceCookie, getSession } from "~/shared/session.server"
import { callLoader, expectResponse } from "~/test/route-utils"
import { loader } from "./auth.callback.route"

beforeAll(() => {
  process.env.SESSION_SECRET = "test-session-secret-must-be-32ch"
  process.env.OIDC_REDIRECT_URI = "https://home.example/auth/callback"
})

describe("auth.callback loader", () => {
  it("stores the ID token's auth_time and amr in the session and returns to the page", async () => {
    vi.mocked(runEffect)
      .mockResolvedValueOnce({
        sub: "sub-alice",
        name: "alice",
        email: "alice@example.com",
        groups: [],
        authTime: 1_700_000_000,
        amr: ["pwd", "mfa"],
      })
      .mockResolvedValueOnce(undefined)
    const pkce = await createPkceCookie({ codeVerifier: "v", state: "s", returnUrl: "/cert/approve/abc?signin=view" })

    const response = expectResponse(
      await callLoader(loader, {
        url: "http://internal/auth/callback?code=c&state=s",
        headers: { cookie: pkce.split(";")[0] },
      }),
    )

    expect(response.headers.get("Location")).toBe("/cert/approve/abc?signin=view")
    const cookie = response.headers.getSetCookie()[0].split(";")[0]
    const session = await getSession(new Request("http://internal/", { headers: { cookie } }))
    expect(session).toMatchObject({ authTime: 1_700_000_000, amr: ["pwd", "mfa"] })
  })
})
