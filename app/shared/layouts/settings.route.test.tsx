import { describe, expect, it, vi, beforeEach } from "vitest"

vi.mock("~/shared/auth.server", () => ({
  requireAuth: vi.fn(),
}))
vi.mock("~/shared/config.server", () => ({
  config: { autheliaUrl: "https://auth.example.com", forgejoUrl: "http://forgejo.test:3000" },
}))

import { requireAuth } from "~/shared/auth.server"
import { loader } from "./settings.route"
import { callLoader, expectData } from "~/test/route-utils"

const mockRequireAuth = vi.mocked(requireAuth)

beforeEach(() => {
  vi.clearAllMocks()
})

describe("/settings layout loader", () => {
  it("exposes hasSecurity and hasGit from the config", async () => {
    mockRequireAuth.mockResolvedValue({ user: "alice" } as never)
    const result = await callLoader(loader)
    const data = expectData<{ hasSecurity: boolean; hasGit: boolean }>(result)
    expect(data.hasSecurity).toBe(true)
    expect(data.hasGit).toBe(true)
  })
})

// ===========================================================================
// Component-render test — the settings chrome (section nav + outlet)
// ===========================================================================

import { screen, waitFor } from "@testing-library/react"
import SettingsLayout from "./settings.route"
import { renderRoute } from "~/test/render-route"
import { t } from "~/test/test-utils"

const renderLayout = (hasSecurity: boolean) =>
  renderRoute({
    parentLoaderId: "shared/layouts/dashboard.route",
    parentLoader: () => ({ user: "alice", isAdmin: false }),
    route: {
      path: "/settings",
      Component: SettingsLayout as never,
      loader: () => ({ hasSecurity }),
    },
  })

describe("SettingsLayout component", () => {
  it("renders a section item per settings page (incl. Security when configured)", async () => {
    renderLayout(true)
    await waitFor(() => {
      expect(screen.getByRole("button", { name: t("settings.nav.general", "General") })).toBeInTheDocument()
    })
    expect(screen.getByRole("button", { name: t("settings.nav.activity", "Activity") })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: t("settings.nav.apiKeys", "API keys") })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: t("settings.nav.security", "Security") })).toBeInTheDocument()
    // Certificates moved out of settings to the top-level Devices page.
    expect(screen.queryByRole("button", { name: /certificate/i })).not.toBeInTheDocument()
  })

  it("hides the Security item when no portal is configured", async () => {
    renderLayout(false)
    await waitFor(() => {
      expect(screen.getByRole("button", { name: t("settings.nav.general", "General") })).toBeInTheDocument()
    })
    expect(screen.queryByRole("button", { name: t("settings.nav.security", "Security") })).not.toBeInTheDocument()
  })
})

describe("SettingsLayout page heading", () => {
  it("gives the page one h1, named after the open settings page", async () => {
    renderLayout(true)
    const h1 = await screen.findByRole("heading", { level: 1 })
    expect(h1).toHaveTextContent(t("settings.nav.general", "General"))
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
  })
})
