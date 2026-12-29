import { describe, expect, it, vi } from "vitest"
import { fireEvent, screen, waitFor } from "@testing-library/react"
import { Profiler } from "react"
import { Link, Outlet, useLocation, useNavigationType } from "react-router"

// The page module imports its server-side loader and action; neither runs here.
vi.mock("~/runtime.server", () => ({ runEffect: vi.fn() }))

import AdminApplicationDetailPage from "~/slices/applications/admin.applications.$id.route"
import { renderRoute } from "~/test/render-route"
import { t } from "~/test/test-utils"

const PATH = "/admin/applications/app-1"
const LINKS = ["?tab=grants", "?grant=open", "?other=1", "?tab=grants&x=1"]

const loaderData = () => ({
  application: {
    id: "app-1",
    slug: "jellyfin",
    displayName: "Jellyfin",
    description: null,
    accessMode: "request" as const,
    enabled: true,
    ownerId: null,
  },
  roles: [{ id: "r1", applicationId: "app-1", slug: "viewer", displayName: "Viewer", description: null }],
  entitlements: [],
  resources: [],
  grants: [],
  principals: [],
  pendingRequests: [],
  approvalPolicies: [],
  ldapProvisioned: false,
  pluginInfo: null,
})

/** Links to follow, and what the router's location currently is. */
function Harness() {
  const location = useLocation()
  const navigationType = useNavigationType()
  return (
    <>
      {LINKS.map((search) => (
        <Link key={search} to={`${PATH}${search}`}>
          {`follow ${search}`}
        </Link>
      ))}
      <output aria-label="search">{location.search}</output>
      <output aria-label="navigation type">{navigationType}</output>
      <Outlet />
    </>
  )
}

const renderAt = (search: string, loader: () => unknown = loaderData, Component = AdminApplicationDetailPage) =>
  renderRoute({
    parentComponent: Harness,
    route: { path: PATH, Component: Component as never, loader },
    url: `${PATH}${search}`,
  })

// `hidden`: an open dialog hides the page behind it from the accessibility tree.
const tab = (name: RegExp) => screen.getByRole("tab", { name, hidden: true })
const expectSelected = (name: RegExp) => waitFor(() => expect(tab(name)).toHaveAttribute("aria-selected", "true"))
const expectSearch = (search: string) =>
  waitFor(() => expect(screen.getByRole("status", { name: "search", hidden: true }).textContent).toBe(search))
const follow = (search: string) => fireEvent.click(screen.getByRole("link", { name: `follow ${search}` }))
const ROLES = new RegExp(`^${t("admin.applications.tabs.roles")}`)
const GRANTS = new RegExp(`^${t("admin.applications.tabs.grants")}`)
// QuickGrantDialog renders its title as a literal, not through the catalog.
const dialogHeading = () => screen.queryByRole("heading", { name: "Grant access" })

describe("application page tab and grant params", () => {
  it("applies ?tab= on a later navigation, also after another tab was clicked", async () => {
    renderAt("?tab=roles")
    await screen.findByRole("tab", { name: ROLES })
    await expectSearch("")

    follow("?tab=grants")
    await expectSelected(GRANTS)
    await expectSearch("")

    fireEvent.click(tab(ROLES))
    await expectSelected(ROLES)
    follow("?tab=grants")
    await expectSelected(GRANTS)
    await expectSearch("")
  })

  it("opens the quick-grant dialog on each ?grant=open navigation and consumes it", async () => {
    renderAt("?tab=roles")
    await screen.findByRole("tab", { name: ROLES })
    await expectSearch("")

    for (let arrival = 0; arrival < 2; arrival++) {
      follow("?grant=open")
      await waitFor(() => expect(dialogHeading()).toBeInTheDocument())
      await expectSelected(ROLES)
      await expectSearch("")

      fireEvent.click(screen.getByRole("button", { name: "Close" }))
      await waitFor(() => expect(dialogHeading()).not.toBeInTheDocument())
    }
  })

  it("leaves other params and the tab alone, and consumes tab with a replace", async () => {
    renderAt("?tab=roles")
    await screen.findByRole("tab", { name: ROLES })
    await expectSearch("")

    follow("?other=1")
    await expectSearch("?other=1")
    await expectSelected(ROLES)

    follow("?tab=grants&x=1")
    await expectSelected(GRANTS)
    await expectSearch("?x=1")
    expect(screen.getByRole("status", { name: "navigation type" })).toHaveTextContent("REPLACE")
  })

  it("applies the same link followed while the consuming replace is still loading", async () => {
    let calls = 0
    let release: (() => void) | undefined
    // Load 1 is the first render, load 2 the followed link, load 3 the replace that consumes it.
    renderAt("", () => {
      calls += 1
      if (calls !== 3) return loaderData()
      return new Promise((resolve) => {
        release = () => resolve(loaderData())
      })
    })
    await screen.findByRole("tab", { name: ROLES })

    follow("?tab=grants")
    await waitFor(() => expect(release).toBeDefined())
    await expectSelected(GRANTS)

    fireEvent.click(tab(ROLES))
    await expectSelected(ROLES)
    follow("?tab=grants")
    release!()

    await expectSelected(GRANTS)
    await expectSearch("")
  })

  it("has the ?tab= tab selected in the first commit", async () => {
    const commits: boolean[] = []
    const Profiled = (props: Parameters<typeof AdminApplicationDetailPage>[0]) => (
      <Profiler id="page" onRender={() => commits.push(tab(ROLES).getAttribute("aria-selected") === "true")}>
        <AdminApplicationDetailPage {...props} />
      </Profiler>
    )
    renderAt("?tab=roles", loaderData, Profiled)
    await screen.findByRole("tab", { name: ROLES })

    expect(commits[0]).toBe(true)
  })
})
