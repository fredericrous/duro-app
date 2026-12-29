import { describe, it, expect } from "vitest"
import { screen, waitFor, fireEvent } from "@testing-library/react"
import { ApiKeysSection } from "./ApiKeysSection"
import { renderRoute } from "~/test/render-route"
import { t } from "~/test/test-utils"
import type { ApiKey } from "~/shared/governance/types"

const mkKey = (overrides: Partial<ApiKey>): ApiKey =>
  ({
    id: "k1",
    principalId: "p1",
    keyHash: "hash",
    keyPreview: "duro_ab…yz",
    name: "key",
    scopes: ["catalog.read"],
    expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    revokedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    ...overrides,
  }) as never as ApiKey

// ApiKeysSection consumes useFetcher, so it needs a data-router context;
// renderRoute supplies one via createRoutesStub.
const renderSection = (apiKeys: ApiKey[], loadFailed = false) =>
  renderRoute({
    route: {
      path: "/settings",
      Component: (() => <ApiKeysSection apiKeys={apiKeys} loadFailed={loadFailed} />) as never,
      loader: () => ({}),
      action: () => ({ apiKeyRevoked: true }),
    },
  })

const alertWithText = async (text: string) => {
  const alerts = await screen.findAllByRole("alert")
  const match = alerts.find((alert) => alert.textContent?.includes(text))
  if (!match) throw new Error(`no alert says: ${text}`)
  return match
}

describe("ApiKeysSection", () => {
  it("renders the empty state when there are no keys", async () => {
    renderSection([])
    await waitFor(() => {
      expect(screen.getByText(t("settings.apiKeys.empty"))).toBeInTheDocument()
    })
    // The create form is always present.
    expect(screen.getByText(t("settings.apiKeys.create.heading"))).toBeInTheDocument()
  })

  it("renders active, expired, revoked and wildcard keys with the right status", async () => {
    renderSection([
      mkKey({ id: "active", name: "Active key", scopes: ["catalog.read"] }),
      mkKey({ id: "expired", name: "Expired key", expiresAt: "2000-01-01T00:00:00Z" }),
      mkKey({ id: "revoked", name: "Revoked key", revokedAt: "2026-02-01T00:00:00Z", scopes: ["*"] }),
    ])

    await waitFor(() => {
      expect(screen.getByText("Active key")).toBeInTheDocument()
    })
    expect(screen.getByText("Expired key")).toBeInTheDocument()
    expect(screen.getByText("Revoked key")).toBeInTheDocument()
    // Wildcard scope renders the warning chip rather than per-scope tags.
    expect(screen.getByText(t("settings.apiKeys.scopes.wildcardChip"))).toBeInTheDocument()
    // Status badges, one per key state.
    expect(screen.getByText(t("settings.apiKeys.status.active"))).toBeInTheDocument()
    expect(screen.getByText(t("settings.apiKeys.status.expired"))).toBeInTheDocument()
    expect(screen.getByText(t("settings.apiKeys.status.revoked"))).toBeInTheDocument()
  })

  it("opens the revoke confirmation dialog for an active key", async () => {
    renderSection([mkKey({ id: "active", name: "CI token", scopes: ["catalog.read"] })])

    const revokeBtn = await screen.findByRole("button", { name: t("settings.apiKeys.revoke") })
    fireEvent.click(revokeBtn)

    await waitFor(() => {
      expect(screen.getByText(t("settings.apiKeys.revokeConfirm.title"))).toBeInTheDocument()
    })
  })

  it("names the scopes checkboxes as a group and keeps autofill off the key name", async () => {
    renderSection([])
    // A Field.Label over the checkboxes pointed its `for` at no element; a
    // named group is what assistive tech can announce.
    const group = await screen.findByRole("group", { name: t("settings.apiKeys.fields.scopes") })
    expect(group.querySelectorAll('input[type="checkbox"]').length).toBeGreaterThan(0)
    for (const label of document.querySelectorAll("label[for]")) {
      expect(document.getElementById(label.getAttribute("for")!)).not.toBeNull()
    }
    expect(screen.getByLabelText(t("settings.apiKeys.fields.name"))).toHaveAttribute("autocomplete", "off")
  })

  it("shows an error alert instead of the empty state when the keys could not be loaded", async () => {
    renderSection([], true)
    expect(await alertWithText(t("settings.apiKeys.loadFailed"))).toBeInTheDocument()
    expect(screen.queryByText(t("settings.apiKeys.empty"))).not.toBeInTheDocument()
  })
})
