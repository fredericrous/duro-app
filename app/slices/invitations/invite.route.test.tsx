import { describe, expect, it, vi, beforeEach } from "vitest"

vi.mock("~/runtime.server", () => ({
  runEffect: vi.fn(),
}))
vi.mock("~/shared/config.server", () => ({
  config: { appName: "Duro", homeUrl: "https://duro.example.com", inviteBaseUrl: "https://join.example.com" },
  isOriginAllowed: vi.fn().mockReturnValue(true),
}))
vi.mock("~/shared/crypto.server", () => ({
  hashToken: vi.fn().mockReturnValue("hashed-token"),
}))
vi.mock("~/shared/i18n.server", () => ({
  resolveLocale: vi.fn().mockReturnValue("en"),
  localeCookieHeader: vi.fn(),
}))

import { runEffect } from "~/runtime.server"
import { action, loader } from "./invite.route"
import { callAction, callLoader, expectData } from "~/test/route-utils"

const mockRunEffect = vi.mocked(runEffect)

beforeEach(() => {
  vi.clearAllMocks()
})

describe("/invite/:token loader", () => {
  const freshInvite = () =>
    ({
      invite: {
        id: "i-fresh",
        email: "alice@example.com",
        usedAt: null,
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        locale: null,
        status: { _tag: "Pending", certIssued: true, emailSent: true, certVerified: false },
        groups: "[1, 2]",
        groupNames: '["family", "media"]',
      },
      p12Password: "ThisIsTheP12Password!",
    }) as never

  it("returns missing_token error when params.token is absent", async () => {
    const result = await callLoader(loader, { params: {} })
    const data = expectData<{ valid: boolean; error: string }>(result)
    expect(data.valid).toBe(false)
    expect(data.error).toBe("missing_token")
  })

  it("returns invalid error when no invite matches the token hash", async () => {
    mockRunEffect.mockResolvedValue({ invite: null, p12Password: null } as never)

    const result = await callLoader(loader, { params: { token: "abc" } })
    const data = expectData<{ valid: boolean; error: string }>(result)
    expect(data.valid).toBe(false)
    expect(data.error).toBe("invalid")
  })

  it("redirects an accepted invite to the app instead of a dead-end card", async () => {
    // The account exists — whoever opened this link wants in, not an
    // explanation that they already joined.
    mockRunEffect.mockResolvedValue({
      invite: {
        id: "i1",
        usedAt: "2026-01-01T00:00:00Z",
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        locale: null,
        status: { _tag: "Accepted", usedAt: "2026-01-01T00:00:00Z", usedBy: "alice" },
      },
      p12Password: "pw",
    } as never)

    const result = await callLoader(loader, { params: { token: "abc" } })
    expect(result.kind).toBe("response")
    if (result.kind === "response") {
      expect(result.response.status).toBe(302)
      expect(result.response.headers.get("location")).toBe("https://duro.example.com")
    }
  })

  it("explains a revoked invite rather than sending it to the app", async () => {
    // Revoked means there is no account to reach, so redirecting would dump
    // the visitor on a login screen they can never pass.
    mockRunEffect.mockResolvedValue({
      invite: {
        id: "i1",
        usedAt: "2026-01-01T00:00:00Z",
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        locale: null,
        status: { _tag: "Revoked" },
      },
      p12Password: null,
    } as never)

    const result = await callLoader(loader, { params: { token: "abc" } })
    const data = expectData<{ valid: boolean; error: string }>(result)
    expect(data.valid).toBe(false)
    expect(data.error).toBe("revoked")
  })

  it("returns expired when invite has passed expiresAt", async () => {
    mockRunEffect.mockResolvedValue({
      invite: {
        id: "i1",
        usedAt: null,
        expiresAt: new Date(Date.now() - 86400000).toISOString(),
        locale: null,
        status: { _tag: "Pending", certIssued: true, emailSent: true, certVerified: false },
      },
      p12Password: "pw",
    } as never)

    const result = await callLoader(loader, { params: { token: "abc" } })
    const data = expectData<{ valid: boolean; error: string }>(result)
    expect(data.valid).toBe(false)
    expect(data.error).toBe("expired")
  })

  it("returns the welcome data when the invite is fresh + unused", async () => {
    mockRunEffect.mockResolvedValue(freshInvite())
    const result = await callLoader(loader, { params: { token: "abc" } })
    const data = expectData<{
      valid: boolean
      email?: string
      hasPassword?: boolean
      groupNames?: string[]
    }>(result)
    expect(data.valid).toBe(true)
    expect(data.email).toBe("alice@example.com")
    // Existence only — the password itself never rides the loader (GET data
    // is SSR-serialized and prefetchable); disclosure is the reveal POST's.
    expect(data.hasPassword).toBe(true)
    expect(JSON.stringify(data)).not.toContain("ThisIsTheP12Password!")
    expect(data.groupNames).toEqual(["family", "media"])
  })

  describe("what the visitor's browser can do with a certificate", () => {
    // The cert probe cannot tell "not installed yet" from "this browser has no
    // certificate store at all" — both just fail. Only the User-Agent can, and
    // the loader is where the page gets told.
    const FIREFOX_ANDROID = "Mozilla/5.0 (Android 14; Mobile; rv:126.0) Gecko/126.0 Firefox/126.0"
    const FIREFOX_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:126.0) Gecko/126.0 Firefox/126.0"
    const CHROME_ANDROID =
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"

    type Browser = {
      store: string
      onIos: boolean
      installKey: string | null
      inviteUrl: string | null
      chromeUrl: string | null
    }

    const loadWithUA = async (userAgent?: string) => {
      mockRunEffect.mockResolvedValue(freshInvite())
      const result = await callLoader(loader, {
        params: { token: "abc" },
        headers: userAgent ? { "user-agent": userAgent } : undefined,
      })
      return expectData<{ browser: Browser }>(result).browser
    }

    it("flags Firefox for Android and hands it a way into Chrome", async () => {
      const browser = await loadWithUA(FIREFOX_ANDROID)
      expect(browser.store).toBe("none")
      expect(browser.installKey).toBe("certInstall.android")
      expect(browser.inviteUrl).toBe("https://join.example.com/invite/abc")
      expect(browser.chromeUrl).toBe(
        "intent://join.example.com/invite/abc#Intent;scheme=https;package=com.android.chrome;end",
      )
    })

    it("marks desktop Firefox as needing its own import, not a different browser", async () => {
      const browser = await loadWithUA(FIREFOX_MAC)
      expect(browser.store).toBe("own")
      expect(browser.installKey).toBe("certInstall.macos")
      // Firefox on a desktop can finish here, so it gets no escape hatch.
      expect(browser.chromeUrl).toBeNull()
    })

    it("leaves a browser that reads the system store alone", async () => {
      const browser = await loadWithUA(CHROME_ANDROID)
      expect(browser.store).toBe("system")
      expect(browser.installKey).toBe("certInstall.android")
      // Chrome on Android is already the browser the escape hatch points at.
      expect(browser.chromeUrl).toBeNull()
    })

    it("assumes the system store when there is no User-Agent to read", async () => {
      const browser = await loadWithUA()
      expect(browser.store).toBe("system")
      expect(browser.installKey).toBeNull()
    })
  })

  it("returns the 'unknown' error fallback when runEffect throws", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    mockRunEffect.mockRejectedValueOnce(new Error("DB down") as never)
    const result = await callLoader(loader, { params: { token: "abc" } })
    const data = expectData<{ valid: boolean; error: string }>(result)
    expect(data.valid).toBe(false)
    expect(data.error).toBe("unknown")
    err.mockRestore()
  })
})

describe("/invite/:token action", () => {
  beforeEach(async () => {
    // isOriginAllowed leaks between tests — restore the default before each.
    const { isOriginAllowed } = await import("~/shared/config.server")
    vi.mocked(isOriginAllowed).mockReturnValue(true)
  })

  it("returns the 'Missing invite token' error shape when params.token is absent", async () => {
    const result = await callAction(action, { params: {} })
    const data = expectData<{ error?: string }>(result)
    expect(data.error).toBe("Missing invite token")
  })

  it("returns the origin-blocked error when isOriginAllowed=false", async () => {
    const { isOriginAllowed } = await import("~/shared/config.server")
    vi.mocked(isOriginAllowed).mockReturnValue(false)

    const result = await callAction(action, {
      params: { token: "t1" },
      formData: { intent: "reveal" },
      headers: { Origin: "http://evil" },
    })
    const data = expectData<{ error?: string }>(result)
    expect(data.error).toBe("Invalid request origin")
  })

  it("hands out the password for intent=reveal against a still-valid invite", async () => {
    mockRunEffect.mockResolvedValue("ThisIsTheP12Password!" as never)
    const result = await callAction(action, {
      params: { token: "t1" },
      formData: { intent: "reveal" },
    })
    const data = expectData<{ revealed?: boolean; p12Password?: string | null }>(result)
    expect(data.revealed).toBe(true)
    expect(data.p12Password).toBe("ThisIsTheP12Password!")
  })

  it("hands out nothing when the invite is no longer valid (consumed/expired/attempts)", async () => {
    mockRunEffect.mockResolvedValue(null as never)
    const result = await callAction(action, {
      params: { token: "t1" },
      formData: { intent: "reveal" },
    })
    const data = expectData<{ revealed?: boolean; p12Password?: string | null }>(result)
    expect(data.revealed).toBe(false)
    expect(data.p12Password).toBeNull()
  })

  it("returns the unknown-action error shape for any other intent", async () => {
    const result = await callAction(action, {
      params: { token: "t1" },
      formData: { intent: "unrecognized" },
    })
    const data = expectData<{ error?: string }>(result)
    expect(data.error).toBe("Unknown action")
  })
})

// =============================================================================
// Component-render tests
// =============================================================================

import { screen, waitFor } from "@testing-library/react"
import InvitePage from "./invite.route"
import { renderRoute } from "~/test/render-route"
import { server, http, HttpResponse } from "~/test/msw-server"
import { t } from "~/test/test-utils"

// InvitePage mounts a CertCheck that probes /health to detect whether the
// browser already has the user's client cert installed. Without a handler
// MSW errors on the unmatched GET — register a passthrough 200 so the
// useEffect doesn't blow up the test.
beforeEach(() => {
  server.use(http.get("/health", () => HttpResponse.json({ ok: true })))
})

const renderInvite = (loaderData: unknown, url = "/invite/abc") =>
  renderRoute({
    route: {
      path: "/invite/:token",
      Component: InvitePage as never,
      loader: () => loaderData,
    },
    url,
  })

describe("InvitePage component", () => {
  it("renders the missing-token error card when the loader returned missing_token", async () => {
    renderInvite({ valid: false, error: "missing_token", appName: "Duro", healthUrl: "/health" })
    // The ErrorCard for missing_token uses t("invite.error.title") as the
    // heading. Assert the exact translated text — same i18n key the source
    // resolves on render.
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: t("invite.error.title") })).toBeInTheDocument()
    })
  })

  it("renders the expired-card with reinvite link when error is `expired`", async () => {
    renderInvite({ valid: false, error: "expired", appName: "Duro", healthUrl: "/health" }, "/invite/tok-1")
    // Expired branch uses t("invite.expired.title") for the heading + a
    // "request a new invite" link pointing at /reinvite/<token>.
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: t("invite.expired.title") })).toBeInTheDocument()
    })
    expect(screen.getByRole("link")).toHaveAttribute("href", "/reinvite/tok-1")
  })

  it("renders the no-longer-valid card for a spent or revoked invite", async () => {
    renderInvite({ valid: false, error: "revoked", appName: "Duro", healthUrl: "/health" })
    // An accepted invite redirects in the loader, so anything reaching this
    // branch has no account behind it — info tone, no CTA to offer.
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: t("invite.revoked.title") })).toBeInTheDocument()
    })
    expect(screen.queryByRole("link")).not.toBeInTheDocument()
  })

  const SYSTEM_BROWSER = {
    store: "system",
    onIos: false,
    installKey: "certInstall.macos",
    inviteUrl: "https://join.example.com/invite/abc",
    chromeUrl: null,
  }

  it("renders the welcome view when the invite is valid", async () => {
    renderInvite({
      valid: true,
      appName: "Duro",
      email: "alice@example.com",
      groupNames: ["Media Team"],
      hasPassword: true,
      healthUrl: "/health",
      browser: SYSTEM_BROWSER,
    })
    // The valid branch uses t("invite.title", { appName }) for the page
    // heading — assert the exact rendered string.
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: t("invite.title", undefined, { appName: "Duro" }) }),
      ).toBeInTheDocument()
    })
    // Email is interpolated into the subtitle <Trans>; node tree may wrap it
    // in <strong> + ancestors, so a function matcher is the right tool.
    expect(
      screen.getByText((_, node) => node?.tagName === "P" && Boolean(node.textContent?.includes("alice@example.com"))),
    ).toBeInTheDocument()
  })

  it("stops offering a download to a browser that could never use it", async () => {
    // Firefox for Android: downloading the .p12 again and re-revealing the
    // password is exactly the loop this state exists to break, so the whole
    // install column goes away and only the way out is left.
    renderInvite({
      valid: true,
      appName: "Duro",
      email: "alice@example.com",
      groupNames: [],
      hasPassword: true,
      healthUrl: "/health",
      browser: {
        store: "none",
        onIos: false,
        installKey: "certInstall.android",
        inviteUrl: "https://join.example.com/invite/abc",
        chromeUrl: "intent://join.example.com/invite/abc#Intent;scheme=https;package=com.android.chrome;end",
      },
    })
    await waitFor(() => {
      expect(screen.getByText(t("invite.cert.unsupported.title"))).toBeInTheDocument()
    })
    expect(screen.queryByRole("link", { name: t("invite.download.button") })).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: t("invite.cert.unsupported.openChrome") })).toBeInTheDocument()
  })
})
