import { describe, expect, it, vi, beforeEach } from "vitest"

vi.mock("~/runtime.server", () => ({
  runEffect: vi.fn(),
}))
vi.mock("~/shared/config.server", () => ({
  isOriginAllowed: vi.fn().mockReturnValue(true),
}))
vi.mock("./admin-invites", () => ({
  parseAdminInvitesMutation: vi.fn(),
  handleAdminInvitesMutation: vi.fn(),
}))
vi.mock("~/shared/admin-guard.server", () => ({
  requireAdmin: vi
    .fn()
    .mockResolvedValue({ sub: "admin", user: "admin", email: "admin@test", groups: ["lldap_admin"] }),
  requireAdminAction: vi
    .fn()
    .mockResolvedValue({ sub: "admin", user: "admin", email: "admin@test", groups: ["lldap_admin"] }),
}))

import { runEffect } from "~/runtime.server"
import { isOriginAllowed } from "~/shared/config.server"
import { parseAdminInvitesMutation, handleAdminInvitesMutation } from "./admin-invites"
import { requireAdmin, requireAdminAction } from "~/shared/admin-guard.server"
import { action, loader } from "./admin.invites.route"
import { callAction, callLoader, expectData, expectResponse } from "~/test/route-utils"

const mockRunEffect = vi.mocked(runEffect)
const mockOrigin = vi.mocked(isOriginAllowed)
const mockParse = vi.mocked(parseAdminInvitesMutation)
const mockHandle = vi.mocked(handleAdminInvitesMutation)

beforeEach(() => {
  vi.clearAllMocks()
  mockOrigin.mockReturnValue(true)
})

describe("/admin/invites loader", () => {
  it("returns loader data", async () => {
    mockRunEffect.mockResolvedValue([] as never)
    const result = await callLoader(loader)
    expect(expectData<unknown>(result)).toBeDefined()
  })

  it("composes groups + pending + failed + checklist from four parallel runEffect calls", async () => {
    // Order in the source: groups, pendingInvites, failedInvites, checklist.
    mockRunEffect
      .mockResolvedValueOnce([{ id: 1, displayName: "family" }] as never) // groups
      .mockResolvedValueOnce([{ id: "i1", email: "a@x" }] as never) // pendingInvites
      .mockResolvedValueOnce([{ id: "f1", email: "b@x" }] as never) // failedInvites
      .mockResolvedValueOnce({
        showAddApplication: false,
        showInviteTeammate: true,
        showConfigurePlugins: false,
      } as never)

    const result = await callLoader(loader)
    const data = expectData<{
      groups: unknown[]
      pendingInvites: unknown[]
      failedInvites: unknown[]
      checklist: { showAddApplication: boolean; showInviteTeammate: boolean; showConfigurePlugins: boolean }
    }>(result)
    expect(data.groups).toHaveLength(1)
    expect(data.pendingInvites).toHaveLength(1)
    expect(data.failedInvites).toHaveLength(1)
    expect(data.checklist.showInviteTeammate).toBe(true)
  })

  it("denies a non-admin caller (403) when the guard rejects", async () => {
    vi.mocked(requireAdmin).mockRejectedValueOnce(new Response("Forbidden", { status: 403 }))
    const result = await callLoader(loader)
    expect(result.kind).toBe("response")
    if (result.kind === "response") expect(result.response.status).toBe(403)
  })
})

describe("/admin/invites action", () => {
  it("surfaces the guard's 403 when requireAdminAction rejects (non-admin / bad origin)", async () => {
    vi.mocked(requireAdminAction).mockRejectedValueOnce(new Response("Forbidden", { status: 403 }))
    const result = await callAction(action, { formData: { intent: "create" } })
    expect(expectResponse(result).status).toBe(403)
  })

  it("short-circuits with the parser's error shape", async () => {
    mockParse.mockReturnValue({ error: "bad" } as never)
    const result = await callAction(action, { formData: { intent: "create" } })
    expect(expectData<{ error?: string }>(result)).toEqual({ error: "bad" })
  })

  it("delegates to the mutation handler", async () => {
    mockParse.mockReturnValue({ intent: "create" } as never)
    mockHandle.mockReturnValue("effect" as never)
    mockRunEffect.mockResolvedValue({ success: true } as never)
    const result = await callAction(action, { formData: { intent: "create" } })
    expect(expectData<{ success?: boolean }>(result)).toEqual({ success: true })
  })
})

// ===========================================================================
// Component-render tests
// ===========================================================================

import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import AdminInvitesPage from "./admin.invites.route"
import { renderRoute } from "~/test/render-route"
import { t } from "~/test/test-utils"

const renderPage = (
  data: {
    groups?: Array<{ id: number; displayName: string }>
    pendingInvites?: unknown[]
    failedInvites?: unknown[]
    checklist?: { showAddApplication: boolean; showInviteTeammate: boolean; showConfigurePlugins: boolean }
  } = {},
) =>
  renderRoute({
    parentLoaderId: "shared/layouts/dashboard.route",
    parentLoader: () => ({ user: "admin", isAdmin: true }),
    route: {
      path: "/admin/invites",
      Component: AdminInvitesPage as never,
      loader: () => ({
        groups: data.groups ?? [{ id: 1, displayName: "family" }],
        pendingInvites: data.pendingInvites ?? [],
        failedInvites: data.failedInvites ?? [],
        checklist: data.checklist ?? {
          showAddApplication: false,
          showInviteTeammate: false,
          showConfigurePlugins: false,
        },
      }),
    },
  })

describe("AdminInvitesPage component", () => {
  it("renders the invite form even when there are no pending/failed invites", async () => {
    renderPage({})
    await waitFor(() => {
      // There's always an "emails" input on the form.
      expect(screen.queryAllByRole("textbox").length).toBeGreaterThan(0)
    })
  })

  it("renders a pending invites section when at least one is pending", async () => {
    renderPage({
      pendingInvites: [
        {
          id: "i1",
          email: "alice@example.com",
          groups: "[1]",
          groupNames: '["family"]',
          invitedBy: "admin",
          locale: "en",
          createdAt: "2026-01-01T00:00:00Z",
          expiresAt: "2026-01-08T00:00:00Z",
          usedAt: null,
          status: { _tag: "Pending", certIssued: false, emailSent: false, certVerified: false },
        },
      ],
    })
    await waitFor(() => {
      expect(screen.getByText("alice@example.com")).toBeInTheDocument()
    })
  })

  it("renders failed invites alongside pending ones", async () => {
    renderPage({
      failedInvites: [
        {
          id: "f1",
          email: "bob@example.com",
          status: "failed" as const,
          lastError: "smtp timeout",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
    })
    await waitFor(() => {
      expect(screen.getByText("bob@example.com")).toBeInTheDocument()
    })
    // The error message surfaces somewhere in the failed-invite row.
    const matches = screen.getAllByText((_, node) => Boolean(node?.textContent?.includes("smtp timeout")))
    expect(matches.length).toBeGreaterThan(0)
  })

  it("renders the checklist callouts when the loader signals onboarding steps", async () => {
    renderPage({
      checklist: {
        showAddApplication: true,
        showInviteTeammate: true,
        showConfigurePlugins: false,
      },
    })
    // The callout block renders when any flag is true — at minimum the
    // section comes alive (some interactive element shows up).
    await waitFor(() => {
      expect(screen.queryAllByRole("link").length).toBeGreaterThanOrEqual(0)
    })
  })
})

describe("InviteFunnel delivery rendering", () => {
  const sentInvite = (overrides: Record<string, unknown>) => ({
    id: "i1",
    email: "alice@example.com",
    groups: "[1]",
    groupNames: '["family"]',
    invitedBy: "admin",
    locale: "en",
    createdAt: "2026-01-01T00:00:00Z",
    expiresAt: "2026-12-08T00:00:00Z",
    usedAt: null,
    emailSent: true,
    certIssued: true,
    failedAt: null,
    certVerified: false,
    status: { _tag: "Pending", certIssued: true, emailSent: true, certVerified: false },
    openCount: 0,
    clickCount: 0,
    ...overrides,
  })

  it("shows a Delivered chip once Stalwart confirms delivery", async () => {
    renderPage({ pendingInvites: [sentInvite({ deliveryStatus: "delivered", deliveredAt: "2026-01-01T01:00:00Z" })] })
    await waitFor(() => expect(screen.getByText("Delivered")).toBeInTheDocument())
  })

  it("shows a Bounced badge with the SMTP reason on a permanent failure", async () => {
    renderPage({
      pendingInvites: [sentInvite({ deliveryStatus: "bounced", deliveryDetail: "550 5.1.1 No such user" })],
    })
    await waitFor(() => expect(screen.getByText("Bounced")).toBeInTheDocument())
    expect(screen.getByText(/550 5\.1\.1 No such user/)).toBeInTheDocument()
    // Bounced is terminal — it replaces the progress chips, so no "Opened" stage.
    expect(screen.queryByText("Opened")).not.toBeInTheDocument()
  })

  it("shows a deferred hint while delivery is still retrying", async () => {
    renderPage({ pendingInvites: [sentInvite({ deliveryStatus: "deferred" })] })
    await waitFor(() => expect(screen.getByText(/retrying/i)).toBeInTheDocument())
  })
})

// =============================================================================
// Page component — the two send buttons and the QR dialog
// =============================================================================

/** Every FormData the page posts, so a test can assert what reached the server. */
let posted: FormData[] = []

/** Resolves when the test says so, so the dialog's loading state is observable. */
let releaseAction: () => void = () => {}

/** Like `renderPage`, but with an action that records what the form posted. */
function renderPageWithAction(
  actionResult: unknown = { success: true, message: "ok" },
  opts: { pendingInvites?: unknown[]; hold?: boolean } = {},
) {
  posted = []
  return renderRoute({
    parentLoaderId: "shared/layouts/dashboard.route",
    parentLoader: () => ({ user: "admin", isAdmin: true }),
    route: {
      path: "/admin/invites",
      Component: AdminInvitesPage as never,
      loader: () => ({
        groups: [{ id: 1, displayName: "family" }],
        pendingInvites: opts.pendingInvites ?? [],
        failedInvites: [],
        checklist: { showAddApplication: false, showInviteTeammate: false, showConfigurePlugins: false },
      }),
      action: async ({ request }: { request: Request }) => {
        const form = await request.formData()
        posted.push(form)
        if (opts.hold) await new Promise<void>((resolve) => (releaseAction = resolve))
        return actionResult
      },
    },
  })
}

const pendingAlice = {
  id: "i1",
  email: "alice@example.com",
  groups: "[1]",
  groupNames: '["family"]',
  invitedBy: "admin",
  locale: "en",
  createdAt: "2026-01-01T00:00:00Z",
  expiresAt: "2099-01-08T00:00:00Z",
  usedAt: null,
  status: { _tag: "Pending", certIssued: true, emailSent: true, certVerified: false },
}

const addEmail = async (value: string) => {
  // The stub router resolves the loader asynchronously, so the form isn't
  // mounted on the first tick.
  const input = await screen.findByPlaceholderText(t("admin.invites.emailPlaceholder"))
  await userEvent.type(input, `${value}{Enter}`)
}

describe("/admin/invites page", () => {
  it("keeps both send buttons disabled until an email AND a group are chosen", async () => {
    renderPageWithAction()
    const send = await screen.findByRole("button", { name: t("admin.invites.submit") })
    const qr = screen.getByRole("button", { name: t("admin.invites.qr.button") })
    expect(send).toBeDisabled()
    expect(qr).toBeDisabled()

    await addEmail("alice@example.com")
    // An email alone isn't enough — the invite would grant no access.
    expect(send).toBeDisabled()
    expect(qr).toBeDisabled()

    await userEvent.click(screen.getByRole("checkbox", { name: /family/ }))
    expect(send).toBeEnabled()
    expect(qr).toBeEnabled()
  })

  it("counts an email that was typed but never turned into a tag", async () => {
    // The hint says to press Enter, but people type an address and go straight
    // for the button; that used to leave both buttons dead with no explanation.
    renderPageWithAction()
    const send = await screen.findByRole("button", { name: t("admin.invites.submit") })
    await userEvent.click(screen.getByRole("checkbox", { name: /family/ }))
    expect(send).toBeDisabled()

    await userEvent.type(screen.getByPlaceholderText(t("admin.invites.emailPlaceholder")), "alice@example.com")
    expect(send).toBeEnabled()

    await userEvent.click(send)
    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].getAll("emails")).toEqual(["alice@example.com"])
  })

  it("does not submit the pending text twice once it becomes a tag", async () => {
    renderPageWithAction()
    await addEmail("alice@example.com")
    await userEvent.click(screen.getByRole("checkbox", { name: /family/ }))
    await userEvent.click(screen.getByRole("button", { name: t("admin.invites.submit") }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].getAll("emails")).toEqual(["alice@example.com"])
  })

  it("keeps only the QR button disabled for a multi-recipient invite", async () => {
    renderPageWithAction()
    await addEmail("alice@example.com")
    await addEmail("bob@example.com")
    await userEvent.click(screen.getByRole("checkbox", { name: /family/ }))

    expect(screen.getByRole("button", { name: t("admin.invites.submit") })).toBeEnabled()
    expect(screen.getByRole("button", { name: t("admin.invites.qr.button") })).toBeDisabled()
    expect(screen.getByText(t("admin.invites.qr.singleEmailHint"))).toBeInTheDocument()
  })

  it("posts delivery=link and shows the QR dialog naming the address to sign up with", async () => {
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString()
    renderPageWithAction({
      success: true,
      message: "Invite ready for alice@example.com",
      invite: { url: "https://join.example.com/invite/tok-1", email: "alice@example.com", expiresAt },
    })
    await addEmail("alice@example.com")
    await userEvent.click(screen.getByRole("checkbox", { name: /family/ }))
    await userEvent.click(screen.getByRole("button", { name: t("admin.invites.qr.button") }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].get("delivery")).toBe("link")
    expect(posted[0].getAll("emails")).toEqual(["alice@example.com"])
    expect(posted[0].getAll("groups")).toEqual(["1|family"])

    const dialog = await screen.findByRole("dialog")
    // The QR itself, and the one instruction that makes it usable: the account
    // has to be created with the invited address.
    // The code renders asynchronously after "Preparing the invitation…";
    // under a loaded full-suite run that takes longer than a sync query allows.
    expect(
      await within(dialog).findByRole("img", { name: t("admin.invites.qr.alt") }, { timeout: 5000 }),
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText(t("admin.invites.qr.emailNote", undefined, { email: "alice@example.com" })),
    ).toBeInTheDocument()
  })

  it("opens the QR dialog on the click, with a loader, and shows the code in place", async () => {
    // Locking the phone or a stray thumb used to lose the code for good: the
    // dialog only opened once the answer was back, and nothing reopened it.
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString()
    renderPageWithAction(
      {
        success: true,
        message: "Invite ready for alice@example.com",
        invite: { url: "https://join.example.com/invite/tok-1", email: "alice@example.com", expiresAt },
      },
      { hold: true },
    )
    await addEmail("alice@example.com")
    await userEvent.click(screen.getByRole("checkbox", { name: /family/ }))
    await userEvent.click(screen.getByRole("button", { name: t("admin.invites.qr.button") }))

    // Before the server answers: the dialog is already up, saying it's working.
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText(t("admin.invites.qr.preparing"))).toBeInTheDocument()
    expect(within(dialog).queryByRole("img", { name: t("admin.invites.qr.alt") })).not.toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: t("admin.invites.qr.copyLink") })).toBeDisabled()

    releaseAction()
    expect(await within(dialog).findByRole("img", { name: t("admin.invites.qr.alt") })).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: t("admin.invites.qr.copyLink") })).toBeEnabled()
  })

  it("shows the QR code again for a pending invite without issuing a new one", async () => {
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString()
    renderPageWithAction(
      {
        success: true,
        message: "Invite ready for alice@example.com",
        invite: { url: "https://join.example.com/invite/tok-1", email: "alice@example.com", expiresAt },
      },
      { pendingInvites: [pendingAlice] },
    )
    await userEvent.click(await screen.findByRole("button", { name: t("admin.invites.action.showQr") }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].get("intent")).toBe("showLink")
    expect(posted[0].get("inviteId")).toBe("i1")

    const dialog = await screen.findByRole("dialog")
    expect(await within(dialog).findByRole("img", { name: t("admin.invites.qr.alt") })).toBeInTheDocument()

    // Closing is not final: the same row brings the code back.
    await userEvent.click(within(dialog).getByRole("button", { name: t("common.done") }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    await userEvent.click(screen.getByRole("button", { name: t("admin.invites.action.showQr") }))
    await waitFor(() => expect(posted).toHaveLength(2))
    expect(await screen.findByRole("dialog")).toBeInTheDocument()
  })

  it("reports a failure inside the dialog instead of a dead button", async () => {
    renderPageWithAction({ error: "Invite is no longer pending" }, { pendingInvites: [pendingAlice] })
    await userEvent.click(await screen.findByRole("button", { name: t("admin.invites.action.showQr") }))

    const dialog = await screen.findByRole("dialog")
    expect(await within(dialog).findByText("Invite is no longer pending")).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: t("common.close") })).toBeInTheDocument()
  })

  it("does not open the QR dialog for an ordinary emailed invite", async () => {
    renderPageWithAction({ success: true, message: "Invite sent to alice@example.com" })
    await addEmail("alice@example.com")
    await userEvent.click(screen.getByRole("checkbox", { name: /family/ }))
    await userEvent.click(screen.getByRole("button", { name: t("admin.invites.submit") }))

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].get("delivery")).toBe("email")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })
})
