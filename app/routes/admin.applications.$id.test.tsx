import { describe, expect, it, vi, beforeEach, afterEach } from "vitest"
import { Effect } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"

// The dialog tests render a 3-input Dialog under createRoutesStub +
// focus-trap; default 5s testTimeout occasionally trips. Bump per-file.
vi.setConfig({ testTimeout: 15_000, hookTimeout: 15_000 })

vi.mock("~/lib/runtime.server", async () => {
  const mod = await import("~/test/test-runtime")
  return { runEffect: mod.testRunEffect }
})
// The action self-gates via requireAdminAction (admin-guard.server), which
// composes getAuth + checkAuthDecision + isOriginAllowed; the principal is
// resolved via requirePrincipal against the real test DB. Mock only the
// boundary modules below — action tests must send an Origin header, since
// the shared guard denies mutations with a missing Origin.
vi.mock("~/lib/auth.server", () => ({
  getAuth: vi.fn(),
}))
vi.mock("~/lib/auth-decision.server", () => ({
  checkAuthDecision: vi.fn(),
}))
vi.mock("~/lib/config.server", () => ({
  isOriginAllowed: vi.fn().mockReturnValue(true),
}))

import { getAuth } from "~/lib/auth.server"
import { checkAuthDecision } from "~/lib/auth-decision.server"
import { isOriginAllowed } from "~/lib/config.server"
import { action, loader } from "./admin.applications.$id"
import { seedTestDb, truncateAll } from "~/test/test-runtime"
import { callAction, callLoader, expectData, expectResponse } from "~/test/route-utils"

const mockGetAuth = vi.mocked(getAuth)
const mockCheckDecision = vi.mocked(checkAuthDecision)
const mockOrigin = vi.mocked(isOriginAllowed)
beforeEach(async () => {
  vi.clearAllMocks()
  mockOrigin.mockReturnValue(true)
  await truncateAll()
})

// The admin principal's external_id must match the `sub` we hand to getAuth
// — requireAdminPrincipal looks up principals by externalId.
const seedApp = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name, email)
             VALUES ('p-admin', 'user', 'admin-sub', 'Admin', 'a@x')`
  yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
             VALUES ('app-1', 'app-1', 'App 1', 'request', 'p-admin')`
})

describe("/admin/applications/:id loader — auth", () => {
  it("throws 403 when caller isn't an admin", async () => {
    mockGetAuth.mockResolvedValue({ user: "alice", sub: "alice-sub" } as never)
    mockCheckDecision.mockResolvedValue({ allow: false } as never)

    const result = await callLoader(loader, { params: { id: "app-1" } })
    expect(expectResponse(result).status).toBe(403)
  })
})

describe("/admin/applications/:id loader — happy path against real DB", () => {
  beforeEach(() => {
    mockGetAuth.mockResolvedValue({ user: "admin", sub: "admin-sub" } as never)
    mockCheckDecision.mockResolvedValue({ allow: true } as never)
  })

  it("returns the application + empty role/entitlement lists for a fresh app", async () => {
    await seedTestDb(seedApp)

    const result = await callLoader(loader, { params: { id: "app-1" } })
    const data = expectData<{
      application: { id: string; slug: string }
      roles: unknown[]
      entitlements: unknown[]
    }>(result)

    expect(data.application.id).toBe("app-1")
    expect(data.application.slug).toBe("app-1")
    expect(data.roles).toEqual([])
    expect(data.entitlements).toEqual([])
  })
})

describe("/admin/applications/:id action — origin guard", () => {
  it("throws 403 when origin is invalid", async () => {
    mockOrigin.mockReturnValue(false)
    const result = await callAction(action, {
      params: { id: "app-1" },
      headers: { Origin: "http://localhost" },
      formData: { intent: "createRole" },
    })
    expect(expectResponse(result).status).toBe(403)
  })
})

describe("/admin/applications/:id action — createRole (real DB)", () => {
  beforeEach(() => {
    // Auth wiring: getAuth + checkAuthDecision pass, principal exists in
    // the seeded DB so requirePrincipal's findByExternalId resolves.
    mockGetAuth.mockResolvedValue({ user: "admin", sub: "admin-sub" } as never)
    mockCheckDecision.mockResolvedValue({ allow: true } as never)
  })

  it("creates a role row in the real DB and returns success", async () => {
    await seedTestDb(seedApp)

    const result = await callAction(action, {
      params: { id: "app-1" },
      headers: { Origin: "http://localhost" },
      formData: {
        intent: "createRole",
        slug: "editor",
        displayName: "Editor",
        description: "Can edit",
      },
    })

    const data = expectData<{ success?: boolean; message?: string; error?: string }>(result)
    expect(data.success).toBe(true)

    const rows = await seedTestDb(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql<{ slug: string; displayName: string }>`
          SELECT slug, display_name FROM roles WHERE application_id = 'app-1'`
      }) as Effect.Effect<Array<{ slug: string; displayName: string }>, never, never>,
    )
    expect(rows.map((r) => r.slug)).toEqual(["editor"])
  })

  it("returns a validation error when slug or displayName is missing", async () => {
    await seedTestDb(seedApp)
    const result = await callAction(action, {
      params: { id: "app-1" },
      headers: { Origin: "http://localhost" },
      formData: { intent: "createRole", slug: "", displayName: "" },
    })
    const data = expectData<{ error?: string }>(result)
    expect(data.error).toContain("required")
  })
})

describe("/admin/applications/:id action — createEntitlement (real DB)", () => {
  beforeEach(() => {
    mockGetAuth.mockResolvedValue({ user: "admin", sub: "admin-sub" } as never)
    mockCheckDecision.mockResolvedValue({ allow: true } as never)
  })

  it("creates an entitlement row in the real DB and returns success", async () => {
    await seedTestDb(seedApp)
    const result = await callAction(action, {
      params: { id: "app-1" },
      headers: { Origin: "http://localhost" },
      formData: {
        intent: "createEntitlement",
        slug: "download",
        displayName: "Download access",
      },
    })
    const data = expectData<{ success?: boolean; error?: string }>(result)
    expect(data.success).toBe(true)

    const rows = await seedTestDb(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql<{ slug: string }>`
          SELECT slug FROM entitlements WHERE application_id = 'app-1'`
      }) as Effect.Effect<Array<{ slug: string }>, never, never>,
    )
    expect(rows.map((r) => r.slug)).toEqual(["download"])
  })

  it("rejects createEntitlement with missing slug", async () => {
    await seedTestDb(seedApp)
    const result = await callAction(action, {
      params: { id: "app-1" },
      headers: { Origin: "http://localhost" },
      formData: { intent: "createEntitlement", slug: "", displayName: "X" },
    })
    const data = expectData<{ error?: string }>(result)
    expect(data.error).toContain("required")
  })
})

describe("/admin/applications/:id action — updateSettings (real DB)", () => {
  beforeEach(() => {
    mockGetAuth.mockResolvedValue({ user: "admin", sub: "admin-sub" } as never)
    mockCheckDecision.mockResolvedValue({ allow: true } as never)
  })

  it("updates accessMode + enabled + ownerId on the application row", async () => {
    await seedTestDb(seedApp)
    const result = await callAction(action, {
      params: { id: "app-1" },
      headers: { Origin: "http://localhost" },
      formData: {
        intent: "updateSettings",
        accessMode: "open",
        enabled: "false",
        ownerId: "p-admin",
      },
    })
    const data = expectData<{ success?: boolean; message?: string }>(result)
    expect(data.success).toBe(true)

    const rows = await seedTestDb(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql<{ accessMode: string; enabled: boolean; ownerId: string }>`
          SELECT access_mode, enabled, owner_id FROM applications WHERE id = 'app-1'`
      }) as Effect.Effect<Array<{ accessMode: string; enabled: boolean; ownerId: string }>, never, never>,
    )
    expect(rows[0].accessMode).toBe("open")
    expect(rows[0].enabled).toBe(false)
    expect(rows[0].ownerId).toBe("p-admin")
  })
})

describe("/admin/applications/:id action — unknown intent", () => {
  beforeEach(() => {
    mockGetAuth.mockResolvedValue({ user: "admin", sub: "admin-sub" } as never)
    mockCheckDecision.mockResolvedValue({ allow: true } as never)
  })

  it("returns the 'Unknown intent' error shape for an unrecognized intent", async () => {
    await seedTestDb(seedApp)
    const result = await callAction(action, {
      params: { id: "app-1" },
      headers: { Origin: "http://localhost" },
      formData: { intent: "doesNotExist" },
    })
    const data = expectData<{ error?: string }>(result)
    expect(data.error).toBe("Unknown intent")
  })
})

describe("/admin/applications/:id action — createResource (real DB)", () => {
  beforeEach(() => {
    mockGetAuth.mockResolvedValue({ user: "admin", sub: "admin-sub" } as never)
    mockCheckDecision.mockResolvedValue({ allow: true } as never)
  })

  it("creates a resource row in the real DB and returns success", async () => {
    await seedTestDb(seedApp)
    const result = await callAction(action, {
      params: { id: "app-1" },
      headers: { Origin: "http://localhost" },
      formData: {
        intent: "createResource",
        resourceType: "folder",
        displayName: "Library",
        externalId: "ext-1",
        path: "/library",
      },
    })
    const data = expectData<{ success?: boolean; error?: string }>(result)
    expect(data.success).toBe(true)

    const rows = await seedTestDb(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql<{ displayName: string; resourceType: string }>`
          SELECT display_name, resource_type FROM resources WHERE application_id = 'app-1'`
      }) as Effect.Effect<Array<{ displayName: string; resourceType: string }>, never, never>,
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].resourceType).toBe("folder")
  })
})

// =============================================================================
// Component-render tests
// =============================================================================

import { render, screen, waitFor, within } from "@testing-library/react"
import { SetupCompleteness } from "~/components/AppOverview/SetupCompleteness"
import { STARTER_ENTITLEMENTS, STARTER_ROLES } from "~/lib/governance/defaultRbac"
import { t } from "~/test/test-utils"
import AdminApplicationDetailPage from "./admin.applications.$id"
import { translatedActionCodes } from "~/lib/application-action-codes"
import i18next from "i18next"
import { renderRoute } from "~/test/render-route"

const stubSidePanel = {
  open: false,
  onOpenChange: () => {},
  content: null,
  setContent: () => {},
  onCloseRef: { current: null as null | (() => void) },
}

// A fixed past instant: relative times are measured from the loader, not the clock.
const NOW = Date.parse("2026-03-01T12:00:00Z")

const baseLoaderData = () => ({
  application: {
    id: "app-1",
    slug: "jellyfin",
    displayName: "Jellyfin",
    description: "Media server" as string | null,
    accessMode: "request" as const,
    enabled: true,
    ownerId: "p-admin",
    url: null,
    lastSyncedAt: null as string | null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
  roles: [
    { id: "r1", applicationId: "app-1", slug: "viewer", displayName: "Viewer", description: null },
    { id: "r2", applicationId: "app-1", slug: "admin", displayName: "Admin", description: null },
  ],
  entitlements: [
    {
      id: "e1",
      applicationId: "app-1",
      slug: "download",
      displayName: "Download",
      description: null,
      roleAssignments: [],
    },
  ],
  resources: [] as unknown[],
  grants: [] as unknown[],
  principals: [{ id: "p-alice", displayName: "Alice", externalId: "alice", principalType: "user" as const }],
  pendingRequests: [] as unknown[],
  approvalPolicies: [] as unknown[],
  ldapProvisioned: false,
  pluginInfo: null as { pluginSlug: string; pluginVersion: string } | null,
  now: NOW,
})

const renderPage = (overrides: Partial<ReturnType<typeof baseLoaderData>> = {}) => {
  const data = { ...baseLoaderData(), ...overrides }
  return renderRoute({
    parentLoaderId: "routes/dashboard",
    parentLoader: () => ({ user: "admin", isAdmin: true }),
    parentContext: stubSidePanel,
    route: {
      path: "/admin/applications/app-1",
      Component: AdminApplicationDetailPage as never,
      loader: () => data,
    },
  })
}

describe("AdminApplicationDetailPage component", () => {
  it("renders the application header with badges", async () => {
    renderPage()
    await waitFor(() => {
      // displayName appears in the page header (and tabs may repeat it).
      // Just assert it rendered at least once.
      expect(screen.getAllByText("Jellyfin").length).toBeGreaterThan(0)
    })
    // accessMode + enabled badges live in the header (the same labels recur
    // inside the Settings tab + access-mode select, so match without
    // asserting cardinality).
    expect(screen.getAllByText(t("common.enums.accessMode.request")).length).toBeGreaterThan(0)
    expect(screen.getAllByText(t("admin.cols.enabled")).length).toBeGreaterThan(0)
  })

  it("renders the empty grants state on the overview tab", async () => {
    renderPage()
    // Overview is the default tab; with grants=[] the table empty-state shows.
    await waitFor(() => {
      expect(screen.getAllByText("Jellyfin").length).toBeGreaterThan(0)
    })
    // The page wires up tab triggers for overview/roles/entitlements/etc — at
    // minimum the tab list itself renders.
    expect(screen.getByRole("tablist")).toBeInTheDocument()
  })

  it("renders tab labels with counts derived from loaderData", async () => {
    renderPage()
    await waitFor(() => {
      expect(screen.getByRole("tablist")).toBeInTheDocument()
    })
    // The tab labels include their respective collection sizes. The count is a
    // separate <AnimatedNumber> node, so assert via the tab's accessible name
    // (which flattens the label + count text nodes together).
    expect(screen.getByRole("tab", { name: "Roles (2)" })).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Entitlements (1)" })).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Grants (0)" })).toBeInTheDocument()
  })

  it("shows an all-caught-up note when a request-based app has no pending requests", async () => {
    // base data is accessMode "request" with pendingRequests: []
    renderPage()
    await waitFor(() => {
      expect(screen.getByRole("tablist")).toBeInTheDocument()
    })
    expect(screen.getByText(t("admin.applications.caughtUp"))).toBeInTheDocument()
  })

  it("hides the all-caught-up note while requests are pending", async () => {
    renderPage({
      pendingRequests: [{ id: "r1", requesterId: "u1", createdAt: new Date().toISOString() }] as unknown[],
    })
    await waitFor(() => {
      expect(screen.getByRole("tablist")).toBeInTheDocument()
    })
    expect(screen.queryByText(t("admin.applications.caughtUp"))).not.toBeInTheDocument()
  })

  it("opens the roles tab when ?tab=roles is in the URL", async () => {
    const data = baseLoaderData()
    renderRoute({
      parentLoaderId: "routes/dashboard",
      parentLoader: () => ({ user: "admin", isAdmin: true }),
      parentContext: stubSidePanel,
      route: {
        path: "/admin/applications/app-1",
        Component: AdminApplicationDetailPage as never,
        loader: () => data,
      },
      url: "/admin/applications/app-1?tab=roles",
    })
    await waitFor(() => {
      // The Add Role button is rendered inside the roles tab content; it
      // proves the active tab switched to roles.
      expect(screen.getByRole("button", { name: /add role/i })).toBeInTheDocument()
    })
  })

  it("opens the entitlements tab via ?tab=entitlements and shows the Add Entitlement button", async () => {
    const data = baseLoaderData()
    renderRoute({
      parentLoaderId: "routes/dashboard",
      parentLoader: () => ({ user: "admin", isAdmin: true }),
      parentContext: stubSidePanel,
      route: {
        path: "/admin/applications/app-1",
        Component: AdminApplicationDetailPage as never,
        loader: () => data,
      },
      url: "/admin/applications/app-1?tab=entitlements",
    })
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /add entitlement/i })).toBeInTheDocument()
    })
  })

  it("opens the resources tab via ?tab=resources with empty-state CTA", async () => {
    const data = baseLoaderData()
    renderRoute({
      parentLoaderId: "routes/dashboard",
      parentLoader: () => ({ user: "admin", isAdmin: true }),
      parentContext: stubSidePanel,
      route: {
        path: "/admin/applications/app-1",
        Component: AdminApplicationDetailPage as never,
        loader: () => data,
      },
      url: "/admin/applications/app-1?tab=resources",
    })
    await waitFor(() => {
      // Two buttons: "Add Resource" + "Create your first resource"
      expect(screen.getByRole("button", { name: /add resource/i })).toBeInTheDocument()
    })
  })

  it("opens the grants tab via ?tab=grants with empty-state CTA", async () => {
    const data = baseLoaderData()
    renderRoute({
      parentLoaderId: "routes/dashboard",
      parentLoader: () => ({ user: "admin", isAdmin: true }),
      parentContext: stubSidePanel,
      route: {
        path: "/admin/applications/app-1",
        Component: AdminApplicationDetailPage as never,
        loader: () => data,
      },
      url: "/admin/applications/app-1?tab=grants",
    })
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /grant access/i })).toBeInTheDocument()
    })
  })

  it("opens the settings tab via ?tab=settings", async () => {
    const data = baseLoaderData()
    renderRoute({
      parentLoaderId: "routes/dashboard",
      parentLoader: () => ({ user: "admin", isAdmin: true }),
      parentContext: stubSidePanel,
      route: {
        path: "/admin/applications/app-1",
        Component: AdminApplicationDetailPage as never,
        loader: () => data,
      },
      url: "/admin/applications/app-1?tab=settings",
    })
    await waitFor(() => {
      // The settings tab content renders the "Application Settings" panel.
      expect(screen.getByText(/Application Settings/i)).toBeInTheDocument()
    })
  })

  it("surfaces a callout when there are pending requests", async () => {
    renderPage({
      pendingRequests: [
        {
          id: "req-1",
          requesterId: "p-alice",
          requesterName: "Alice",
          applicationId: "app-1",
          applicationName: "Jellyfin",
          roleId: "r1",
          roleName: "Viewer",
          entitlementId: null,
          entitlementName: null,
          resourceId: null,
          status: "pending",
          justification: null,
          requestedDurationHours: null,
          createdAt: "2026-01-01T00:00:00Z",
          decidedAt: null,
          decidedBy: null,
        },
      ],
    })
    await waitFor(() => {
      expect(screen.getByText(/1 access request is awaiting/i)).toBeInTheDocument()
    })
  })
})

describe("AdminApplicationDetailPage overview in French", () => {
  beforeEach(async () => {
    await i18next.changeLanguage("fr")
  })
  afterEach(async () => {
    await i18next.changeLanguage("en")
  })

  const TWO_HOURS_MS = 2 * 60 * 60 * 1000

  // The full starter set without a plugin, so the starter callout shows.
  const starterApp = (lastSyncedAt: string | null) => ({
    application: { ...baseLoaderData().application, lastSyncedAt },
    roles: STARTER_ROLES.map(({ slug, displayName }) => ({
      id: slug,
      applicationId: "app-1",
      slug,
      displayName,
      description: null,
    })),
    entitlements: STARTER_ENTITLEMENTS.map(({ slug, displayName }) => ({
      id: slug,
      applicationId: "app-1",
      slug,
      displayName,
      description: null,
      roleAssignments: [],
    })),
  })

  const overviewShown = () => screen.findByText(t("admin.applications.overview.details"))

  it("states the name, access mode and enabled state once", async () => {
    renderPage(starterApp(null))
    await overviewShown()
    expect(screen.getAllByRole("heading", { name: "Jellyfin" })).toHaveLength(1)
    expect(screen.getAllByText(t("common.enums.accessMode.request"))).toHaveLength(1)
    expect(screen.getAllByText(t("admin.cols.enabled"))).toHaveLength(1)
    expect(screen.getByText(t("admin.cols.readiness"))).toBeInTheDocument()
  })

  it("replaces every former English literal with its French text", async () => {
    renderPage(starterApp(new Date(NOW - TWO_HOURS_MS).toISOString()))
    await overviewShown()
    // "Description" is the same word in both languages.
    const keys = [
      "admin.cols.enabled",
      "admin.applications.grantAccess",
      "admin.applications.overview.principalsWithAccess",
      "admin.applications.sections.grants",
      "admin.applications.tabs.roles",
      "admin.applications.overview.lastSync",
      "admin.applications.overview.starterRoles",
      "admin.applications.overview.details",
      "admin.cols.slug",
      "admin.cols.owner",
      "admin.applications.overview.provisioning",
      "admin.applications.overview.noProvisioning",
      "admin.applications.overview.syncNow",
      "admin.applications.overview.editSettings",
      "admin.applications.overview.viewAuditLog",
    ]
    for (const key of keys) {
      // The English entry is what the component used to hard-code.
      expect(screen.queryByText(t(key, undefined, { lng: "en" }))).not.toBeInTheDocument()
      expect(screen.getAllByText(t(key)).length).toBeGreaterThan(0)
    }
    expect(screen.getByText("il y a 2 heures")).toBeInTheDocument()
  })

  it.each([
    ["there was no sync", null],
    ["the sync date is unreadable", "not a date"],
  ])("reads never when %s", async (_case, lastSyncedAt) => {
    renderPage(starterApp(lastSyncedAt))
    await overviewShown()
    expect(screen.getByText(t("admin.cols.never"))).toBeInTheDocument()
    expect(screen.queryByText(t("admin.cols.never", undefined, { lng: "en" }))).not.toBeInTheDocument()
  })

  it("never reads a sync dated after now as a future time", async () => {
    renderPage(starterApp(new Date(NOW + TWO_HOURS_MS).toISOString()))
    await overviewShown()
    expect(screen.getByText("maintenant")).toBeInTheDocument()
    expect(screen.queryByText(/^dans /)).not.toBeInTheDocument()
  })

  it("names the provisioning plugin and its version", async () => {
    renderPage({ pluginInfo: { pluginSlug: "jellyfin-ldap", pluginVersion: "1.2.0" } })
    await overviewShown()
    expect(screen.getByText("jellyfin-ldap v1.2.0")).toBeInTheDocument()
  })

  it("puts both panel titles at level 3", async () => {
    renderPage()
    await overviewShown()
    for (const key of ["admin.applications.setup.title", "admin.applications.overview.details"]) {
      expect(screen.getByRole("heading", { level: 3, name: t(key) })).toBeInTheDocument()
    }
  })

  it("keeps the setup checklist at level 4 when no level is given", () => {
    render(<SetupCompleteness criteria={[]} />)
    expect(screen.getByRole("heading", { level: 4, name: t("admin.applications.setup.title") })).toBeInTheDocument()
  })

  it("reads the French pending text while a sync is in flight", async () => {
    renderRoute({
      parentLoaderId: "routes/dashboard",
      parentLoader: () => ({ user: "admin", isAdmin: true }),
      parentContext: stubSidePanel,
      route: {
        path: "/admin/applications/app-1",
        Component: AdminApplicationDetailPage as never,
        loader: () => baseLoaderData(),
        // Never answers, so the fetcher stays busy.
        action: () => new Promise(() => {}),
      },
    })
    const syncNow = await screen.findByRole("button", { name: t("admin.applications.overview.syncNow") })
    fireEvent.submit(syncNow.closest("form")!)
    expect(await screen.findByRole("button", { name: t("admin.applications.syncing") })).toBeDisabled()
  })
})

// =============================================================================
// Dialog round-trip tests
// =============================================================================
//
// Each dialog renders a fetcher.Form that submits to the route's action.
// createRoutesStub provides a real data router, so userEvent.click on
// "Add Role" → fill inputs → submit pipes through to the `action` we wire
// into renderRoute. Asserting on the captured FormData proves the entire
// dialog → form → action submit flow works end-to-end.

import { fireEvent } from "@testing-library/react"

interface CapturedAction {
  intent: string | null
  fields: Record<string, string>
}

/**
 * Set the value on a controlled <Input> as if the user typed it.
 *
 * Avoid `userEvent.type` here: under jsdom, fetcher.Form + Dialog focus-trap
 * + sequential dialog tests races in ways that cause `userEvent` to deadlock
 * waiting on focus to settle. `fireEvent.change` is one synchronous DOM
 * event — no focus management, no race window.
 */
const setValue = (el: HTMLElement, value: string) => {
  fireEvent.change(el, { target: { value } })
}

/**
 * Open a create-dialog robustly.
 *
 * The trigger flips page-local state — `onClick={() => setXDialogOpen(true)}`,
 * an idempotent set-to-true, not a Radix toggle. A single cached-node
 * `fireEvent.click` is flaky under parallel load: a re-render between the
 * `findByRole` query and the click (effects syncing searchParams / fetcher
 * state) detaches the captured button node, so the click lands on a stale
 * element and the dialog never opens — surfacing later as "unable to find the
 * heading". Re-query + re-click each poll until the heading appears; the
 * idempotent open makes repeated clicks harmless, and a fresh query always
 * targets the live node.
 */
const openCreateDialog = async (triggerName: string | RegExp, headingName: string | RegExp) => {
  await screen.findByRole("button", { name: triggerName }, { timeout: 5_000 })
  await waitFor(
    () => {
      fireEvent.click(screen.getByRole("button", { name: triggerName }))
      expect(screen.getByRole("heading", { name: headingName })).toBeInTheDocument()
    },
    { timeout: 5_000 },
  )
}

const renderWithAction = (
  data: ReturnType<typeof baseLoaderData>,
  capture: CapturedAction,
  url = "/admin/applications/app-1?tab=roles",
) =>
  renderRoute({
    parentLoaderId: "routes/dashboard",
    parentLoader: () => ({ user: "admin", isAdmin: true }),
    parentContext: stubSidePanel,
    route: {
      path: "/admin/applications/app-1",
      Component: AdminApplicationDetailPage as never,
      loader: () => data,
      action: async ({ request }) => {
        const fd = await request.formData()
        capture.intent = fd.get("intent") as string
        for (const [k, v] of fd.entries()) {
          if (typeof v === "string") capture.fields[k] = v
        }
        return { success: true }
      },
    },
    url,
  })

describe("AdminApplicationDetailPage dialog round-trips", () => {
  // Dialog.Portal renders modal content to document.body — outside the
  // test container that testing-library's cleanup() tears down. Stray
  // portal nodes between tests confuse focus-trap on next mount. Clear
  // them explicitly.
  beforeEach(() => {
    document.body.innerHTML = ""
  })

  it("createRole: opens dialog → fills form → submit → action receives FormData", async () => {
    const capture: CapturedAction = { intent: null, fields: {} }
    renderWithAction(baseLoaderData(), capture, "/admin/applications/app-1?tab=roles")

    // Opens the top-right "Add Role" dialog (baseLoaderData seeds roles, so
    // the empty-state CTA — which would create button ambiguity — is absent).
    await openCreateDialog(/add role/i, /create role/i)

    setValue(screen.getByPlaceholderText("admin"), "editor")
    setValue(screen.getByPlaceholderText("Administrator"), "Editor Role")
    setValue(screen.getByPlaceholderText("Optional description"), "Edits content")

    // Submit via form submit event — avoids userEvent's focus dance on a
    // button that lives inside a focus-trapped dialog.
    fireEvent.submit(screen.getByRole("button", { name: /create role/i }).closest("form")!)

    await waitFor(
      () => {
        expect(capture.intent).toBe("createRole")
      },
      { timeout: 5_000 },
    )
    expect(capture.fields.slug).toBe("editor")
    expect(capture.fields.displayName).toBe("Editor Role")
    expect(capture.fields.description).toBe("Edits content")
  })

  it("createEntitlement: round-trip with intent=createEntitlement", async () => {
    const capture: CapturedAction = { intent: null, fields: {} }
    renderWithAction(baseLoaderData(), capture, "/admin/applications/app-1?tab=entitlements")

    await openCreateDialog(/add entitlement/i, /create entitlement/i)

    setValue(screen.getByPlaceholderText("read"), "download")
    setValue(screen.getByPlaceholderText("Read Access"), "Download access")
    fireEvent.submit(screen.getByRole("button", { name: /create entitlement/i }).closest("form")!)

    await waitFor(
      () => {
        expect(capture.intent).toBe("createEntitlement")
      },
      { timeout: 5_000 },
    )
    expect(capture.fields.slug).toBe("download")
    expect(capture.fields.displayName).toBe("Download access")
  })

  it("createResource: round-trip with intent=createResource", async () => {
    const capture: CapturedAction = { intent: null, fields: {} }
    // Seed a single resource so the resources tab renders the populated
    // branch (top "Add Resource" button only, no empty-state CTA — which
    // creates button ambiguity).
    renderWithAction(
      {
        ...baseLoaderData(),
        resources: [
          {
            id: "res-1",
            applicationId: "app-1",
            resourceType: "folder",
            displayName: "Existing",
            externalId: null,
            path: "/existing",
          },
        ],
      },
      capture,
      "/admin/applications/app-1?tab=resources",
    )

    await openCreateDialog(/add resource/i, /create resource/i)

    setValue(screen.getByPlaceholderText("folder"), "library")
    setValue(screen.getByPlaceholderText("Documents"), "Library Folder")
    fireEvent.submit(screen.getByRole("button", { name: /create resource/i }).closest("form")!)

    await waitFor(
      () => {
        expect(capture.intent).toBe("createResource")
      },
      { timeout: 5_000 },
    )
    expect(capture.fields.resourceType).toBe("library")
    expect(capture.fields.displayName).toBe("Library Folder")
  })
})

describe("/admin/applications/:id action — approval gates (real DB)", () => {
  beforeEach(() => {
    mockGetAuth.mockResolvedValue({ user: "admin", sub: "admin-sub" } as never)
    mockCheckDecision.mockResolvedValue({ allow: true } as never)
  })

  const seedRole = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`INSERT INTO roles (id, application_id, slug, display_name) VALUES ('r-admin', 'app-1', 'admin', 'Admin')`
  })

  const gateForm = (fields: Record<string, string>) => ({
    params: { id: "app-1" },
    headers: { Origin: "http://localhost" },
    formData: { intent: "saveApprovalGate", scopeType: "application", scopeId: "", mode: "one_of", ...fields },
  })

  it("saves a gate, the loader lists it, and a second save on the same scope replaces it", async () => {
    await seedTestDb(seedApp)

    const first = await callAction(action, gateForm({ rules: JSON.stringify([{ approverType: "app_owner" }]) }))
    expect(expectData<{ success?: boolean; message?: string }>(first).message).toBe("gate_saved")

    const second = await callAction(
      action,
      gateForm({
        mode: "all_of",
        rules: JSON.stringify([
          { approverType: "app_owner" },
          { approverType: "principal", approverPrincipalId: "p-admin" },
        ]),
      }),
    )
    expect(expectData<{ success?: boolean }>(second).success).toBe(true)

    const data = expectData<{ approvalPolicies: Array<{ scopeType: string; mode: string; rules: unknown }> }>(
      await callLoader(loader, { params: { id: "app-1" } }),
    )
    expect(data.approvalPolicies).toHaveLength(1)
    expect(data.approvalPolicies[0].mode).toBe("all_of")
  })

  it("refuses a gate that asks nobody, and a role that is not this app's", async () => {
    await seedTestDb(seedApp)

    const empty = await callAction(action, gateForm({ rules: "[]" }))
    expect(expectData<{ error?: string }>(empty).error).toBe("gate_needs_approver")

    const foreign = await callAction(action, gateForm({ scopeType: "role", scopeId: "r-elsewhere", rules: "[]" }))
    expect(expectData<{ error?: string }>(foreign).error).toBe("gate_scope_unknown")

    const malformed = await callAction(action, gateForm({ rules: "not json" }))
    expect(expectData<{ error?: string }>(malformed).error).toBe("invalid_gate")
  })

  it("an open door stores no rules, and clearing a role gate removes only that scope", async () => {
    await seedTestDb(seedApp)
    await seedTestDb(seedRole)

    await callAction(action, gateForm({ rules: JSON.stringify([{ approverType: "app_owner" }]) }))
    const open = await callAction(
      action,
      gateForm({
        scopeType: "role",
        scopeId: "r-admin",
        mode: "none",
        rules: JSON.stringify([{ approverType: "app_owner" }]),
      }),
    )
    expect(expectData<{ success?: boolean }>(open).success).toBe(true)

    const data = expectData<{ approvalPolicies: Array<{ scopeType: string; mode: string; rules: unknown[] }> }>(
      await callLoader(loader, { params: { id: "app-1" } }),
    )
    expect(data.approvalPolicies.map((p) => [p.scopeType, p.mode])).toEqual([
      ["application", "one_of"],
      ["role", "none"],
    ])
    expect(data.approvalPolicies[1].rules).toEqual([])

    const cleared = await callAction(action, {
      params: { id: "app-1" },
      headers: { Origin: "http://localhost" },
      formData: { intent: "clearApprovalGate", scopeType: "role", scopeId: "r-admin" },
    })
    expect(expectData<{ message?: string }>(cleared).message).toBe("gate_cleared")

    const after = expectData<{ approvalPolicies: Array<{ scopeType: string }> }>(
      await callLoader(loader, { params: { id: "app-1" } }),
    )
    expect(after.approvalPolicies.map((p) => p.scopeType)).toEqual(["application"])
  })
})

describe("AdminApplicationDetailPage action toasts", () => {
  beforeEach(() => {
    document.body.innerHTML = ""
  })

  const toastText = (code: string) => t(`admin.applications.action.${code}`)
  const saveButton = () => screen.getByRole("button", { name: t("admin.applications.settings.save") })

  const renderWithReplies = (tab: string, replies: unknown[]) => {
    const pending: Array<() => void> = []
    const loader = vi.fn(() => baseLoaderData())
    renderRoute({
      parentLoaderId: "routes/dashboard",
      parentLoader: () => ({ user: "admin", isAdmin: true }),
      parentContext: stubSidePanel,
      route: {
        path: "/admin/applications/app-1",
        Component: AdminApplicationDetailPage as never,
        loader,
        // Each reply is held until the test releases it, so the busy state is observable.
        action: () => {
          const reply = replies.shift()
          return new Promise((resolve) => pending.push(() => resolve(reply)))
        },
      },
      url: `/admin/applications/app-1?tab=${tab}`,
    })
    return {
      loader,
      release: async () => {
        await waitFor(() => expect(pending).toHaveLength(1))
        pending.shift()!()
      },
    }
  }

  /** Submit the settings form and wait until its reply has settled. */
  const saveSettings = async (release: () => Promise<void>) => {
    fireEvent.submit((await waitFor(saveButton)).closest("form")!)
    await screen.findByRole("button", { name: t("admin.applications.settings.saving") })
    await release()
    await waitFor(() => expect(saveButton()).toBeEnabled())
  }

  it("toasts the translated message of a successful reply", async () => {
    const { release } = renderWithReplies("settings", [{ success: true, message: "settings_updated" }])
    await saveSettings(release)
    expect(await screen.findByRole("status")).toHaveTextContent(toastText("settings_updated"))
  })

  it.each([
    ["success: false", { success: false, message: "settings_updated" }],
    ["an empty message", { success: true, message: "" }],
  ])("stays silent for %s", async (_case, silentReply) => {
    // The follow-up has its own text, so waiting for it cannot match a toast the silent reply raised.
    const { release } = renderWithReplies("settings", [silentReply, { success: true, message: "gate_saved" }])
    await saveSettings(release)
    await saveSettings(release)

    await screen.findByText(toastText("gate_saved"))
    expect(screen.getAllByRole("status")).toHaveLength(1)
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.queryByText(/admin\.applications\.action\./)).not.toBeInTheDocument()
  })

  it.each([
    ["invalid_settings", { error: "invalid_settings" }, "invalid_settings"],
    ["an untranslated code", { error: "Unknown intent" }, "failed"],
    ["a string reply", "Not Found", "failed"],
  ])("toasts an error for %s", async (_case, reply, code) => {
    const { release } = renderWithReplies("settings", [reply])
    await saveSettings(release)
    expect(await screen.findByRole("alert")).toHaveTextContent(toastText(code))
  })

  it("toasts each of two consecutive creates once", async () => {
    const reply = () => ({ success: true, message: "role_created" })
    const { release, loader } = renderWithReplies("roles", [reply(), reply()])
    const heading = () => screen.queryByRole("heading", { name: t("admin.applications.dialog.createRole") })
    const createRole = async () => {
      await openCreateDialog(t("admin.applications.addRole"), t("admin.applications.dialog.createRole"))
      const submit = screen.getByRole("button", { name: t("admin.applications.dialog.createRole") })
      fireEvent.submit(submit.closest("form")!)
      // The URL cleanup on mount loads too, so count from here.
      const loads = loader.mock.calls.length
      await release()
      await waitFor(() => expect(loader.mock.calls.length).toBeGreaterThan(loads))
      await waitFor(() => expect(heading()).not.toBeInTheDocument())
    }

    const createdToasts = () => screen.getAllByText(toastText("role_created"))

    /** The create has settled: its revalidation ran, and added no second toast. */
    const toastedOnce = async () => {
      await waitFor(() => expect(createdToasts()).toHaveLength(1))
      expect(createdToasts()).toHaveLength(1)
    }

    await createRole()
    await toastedOnce()
    // Dismissed by hand, so the second check does not race the auto-dismiss timer.
    fireEvent.click(within(screen.getByRole("status")).getByRole("button"))
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument())
    await createRole()
    await toastedOnce()
  })

  it("has a text in every locale for each code it can toast", () => {
    const codes = Object.entries(translatedActionCodes)
      .filter(([, translated]) => translated)
      .map(([code]) => code)
    for (const lng of ["en", "fr"]) {
      // getResource reads that locale alone; t() would fall back to English.
      const missing = [...codes, "failed"].filter(
        (code) => !i18next.getResource(lng, "translation", `admin.applications.action.${code}`),
      )
      expect(missing).toEqual([])
    }
  })
})
