import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("~/runtime.server", () => ({ runEffect: vi.fn() }))
vi.mock("~/shared/config.server", () => ({
  config: { appName: "Duro", inviteBaseUrl: "https://join.example", homeUrl: "https://home.example" },
  isOriginAllowed: vi.fn().mockReturnValue(true),
}))
// ScratchCard wraps a <canvas> (no jsdom 2D context); swap it for a clickable
// shim that fires onReveal — same pattern as InvitePasswordReveal.test.tsx.
vi.mock("~/shared/components/ScratchCard/ScratchCard", () => ({
  // Two phases, because they are the whole point: `onScratchStart` fires on
  // the first contact (when the password must be fetched) and `onReveal` only
  // once the foil is gone. A mock that fired them together would hide the
  // regression where nothing sits under the foil while you scratch.
  ScratchCard: ({
    children,
    onReveal,
    onScratchStart,
  }: {
    children: React.ReactNode
    onReveal: () => void
    onScratchStart?: () => void
  }) => (
    <div>
      {children}
      <button aria-label="start scratching" onClick={() => onScratchStart?.()} />
      <button
        aria-label="scratch to reveal"
        onClick={() => {
          onScratchStart?.()
          onReveal()
        }}
      />
    </div>
  ),
}))

vi.mock("./cert-probe", () => ({ checkCertMatch: vi.fn(), checkCert: vi.fn() }))

import { runEffect } from "~/runtime.server"
import { checkCertMatch } from "./cert-probe"
import { loader as revealLoader, action as revealAction, headers as revealHeaders } from "./cert.$revealToken.route"
import { loader as downloadLoader } from "./cert.$revealToken.download.route"
import { callLoader, callAction, expectData, expectResponse } from "~/test/route-utils"

const mockRunEffect = vi.mocked(runEffect)
const mockCheckCertMatch = vi.mocked(checkCertMatch)
const now = Date.now()
const UA_CHROME_IOS =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1"
const future = new Date(now + 3600_000).toISOString()

beforeEach(() => {
  vi.clearAllMocks()
  // useScratchReveal persists "scratch:/cert/tok" — without this, a card
  // revealed in one test mounts already-open in the next.
  localStorage.clear()
  sessionStorage.clear()
})

describe("/cert/:revealToken loader", () => {
  it("state=ok → returns email/state but NEVER the password (GETs are secret-free)", async () => {
    mockRunEffect.mockResolvedValue({
      state: "ok",
      row: { email: "daddy@example.com", expiresAt: future },
      password: "s3cret-pw",
    } as never)

    const loaded = await callLoader(revealLoader, { params: { revealToken: "tok" } })
    const loaderData = expectData<{ valid: boolean; revealed: boolean; email: string }>(loaded)
    expect(loaderData.valid).toBe(true)
    expect(loaderData.revealed).toBe(false)
    expect(loaderData.email).toBe("daddy@example.com")
    // The enforceable rule: loader data is SSR-serialized and prefetchable, so
    // the one-time password must never appear in it — only the reveal POST
    // (which burns it) may carry it.
    expect(JSON.stringify(loaderData)).not.toContain("s3cret-pw")
    expect("password" in (loaderData as Record<string, unknown>)).toBe(false)
  })

  it("classifies the browser on the server and names the certificate to expect", async () => {
    mockRunEffect.mockResolvedValue({
      state: "ok",
      row: { email: "a@example.com", expiresAt: future, serialNumber: "00:1A:2B", renewedFromSerial: "0F" },
      password: "pw",
    } as never)
    const loaderData = expectData<Record<string, unknown>>(
      await callLoader(revealLoader, {
        params: { revealToken: "tok" },
        headers: { "user-agent": UA_CHROME_IOS },
      }),
    )
    expect(loaderData).toMatchObject({
      browser: { platform: "ios", guard: "switch-to-safari", bypassable: false },
      homeUrl: "https://home.example",
      pageUrl: "https://join.example/cert/tok",
      expectedSerial: "1a2b",
      renewal: true,
    })
  })

  it("expects no certificate for a row minted before serials were kept", async () => {
    mockRunEffect.mockResolvedValue({
      state: "ok",
      row: { email: "a@example.com", expiresAt: future, serialNumber: null, renewedFromSerial: null },
      password: "pw",
    } as never)
    const loaderData = expectData<Record<string, unknown>>(
      await callLoader(revealLoader, { params: { revealToken: "tok" } }),
    )
    expect(loaderData).toMatchObject({ expectedSerial: null, renewal: false })
  })

  it("fails closed on a stored serial with no digits", async () => {
    mockRunEffect.mockResolvedValue({
      state: "ok",
      row: { email: "a@example.com", expiresAt: future, serialNumber: "::", renewedFromSerial: null },
      password: "pw",
    } as never)
    const loaderData = expectData<Record<string, unknown>>(
      await callLoader(revealLoader, { params: { revealToken: "tok" } }),
    )
    expect(loaderData).toMatchObject({ expectedSerial: null })
  })

  it("varies the page by user-agent", () => {
    expect(revealHeaders()).toEqual({ Vary: "User-Agent" })
  })

  it("state=revealed → valid but no password (download still offered)", async () => {
    mockRunEffect.mockResolvedValue({
      state: "revealed",
      row: { email: "daddy@example.com", expiresAt: future },
    } as never)

    const data = expectData<{ valid: boolean; revealed: boolean; password?: string }>(
      await callLoader(revealLoader, { params: { revealToken: "tok" } }),
    )
    expect(data.valid).toBe(true)
    expect(data.revealed).toBe(true)
    expect(data.password).toBeUndefined()
  })

  it.each(["invalid", "expired", "consumed"] as const)("state=%s → invalid with matching error", async (state) => {
    mockRunEffect.mockResolvedValue({ state, row: { email: "x", expiresAt: future } } as never)
    const data = expectData<{ valid: boolean; error: string }>(
      await callLoader(revealLoader, { params: { revealToken: "tok" } }),
    )
    expect(data.valid).toBe(false)
    expect(data.error).toBe(state)
  })

  it("missing token → invalid (no runtime call)", async () => {
    const data = expectData<{ valid: boolean; error: string }>(await callLoader(revealLoader, { params: {} }))
    expect(data.valid).toBe(false)
    expect(data.error).toBe("invalid")
    expect(mockRunEffect).not.toHaveBeenCalled()
  })
})

describe("/cert/:revealToken action (reveal POST)", () => {
  it("returns revealed:true AND the password when the consume succeeds — burn and disclose are one transaction", async () => {
    mockRunEffect.mockResolvedValue({ consumed: true, password: "s3cret-pw" } as never)
    const data = expectData<{ revealed: boolean; password: string | null }>(
      await callAction(revealAction, { params: { revealToken: "tok" }, formData: { intent: "reveal" } }),
    )
    expect(data.revealed).toBe(true)
    expect(data.password).toBe("s3cret-pw")
  })

  it("returns no password when the consume fails (already burned, bad token)", async () => {
    mockRunEffect.mockResolvedValue({ consumed: false, password: null } as never)
    const data = expectData<{ revealed: boolean; password: string | null }>(
      await callAction(revealAction, { params: { revealToken: "tok" }, formData: { intent: "reveal" } }),
    )
    expect(data.revealed).toBe(false)
    expect(data.password).toBeNull()
  })

  it("ignores a non-reveal intent without touching the runtime", async () => {
    const data = expectData<{ revealed: boolean }>(
      await callAction(revealAction, { params: { revealToken: "tok" }, formData: { intent: "nope" } }),
    )
    expect(data.revealed).toBe(false)
    expect(mockRunEffect).not.toHaveBeenCalled()
  })
})

describe("/cert/:revealToken/download loader", () => {
  it("streams the P12 as an attachment when present", async () => {
    mockRunEffect.mockResolvedValue(Buffer.from("p12-bytes") as never)
    // Success path RETURNS a Response (route-utils only captures *thrown* ones).
    const res = (await downloadLoader({ params: { revealToken: "tok" } } as never)) as Response
    expect(res.status).toBe(200)
    expect(res.headers.get("Content-Type")).toBe("application/x-pkcs12")
    expect(res.headers.get("Content-Disposition")).toContain("certificate.p12")
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("p12-bytes")
  })

  it("404s when the cert is gone or the link expired", async () => {
    mockRunEffect.mockResolvedValue(null as never)
    const res = expectResponse(await callLoader(downloadLoader, { params: { revealToken: "tok" } }))
    expect(res.status).toBe(404)
  })
})

// ===========================================================================
// Component-render tests (the guided page)
// ===========================================================================

import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { renderToString } from "react-dom/server"
import { hydrateRoot } from "react-dom/client"
import { createStaticHandler, createStaticRouter, StaticRouterProvider, useLoaderData } from "react-router"
import CertRevealPage from "./cert.$revealToken.route"
import { renderRoute } from "~/test/render-route"
import { t } from "~/test/test-utils"
import { revealSessionExpiry, saveRevealSession, type WizardStep } from "./cert-reveal-session"

/** The tab session a reload finds: the password kept at `step`. */
const keepSession = (step: WizardStep) =>
  saveRevealSession("tok", { password: "s3cret-pw", step, expiresAt: revealSessionExpiry() })

const SAFARI_IOS = { platform: "ios", store: "system", guard: null, bypassable: false }
const CHROME_IOS = { platform: "ios", store: "system", guard: "switch-to-safari", bypassable: false }
const UNKNOWN_IOS = { platform: "ios", store: "system", guard: "switch-to-safari", bypassable: true }
const FIREFOX_ANDROID = { platform: "android", store: "none", guard: "switch-to-chrome", bypassable: false }
const CHROME_ANDROID = { platform: "android", store: "system", guard: null, bypassable: false }
const DESKTOP_FIREFOX = { platform: "macos", store: "own", guard: null, bypassable: false }

const page = (over: Record<string, unknown> = {}) => ({
  valid: true,
  revealed: false,
  email: "user@example.com",
  canName: false,
  appName: "Duro",
  browser: SAFARI_IOS,
  homeUrl: "https://home.example",
  pageUrl: "https://join.example/cert/tok",
  expectedSerial: "1a2b",
  renewal: false,
  ...over,
})

const renderReveal = (loaderData: unknown, action: () => unknown = () => ({ revealed: true, password: "s3cret-pw" })) =>
  renderRoute({
    route: { path: "/cert/:revealToken", Component: CertRevealPage as never, loader: () => loaderData, action },
    url: "/cert/tok",
  })

/** Scratch, wait for the password, then continue to the download step. */
async function revealAndContinue() {
  fireEvent.click(await screen.findByRole("button", { name: "scratch to reveal" }))
  await screen.findByDisplayValue("s3cret-pw")
  fireEvent.click(screen.getByRole("button", { name: t("certReveal.revealStep.continue") }))
  await screen.findByRole("heading", { name: t("certReveal.downloadStep.title") })
}

async function downloadAndContinue() {
  const link = screen.getByRole("link", { name: t("certReveal.download") })
  // jsdom cannot follow a download; the page only needs to see the tap.
  link.addEventListener("click", (e) => e.preventDefault(), { once: true })
  fireEvent.click(link)
  expect(await screen.findByRole("link", { name: t("certReveal.downloadStep.again") })).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: t("certReveal.downloadStep.continue") }))
}

describe("CertRevealPage errors", () => {
  it.each([
    ["invalid", "certReveal.error.invalid"],
    ["expired", "certReveal.error.expired"],
    ["unknown", "certReveal.error.unknown"],
    ["consumed", "certReveal.error.consumed"],
  ] as const)("renders an error card for the %s state", async (error, key) => {
    renderReveal({ valid: false, error, appName: "Duro" })
    expect(await screen.findByText(t(key))).toBeInTheDocument()
    expect(screen.getByText(t("certReveal.error.title"))).toBeInTheDocument()
  })

  it.each(["consumed", "expired"] as const)("forgets the kept password once the link is %s", async (error) => {
    keepSession(3)
    renderReveal({ valid: false, error, appName: "Duro" })
    await screen.findByText(t(`certReveal.error.${error}`))
    // The clear runs in a mount effect, which may land after the text is found.
    await waitFor(() => expect(sessionStorage.getItem("cert-reveal:tok")).toBeNull())
  })
})

describe("CertRevealPage browser guard", () => {
  it("stops Chrome on iPhone before anything can be revealed, with no way past", async () => {
    renderReveal(page({ browser: CHROME_IOS }))
    expect(await screen.findByRole("heading", { name: t("certReveal.guard.ios.title") })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: t("certReveal.guard.copyLink") })).toBeInTheDocument()
    expect(screen.getByText(t("certReveal.guard.ios.step2"))).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "scratch to reveal" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: t("certReveal.guard.bypass") })).not.toBeInTheDocument()
  })

  it("gives the guard page its own h1", async () => {
    renderReveal(page({ browser: CHROME_IOS }))
    expect(await screen.findByRole("heading", { level: 1, name: t("certReveal.title") })).toBeInTheDocument()
  })

  it("lets an unplaced iOS browser through only after a confirm, keeping focus on each view", async () => {
    renderReveal(page({ browser: UNKNOWN_IOS }))
    fireEvent.click(await screen.findByRole("button", { name: t("certReveal.guard.bypass") }))
    expect(screen.getByText(t("certReveal.guard.confirm.body"))).toBeInTheDocument()
    const confirmHeading = screen.getByRole("heading", { level: 1, name: t("certReveal.guard.confirm.title") })
    await waitFor(() => expect(confirmHeading.parentElement).toHaveFocus())
    expect(screen.queryByRole("button", { name: "scratch to reveal" })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: t("certReveal.guard.confirm.cancel") }))
    const cardHeading = await screen.findByRole("heading", { level: 1, name: t("certReveal.title") })
    await waitFor(() => expect(cardHeading.parentElement).toHaveFocus())

    fireEvent.click(screen.getByRole("button", { name: t("certReveal.guard.bypass") }))
    fireEvent.click(screen.getByRole("button", { name: t("certReveal.guard.confirm.continue") }))
    expect(await screen.findByRole("button", { name: "scratch to reveal" })).toBeInTheDocument()
    const revealHeading = screen.getByRole("heading", { name: t("certReveal.revealStep.title") })
    await waitFor(() => expect(revealHeading.parentElement).toHaveFocus())
  })

  it("sends Firefox on Android to Chrome with this very link", async () => {
    renderReveal(page({ browser: FIREFOX_ANDROID }))
    expect(await screen.findByRole("heading", { name: t("certReveal.guard.android.title") })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: t("certReveal.guard.openChrome") })).toHaveAttribute(
      "href",
      "intent://join.example/cert/tok#Intent;scheme=https;package=com.android.chrome;end",
    )
    expect(screen.queryByRole("button", { name: "scratch to reveal" })).not.toBeInTheDocument()
  })

  it("renders the guard in the server HTML, with no scratch card, and hydrates it cleanly", async () => {
    const guardPage = page({ browser: CHROME_IOS })
    const routes = [
      {
        id: "cert",
        path: "/cert/:revealToken",
        loader: () => guardPage,
        Component: () => (
          <CertRevealPage {...({ loaderData: useLoaderData() } as Parameters<typeof CertRevealPage>[0])} />
        ),
      },
    ]
    const handler = createStaticHandler(routes)
    const context = await handler.query(new Request("http://localhost/cert/tok"))
    if (context instanceof Response) throw new Error("unexpected response")
    const app = (
      <StaticRouterProvider
        router={createStaticRouter(handler.dataRoutes, context)}
        context={context}
        hydrate={false}
      />
    )
    const serverHtml = renderToString(app)
    expect(serverHtml).toContain(t("certReveal.guard.ios.title"))
    expect(serverHtml).not.toContain("scratch to reveal")
    expect(serverHtml).not.toContain(t("certReveal.revealStep.title"))

    // The same tree hydrated over that HTML: a client render that differed
    // (the guard decided in an effect, storage read too early) logs here.
    // `finally` restores console.error even when an expect throws, so a failure
    // here cannot silence errors in the tests after it.
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})
    const container = document.createElement("div")
    let root: ReturnType<typeof hydrateRoot> | undefined
    try {
      container.innerHTML = serverHtml
      document.body.appendChild(container)
      root = await act(async () => hydrateRoot(container, app, { onRecoverableError: (e) => console.error(e) }))
      expect(container).toHaveTextContent(t("certReveal.guard.ios.title"))
      expect(consoleError).not.toHaveBeenCalled()
    } finally {
      if (root) act(() => root?.unmount())
      container.remove()
      consoleError.mockRestore()
    }
  })
})

describe("CertRevealPage reveal step", () => {
  it("shows an empty foil until the reveal POST answers, and ignores a stale scratch flag", async () => {
    localStorage.setItem("scratch:/cert/tok", "1")
    renderReveal(page())
    expect(await screen.findByRole("heading", { name: t("certReveal.revealStep.title") })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "scratch to reveal" })).toBeInTheDocument()
    expect(screen.queryByDisplayValue("s3cret-pw")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: t("certReveal.revealStep.continue") })).toBeDisabled()
  })

  it("puts the password under the foil as scratching STARTS, not when it ends", async () => {
    renderReveal(page())
    fireEvent.click(await screen.findByRole("button", { name: "start scratching" }))
    expect(await screen.findByDisplayValue("s3cret-pw")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: t("invite.password.copy") })).toBeDisabled()
    expect(screen.getByRole("button", { name: t("certReveal.revealStep.continue") })).toBeDisabled()
  })

  it("keeps the password through the burned-loader revalidation", async () => {
    let loaderCalls = 0
    renderRoute({
      route: {
        path: "/cert/:revealToken",
        Component: CertRevealPage as never,
        loader: () => page({ revealed: loaderCalls++ > 0 }),
        action: () => ({ revealed: true, password: "s3cret-pw" }),
      },
      url: "/cert/tok",
    })
    fireEvent.click(await screen.findByRole("button", { name: "scratch to reveal" }))
    expect(await screen.findByDisplayValue("s3cret-pw")).toBeInTheDocument()
    await waitFor(() => expect(loaderCalls).toBeGreaterThan(1))
    expect(screen.getByRole("button", { name: t("certReveal.revealStep.continue") })).toBeEnabled()
    expect(screen.queryByText(t("certReveal.revealed.title"))).not.toBeInTheDocument()
  })

  it("offers an explicit retry after a failed reveal, and never posts again on its own", async () => {
    let posts = 0
    renderReveal(page(), () => {
      posts++
      return posts === 1 ? { revealed: false, password: null } : { revealed: true, password: "s3cret-pw" }
    })
    fireEvent.click(await screen.findByRole("button", { name: "scratch to reveal" }))
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(t("certReveal.revealFailed")))
    fireEvent.click(await screen.findByRole("button", { name: t("certReveal.revealStep.retry") }))
    await waitFor(() => expect(screen.queryByText(t("certReveal.revealFailed"))).not.toBeInTheDocument())
    const retryHeading = screen.getByRole("heading", { name: t("certReveal.revealStep.title") })
    await waitFor(() => expect(retryHeading.parentElement).toHaveFocus())
    expect(posts).toBe(1)
    fireEvent.click(await screen.findByRole("button", { name: "scratch to reveal" }))
    expect(await screen.findByDisplayValue("s3cret-pw")).toBeInTheDocument()
    expect(posts).toBe(2)
  })

  it("shows the already-revealed card in a tab that holds no password", async () => {
    renderReveal(page({ revealed: true }))
    expect(await screen.findByText(t("certReveal.revealed.title"))).toBeInTheDocument()
    expect(screen.getByRole("link", { name: t("certReveal.download") })).toHaveAttribute("href", "/cert/tok/download")
  })
})

describe("CertRevealPage guided steps", () => {
  it("walks Safari on iPhone through download, install and a matching test", async () => {
    mockCheckCertMatch.mockResolvedValue("match")
    renderReveal(page({ renewal: true }))
    await revealAndContinue()

    expect(screen.getByText(t("certReveal.downloadStep.iosOutcomes"))).toBeInTheDocument()
    expect(screen.getByRole("button", { name: t("certReveal.downloadStep.continue") })).toBeDisabled()
    await downloadAndContinue()

    expect(await screen.findByRole("heading", { name: t("certReveal.installStep.title") })).toBeInTheDocument()
    expect(screen.getByText(t("certReveal.installStep.ios1"))).toBeInTheDocument()
    const current = screen.getByRole("listitem", { current: "step" })
    expect(current).toHaveTextContent(t("certReveal.steps.install"))
    expect(current.closest("ol")).toHaveAttribute("role", "list")
    // "Step 3 of 4" is drawn for the eye only: the meter and the list say it.
    expect(screen.getByText(t("certReveal.progress", "", { step: 3, total: 4 }))).toHaveAttribute("aria-hidden", "true")
    expect(screen.getByDisplayValue("s3cret-pw")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: t("certReveal.installStep.installed") }))

    expect(await screen.findByText(t("certReveal.testStep.renewalNote"))).toBeInTheDocument()
    expect(mockCheckCertMatch).toHaveBeenCalledTimes(1)
    expect(mockCheckCertMatch).toHaveBeenCalledWith("https://home.example", "1a2b", {
      signal: expect.any(AbortSignal),
    })
    expect(
      screen.getByRole("link", { name: t("certReveal.testStep.openApp", "", { appName: "Duro" }) }),
    ).toHaveAttribute("href", "https://home.example")
    expect(sessionStorage.getItem("cert-reveal:tok")).toBeNull()
  })

  it("probes once per visit: the match re-render and a tab switch start no second request", async () => {
    mockCheckCertMatch.mockResolvedValue("match")
    keepSession(4)
    renderReveal(page({ revealed: true }))
    await screen.findByRole("link", { name: t("certReveal.testStep.openApp", "", { appName: "Duro" }) })
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    // Any second probe would start from an effect: flush them all.
    await act(async () => {})
    expect(mockCheckCertMatch).toHaveBeenCalledTimes(1)
  })

  it("aborts the probe in flight when the page goes away", async () => {
    const signals: AbortSignal[] = []
    mockCheckCertMatch.mockImplementation((_home, _serial, options) => {
      if (options?.signal) signals.push(options.signal)
      return new Promise(() => {})
    })
    keepSession(4)
    const { unmount } = renderReveal(page({ revealed: true }))
    await waitFor(() => expect(signals).toHaveLength(1))
    expect(signals[0].aborted).toBe(false)
    unmount()
    expect(signals[0].aborted).toBe(true)
  })

  it("announces a failed test in the live region", async () => {
    mockCheckCertMatch.mockResolvedValue("unreachable")
    keepSession(4)
    renderReveal(page({ revealed: true }))
    await screen.findByRole("heading", { name: t("certReveal.testStep.failTitle") })
    expect(screen.getByRole("status")).toHaveTextContent(t("certReveal.testStep.failTitle"))
  })

  it("lets a step resumed at the download continue without another download", async () => {
    keepSession(2)
    renderReveal(page({ revealed: true }))
    expect(await screen.findByRole("heading", { name: t("certReveal.downloadStep.title") })).toBeInTheDocument()
    expect(screen.getByText(t("certReveal.downloadStep.downloadedBefore"))).toBeInTheDocument()
    expect(screen.getByRole("button", { name: t("certReveal.downloadStep.continue") })).toBeEnabled()
  })

  it("gives Android Chrome its Settings path", async () => {
    renderReveal(page({ browser: CHROME_ANDROID }))
    await revealAndContinue()
    expect(screen.queryByText(t("certReveal.downloadStep.iosOutcomes"))).not.toBeInTheDocument()
    await downloadAndContinue()
    expect(await screen.findByText(t("certReveal.installStep.android1"))).toBeInTheDocument()
  })

  it("gives desktop Firefox its own-store import paragraph", async () => {
    renderReveal(page({ browser: DESKTOP_FIREFOX }))
    await revealAndContinue()
    await downloadAndContinue()
    expect(await screen.findByRole("heading", { name: t("certReveal.installStep.titleDesktop") })).toBeInTheDocument()
    expect(screen.getByText(/certInstall\.firefox|Firefox keeps its own certificate store/)).toBeInTheDocument()
  })

  it("resumes a reload mid-flow from the tab session, with no new reveal POST", async () => {
    keepSession(3)
    const action = vi.fn()
    renderReveal(page({ revealed: true }), action)
    expect(await screen.findByRole("heading", { name: t("certReveal.installStep.title") })).toBeInTheDocument()
    expect(screen.getByDisplayValue("s3cret-pw")).toBeInTheDocument()
    expect(action).not.toHaveBeenCalled()
  })

  it("forgets the password on Clear password", async () => {
    keepSession(3)
    renderReveal(page({ revealed: true }))
    expect(await screen.findByText(t("certReveal.password.clearHint"))).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: t("certReveal.password.clear") }))
    const revealedHeading = await screen.findByRole("heading", { name: t("certReveal.revealed.title") })
    await waitFor(() => expect(revealedHeading.parentElement).toHaveFocus())
    expect(sessionStorage.getItem("cert-reveal:tok")).toBeNull()
  })

  it("moves focus to the ready heading when a retest matches after the person already moved on", async () => {
    mockCheckCertMatch.mockResolvedValueOnce("unreachable").mockResolvedValueOnce("match")
    keepSession(3)
    renderReveal(page({ revealed: true }))
    fireEvent.click(await screen.findByRole("button", { name: t("certReveal.installStep.installed") }))
    await screen.findByRole("heading", { name: t("certReveal.testStep.failTitle") })
    fireEvent.click(screen.getByRole("button", { name: t("certReveal.testStep.again") }))
    const readyHeading = await screen.findByRole("heading", { name: /ready/i })
    await waitFor(() => expect(readyHeading.parentElement).toHaveFocus())
  })

  it("returns focus to the step heading when a second retest disables the focused button", async () => {
    mockCheckCertMatch
      .mockResolvedValueOnce("unreachable")
      .mockResolvedValueOnce("unreachable")
      .mockReturnValueOnce(new Promise<never>(() => {}))
    keepSession(4)
    renderReveal(page({ revealed: true }))
    await screen.findByRole("heading", { name: t("certReveal.testStep.failTitle") })
    fireEvent.click(screen.getByRole("button", { name: t("certReveal.testStep.again") }))
    await waitFor(() => expect(mockCheckCertMatch).toHaveBeenCalledTimes(2))
    const again = await screen.findByRole("button", { name: t("certReveal.testStep.again") })
    again.focus()
    expect(again).toHaveFocus()
    fireEvent.click(again)
    const stepHeading = await screen.findByRole("heading", { name: t("certReveal.testStep.title") })
    await waitFor(() => expect(stepHeading.parentElement).toHaveFocus())
  })

  it("never posts a blank device name, not even by pressing Enter in the field", async () => {
    const action = vi.fn(() => ({ named: true, label: "Pixel" }))
    renderReveal(page({ revealed: true, canName: true }), action)
    const field = await screen.findByRole("textbox", { name: t("certReveal.name.placeholder") })
    fireEvent.change(field, { target: { value: "   " } })
    fireEvent.submit(field.closest("form") as HTMLFormElement)
    expect(action).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: "Pixel" } })
    fireEvent.submit(field.closest("form") as HTMLFormElement)
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1))
  })

  it.each([
    ["unreachable", "certReveal.testStep.failTitle"],
    ["other", "certReveal.testStep.otherTitle"],
    ["unverified", "certReveal.testStep.unverifiedTitle"],
  ] as const)("shows the recovery card when the probe answers %s, and tests again on demand", async (match, title) => {
    mockCheckCertMatch.mockResolvedValueOnce(match).mockResolvedValueOnce("match")
    keepSession(4)
    renderReveal(page({ revealed: true }))
    expect(await screen.findByRole("heading", { name: t(title) })).toBeInTheDocument()
    expect(screen.getByDisplayValue("s3cret-pw")).toBeInTheDocument()
    expect(sessionStorage.getItem("cert-reveal:tok")).not.toBeNull()
    fireEvent.click(screen.getByRole("button", { name: t("certReveal.testStep.again") }))
    expect(
      await screen.findByRole("link", { name: t("certReveal.testStep.openApp", "", { appName: "Duro" }) }),
    ).toBeInTheDocument()
    expect(mockCheckCertMatch).toHaveBeenCalledTimes(2)
  })

  it("names the app to reopen when another certificate answered", async () => {
    mockCheckCertMatch.mockResolvedValueOnce("other")
    keepSession(4)
    renderReveal(page({ revealed: true }))
    expect(await screen.findByText(t("certReveal.testStep.otherBody", "", { appName: "Duro" }))).toBeInTheDocument()
  })

  it("fails closed without probing when the reveal names no certificate", async () => {
    keepSession(4)
    renderReveal(page({ revealed: true, expectedSerial: null }))
    expect(await screen.findByRole("heading", { name: t("certReveal.testStep.failTitle") })).toBeInTheDocument()
    expect(mockCheckCertMatch).not.toHaveBeenCalled()
  })

  it("offers the same advance as 'I'm back' once the tab returns from Settings", async () => {
    keepSession(3)
    renderReveal(page({ revealed: true }))
    await screen.findByRole("button", { name: t("certReveal.installStep.installed") })
    const visibility = vi.spyOn(document, "visibilityState", "get")
    // The listener attaches in a mount effect that may land after the button is
    // found, so a leave-and-return fired too early is lost: repeat it until seen.
    // `finally` restores the spy even when the wait times out; vitest does not
    // restore mocks between tests here.
    try {
      await waitFor(() => {
        visibility.mockReturnValue("hidden")
        act(() => {
          document.dispatchEvent(new Event("visibilitychange"))
        })
        visibility.mockReturnValue("visible")
        act(() => {
          document.dispatchEvent(new Event("visibilitychange"))
        })
        expect(screen.getByRole("button", { name: t("certReveal.installStep.back") })).toBeInTheDocument()
      })
    } finally {
      visibility.mockRestore()
    }
  })
})
