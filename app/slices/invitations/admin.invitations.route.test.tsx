import { describe, expect, it, vi, beforeEach } from "vitest"

vi.mock("~/runtime.server", () => ({ runEffect: vi.fn() }))
vi.mock("~/shared/admin-guard.server", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ sub: "admin-sub", user: "admin", email: "a@b", groups: ["lldap_admin"] }),
  requireAdminAction: vi.fn().mockResolvedValue({
    sub: "admin-sub",
    user: "admin",
    email: "a@b",
    groups: ["lldap_admin"],
  }),
}))
vi.mock("~/shared/auth.server", () => ({ getAuth: vi.fn() }))

import { runEffect } from "~/runtime.server"
import { requireAdmin, requireAdminAction } from "~/shared/admin-guard.server"
import { getAuth } from "~/shared/auth.server"
import { action, loader, invitationToast } from "./admin.invitations.route"
import { callAction, callLoader, expectData } from "~/test/route-utils"

const mockRunEffect = vi.mocked(runEffect)
const mockGetAuth = vi.mocked(getAuth)

beforeEach(() => {
  vi.clearAllMocks()
  mockGetAuth.mockResolvedValue({ user: "admin", sub: "admin-sub", groups: ["lldap_admin"] } as never)
})

describe("invitationToast", () => {
  const t = (key: string) => key // identity translator for deterministic assertions

  it("maps a success result to a success toast", () => {
    expect(invitationToast({ success: "created" }, t)).toEqual({
      variant: "success",
      message: "admin.invitations.success.created",
    })
  })

  it("maps an error result to an error toast", () => {
    expect(invitationToast({ error: "items_required" }, t)).toEqual({
      variant: "error",
      message: "admin.invitations.error.items_required",
    })
  })

  it("returns null for non-result data", () => {
    expect(invitationToast(null, t)).toBeNull()
    expect(invitationToast({}, t)).toBeNull()
  })
})

describe("/admin/invitations loader", () => {
  it("returns the enriched invitations plus form data", async () => {
    mockRunEffect.mockResolvedValueOnce({
      invitations: [{ id: "inv-1" }, { id: "inv-2" }],
      applications: [{ id: "app-1" }],
      principals: [{ id: "p-1" }],
      rolesByApp: {},
      entitlementsByApp: {},
    } as never)

    const answer = await callLoader(loader)
    const loaderPayload = expectData<{ invitations: unknown[]; applications: unknown[]; principals: unknown[] }>(answer)
    expect(loaderPayload.invitations).toHaveLength(2)
    expect(loaderPayload.applications).toHaveLength(1)
    expect(loaderPayload.principals).toHaveLength(1)
  })

  it("denies a non-admin (403)", async () => {
    vi.mocked(requireAdmin).mockRejectedValueOnce(new Response("Forbidden", { status: 403 }))
    const answer = await callLoader(loader)
    expect(answer.kind).toBe("response")
    if (answer.kind === "response") expect(answer.response.status).toBe(403)
  })
})

describe("/admin/invitations action", () => {
  // The action resolves the admin's principal first (runEffect #1), then
  // validates. Default that lookup to a real principal id.
  beforeEach(() => {
    mockRunEffect.mockResolvedValue({ id: "p-admin" } as never)
  })

  it("surfaces the guard's 403 when requireAdminAction rejects", async () => {
    vi.mocked(requireAdminAction).mockRejectedValueOnce(new Response("Forbidden", { status: 403 }))
    const answer = await callAction(action, { formData: { intent: "createInvitation" } })
    expect(answer.kind).toBe("response")
    if (answer.kind === "response") expect(answer.response.status).toBe(403)
  })

  it("requires a principal", async () => {
    const answer = await callAction(action, {
      formData: { intent: "createInvitation", invitedPrincipalId: "", item: "app-1|role|role-1" },
    })
    expect(expectData<{ error?: string }>(answer)).toEqual({ error: "principal_required" })
  })

  it("passes the item validation error through", async () => {
    mockRunEffect.mockReset()
    mockRunEffect
      .mockResolvedValueOnce({ id: "p-admin" } as never)
      .mockResolvedValueOnce({ ok: false, error: "items_required" } as never)
    const answer = await callAction(action, { formData: { intent: "createInvitation", invitedPrincipalId: "p-1" } })
    expect(expectData<{ error?: string }>(answer)).toEqual({ error: "items_required" })
  })

  it("creates an invitation and reports success", async () => {
    // runEffect #1 = admin lookup, #2 = the create effect.
    mockRunEffect.mockReset()
    mockRunEffect.mockResolvedValueOnce({ id: "p-admin" } as never).mockResolvedValueOnce({ ok: true } as never)
    const answer = await callAction(action, {
      formData: { intent: "createInvitation", invitedPrincipalId: "p-1", item: "app-1|role|role-1" },
    })
    expect(expectData<{ success?: string }>(answer)).toEqual({ success: "created" })
  })
})

// ===========================================================================
// Component-render tests
// ===========================================================================

import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import AdminInvitationsPage from "./admin.invitations.route"
import { renderRoute } from "~/test/render-route"
import { t } from "~/test/test-utils"

const renderPage = (
  data: {
    invitations?: unknown[]
    applications?: unknown[]
    principals?: unknown[]
    rolesByApp?: Record<string, unknown[]>
    entitlementsByApp?: Record<string, unknown[]>
  } = {},
) =>
  renderRoute({
    parentLoaderId: "shared/layouts/dashboard.route",
    parentLoader: () => ({ user: "admin", isAdmin: true }),
    route: {
      path: "/admin/invitations",
      Component: AdminInvitationsPage as never,
      loader: () => ({
        invitations: data.invitations ?? [],
        applications: data.applications ?? [],
        principals: data.principals ?? [],
        rolesByApp: data.rolesByApp ?? {},
        entitlementsByApp: data.entitlementsByApp ?? {},
      }),
    },
  })

describe("AdminInvitationsPage component", () => {
  it("renders enriched rows with translated status", async () => {
    renderPage({
      invitations: [
        {
          id: "i1",
          status: "pending",
          applicationId: "app-1",
          applicationName: "Jellyfin",
          roleId: "role-1",
          roleName: "Viewer",
          entitlementId: null,
          entitlementName: null,
          invitedPrincipalId: "p-alice",
          invitedPrincipalName: "Alice",
          invitedByName: "Admin",
          message: "welcome!",
          createdAt: "2026-01-01T00:00:00Z",
          expiresAt: null,
          items: [
            {
              id: "it1",
              applicationId: "app-1",
              applicationName: "Jellyfin",
              targetKind: "role",
              targetLabel: "Viewer",
            },
          ],
        },
        {
          id: "i2",
          status: "accepted",
          applicationId: "app-1",
          applicationName: "Jellyfin",
          roleId: null,
          roleName: null,
          entitlementId: "ent-1",
          entitlementName: "Read",
          invitedPrincipalId: "p-bob",
          invitedPrincipalName: "Bob",
          invitedByName: "Admin",
          message: null,
          createdAt: "2026-01-01T00:00:00Z",
          expiresAt: null,
          items: [],
        },
      ],
    })

    await waitFor(() => {
      expect(screen.getByText("Alice")).toBeInTheDocument()
    })
    // Translated status labels (admin.invitations.status.*).
    expect(screen.getByText("Pending")).toBeInTheDocument()
    expect(screen.getByText("Accepted")).toBeInTheDocument()
    expect(screen.getByText("Bob")).toBeInTheDocument()
    // Each item is a tag naming its application and target.
    expect(screen.getByText("Jellyfin · Viewer")).toBeInTheDocument()
    // Cancel button only on the pending row.
    expect(screen.getAllByRole("button", { name: /Cancel/i })).toHaveLength(1)
  })

  it("shows the empty state with no invitations", async () => {
    renderPage({})
    await waitFor(() => {
      expect(screen.queryByText("Pending")).not.toBeInTheDocument()
    })
  })
})

const catalogData = {
  applications: [
    { id: "app-1", slug: "immich", displayName: "Immich" },
    { id: "app-2", slug: "plex", displayName: "Plex" },
  ],
  principals: [{ id: "p1", displayName: "Alice" }],
  rolesByApp: {
    "app-1": [{ id: "r1", displayName: "Viewer" }],
    "app-2": [{ id: "r2", displayName: "Watcher" }],
  },
  entitlementsByApp: { "app-1": [{ id: "e1", displayName: "Share" }], "app-2": [] },
}

/** Render the page with an action stub that records the posted form and answers with `answer`. */
function renderDialogPage(answer: unknown = { success: "created" }) {
  const posted: FormData[] = []
  renderRoute({
    parentLoaderId: "shared/layouts/dashboard.route",
    parentLoader: () => ({ user: "admin", isAdmin: true }),
    route: {
      path: "/admin/invitations",
      Component: AdminInvitationsPage as never,
      loader: () => ({ invitations: [], ...catalogData }),
      action: async ({ request }) => {
        posted.push(await request.formData())
        return answer
      },
    },
  })
  return posted
}

async function openDialog() {
  const user = userEvent.setup()
  const openButtons = await screen.findAllByRole("button", { name: t("admin.invitations.create") })
  await user.click(openButtons[0])
  await screen.findByRole("searchbox", { name: t("admin.invitations.dialog.searchApps") })
  return user
}

describe("create invitation dialog", () => {
  it("filters the application list as the admin types in the search field", async () => {
    renderDialogPage()
    const user = await openDialog()
    expect(screen.getByRole("button", { name: "Immich" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Plex" })).toBeInTheDocument()

    await user.type(screen.getByRole("searchbox", { name: t("admin.invitations.dialog.searchApps") }), "ple")
    expect(screen.queryByRole("button", { name: "Immich" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Plex" })).toBeInTheDocument()
  })

  it("still posts picks that the filter hides, as repeated item fields", async () => {
    const posted = renderDialogPage()
    const user = await openDialog()
    await user.click(screen.getByRole("button", { name: "Immich" }))
    await user.click(screen.getByRole("checkbox", { name: "Viewer" }))
    await user.click(screen.getByRole("checkbox", { name: "Share" }))
    await user.click(screen.getByRole("button", { name: "Plex" }))
    await user.click(screen.getByRole("checkbox", { name: "Watcher" }))
    await user.type(screen.getByRole("searchbox", { name: t("admin.invitations.dialog.searchApps") }), "ple")
    expect(screen.queryByRole("button", { name: "Immich" })).not.toBeInTheDocument()

    await user.click(
      screen.getByRole("button", { name: t("admin.invitations.dialog.submitApps", undefined, { count: 2 }) }),
    )
    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].getAll("item")).toEqual(["app-1|role|r1", "app-1|ent|e1", "app-2|role|r2"])
    expect(posted[0].get("intent")).toBe("createInvitation")
  })

  it("does not submit the invitation when Enter is pressed in the search field", async () => {
    const posted = renderDialogPage()
    const user = await openDialog()
    await user.click(screen.getByRole("button", { name: "Immich" }))
    await user.click(screen.getByRole("checkbox", { name: "Viewer" }))
    await user.type(screen.getByRole("searchbox", { name: t("admin.invitations.dialog.searchApps") }), "ple{Enter}")
    expect(posted).toHaveLength(0)
    expect(screen.getByRole("searchbox", { name: t("admin.invitations.dialog.searchApps") })).toBeInTheDocument()
  })

  it("shows items_required inline when submitted with nothing picked", async () => {
    renderDialogPage({ error: "items_required" })
    const user = await openDialog()
    await user.click(screen.getByRole("button", { name: t("admin.invitations.dialog.submit") }))
    expect(await screen.findByText(t("admin.invitations.error.items_required"))).toBeInTheDocument()
    expect(screen.getByRole("searchbox", { name: t("admin.invitations.dialog.searchApps") })).toBeInTheDocument()
  })

  it("stays open on a server error and keeps the picks", async () => {
    renderDialogPage({ error: "create_failed" })
    const user = await openDialog()
    await user.click(screen.getByRole("button", { name: "Immich" }))
    await user.click(screen.getByRole("checkbox", { name: "Viewer" }))
    await user.click(
      screen.getByRole("button", { name: t("admin.invitations.dialog.submitApps", undefined, { count: 1 }) }),
    )

    expect(await screen.findByText(t("admin.invitations.error.create_failed"))).toBeInTheDocument()
    expect(screen.getByRole("searchbox", { name: t("admin.invitations.dialog.searchApps") })).toBeInTheDocument()
    expect(screen.getByRole("checkbox", { name: "Viewer" })).toBeChecked()
  })

  it("closes once the server reports success", async () => {
    renderDialogPage({ success: "created" })
    const user = await openDialog()
    await user.click(screen.getByRole("button", { name: "Immich" }))
    await user.click(screen.getByRole("checkbox", { name: "Viewer" }))
    await user.click(
      screen.getByRole("button", { name: t("admin.invitations.dialog.submitApps", undefined, { count: 1 }) }),
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("searchbox", { name: t("admin.invitations.dialog.searchApps") }),
      ).not.toBeInTheDocument(),
    )
  })
})
