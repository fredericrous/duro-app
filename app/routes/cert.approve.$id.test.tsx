import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Effect, Layer, ManagedRuntime } from "effect"
import { createRoutesStub, useActionData, useLoaderData } from "react-router"
import * as SqlClient from "@effect/sql/SqlClient"

vi.mock("~/lib/runtime.server", () => ({ runEffect: vi.fn() }))
// The session cookies are encrypted with jose, which rejects jsdom's
// Uint8Array: here they are plain JSON. The real round trip is covered in
// session.server.test.ts and auth.callback.test.ts.
vi.mock("~/lib/session.server", () => {
  const read = (request: Request, name: string) => {
    const encodedCookie = request.headers.get("cookie")?.match(new RegExp(`${name}=([^;]*)`))?.[1]
    return encodedCookie ? JSON.parse(decodeURIComponent(encodedCookie)) : null
  }
  const write = (name: string, data: unknown) => `${name}=${encodeURIComponent(JSON.stringify(data))}`
  return {
    getSession: async (request: Request) => read(request, "session"),
    createSessionCookie: async (data: unknown) => write("session", data),
    getPkceData: async (request: Request) => read(request, "pkce"),
    createPkceCookie: async (data: unknown) => write("pkce", data),
  }
})

import { config } from "~/lib/config.server"
import { AuditServiceLive } from "~/lib/governance/AuditService.server"
import { runEffect } from "~/lib/runtime.server"
import { CertificateRepo } from "~/lib/services/CertificateRepo.server"
import { CertRenewalRequestRepo, CertRenewalRequestRepoLive } from "~/lib/services/CertRenewalRequestRepo.server"
import { createSessionCookie, getPkceData, type SessionData } from "~/lib/session.server"
import { expectData, expectResponse, callAction, callLoader } from "~/test/route-utils"
import { TestAppLayer } from "~/test/test-runtime"
import { t } from "~/test/test-utils"
import CertApprovePage, { action, loader } from "./cert.approve.$id"

vi.setConfig({ testTimeout: 30_000, hookTimeout: 90_000 })

const runtime = ManagedRuntime.make(
  Layer.mergeAll(CertRenewalRequestRepoLive, AuditServiceLive).pipe(Layer.provideMerge(TestAppLayer)),
)
type Services = ManagedRuntime.ManagedRuntime.Context<typeof runtime>
const run = <A, E>(effect: Effect.Effect<A, E, Services>) => runtime.runPromise(effect)

const ID = "0123456789abcdef"
const PAGE = `/cert/approve/${ID}`
const HOME_ORIGIN = new URL(config.homeUrl).origin
const SERIAL = "1a:2b:3c:4d"

const query = (statement: string) =>
  run(Effect.flatMap(SqlClient.SqlClient, (sql) => sql.unsafe<Record<string, unknown>>(statement)))
const stateOf = async () => (await query("SELECT state FROM cert_renewal_requests"))[0].state

afterAll(() => runtime.dispose())

beforeEach(async () => {
  vi.mocked(runEffect).mockImplementation(run as never)
  await query("DELETE FROM cert_renewal_requests")
  await query("DELETE FROM user_certificates")
  await run(
    Effect.gen(function* () {
      const certs = yield* CertificateRepo
      yield* certs.store({
        userId: "alice",
        username: "alice",
        email: "alice@example.com",
        label: "MacBook",
        serialNumber: SERIAL,
        issuedAt: new Date(Date.now() - 80 * 86_400_000),
        expiresAt: new Date(Date.now() + 10 * 86_400_000),
      })
      const requests = yield* CertRenewalRequestRepo
      yield* requests.create({
        id: ID,
        predecessorSerial: SERIAL,
        userId: "alice",
        requesterIp: "203.0.113.7",
        userCode: "KTRPMW",
        collectSecretHash: "hash",
        createdAt: new Date(Date.now() - 60_000),
        expiresAt: new Date(Date.now() + 9 * 60_000),
      })
    }),
  )
})

const secondsAgo = (seconds: number) => Math.floor(Date.now() / 1000) - seconds

async function cookieOf(overrides: Partial<SessionData> = {}) {
  return createSessionCookie({
    sub: "sub-alice",
    name: "alice",
    email: "alice@example.com",
    groups: [],
    authTime: secondsAgo(5),
    amr: ["pwd", "mfa"],
    ...overrides,
  })
}

async function load(options: { cookie?: string; id?: string; search?: string } = {}) {
  const id = options.id ?? ID
  return callLoader(loader, {
    url: `http://internal/cert/approve/${id}.data${options.search ?? ""}`,
    params: { id },
    headers: { cookie: options.cookie ?? (await cookieOf()) },
  })
}

async function submit(intent: string, options: { cookie?: string; origin?: string } = {}) {
  return callAction(action, {
    params: { id: ID },
    request: new Request(`http://internal${PAGE}.data`, {
      method: "POST",
      headers: {
        cookie: options.cookie ?? (await cookieOf()),
        origin: options.origin ?? HOME_ORIGIN,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ intent }).toString(),
    }),
  })
}

/** The fresh-login redirect's parameters, and where it comes back to. */
async function freshLoginRedirect(response: Response) {
  expect(response.status).toBe(302)
  const location = new URL(response.headers.get("Location")!)
  const cookie = response.headers.get("Set-Cookie")!.split(";")[0]
  const pkce = await getPkceData(new Request("http://internal/", { headers: { cookie } }))
  return {
    maxAge: location.searchParams.get("max_age"),
    prompt: location.searchParams.get("prompt"),
    returnUrl: pkce?.returnUrl,
  }
}

const staleLogins: Array<[string, () => Partial<SessionData>]> = [
  ["a login older than five minutes", () => ({ authTime: secondsAgo(6 * 60) })],
  ["a login made before the request", () => ({ authTime: secondsAgo(120) })],
  ["a login without a second factor", () => ({ amr: ["pwd"] })],
  ["a session without an auth_time", () => ({ authTime: undefined })],
]

describe("/cert/approve/:id access", () => {
  it("answers 404 to another user and to an unknown id", async () => {
    const other = await load({ cookie: await cookieOf({ name: "mallory" }) })
    expect(expectResponse(other).status).toBe(404)
    const unknown = await load({ id: "feedfacefeedface" })
    expect(expectResponse(unknown).status).toBe(404)
  })

  it.each(staleLogins)("sends %s to log in again, back to the page path", async (_, overrides) => {
    const routeResponse = await load({ cookie: await cookieOf(overrides()) })
    expect(await freshLoginRedirect(expectResponse(routeResponse))).toEqual({
      maxAge: "0",
      prompt: "login",
      returnUrl: `${PAGE}?signin=view`,
    })
  })

  it("asks a visitor without a session for a fresh login", async () => {
    const routeResponse = await load({ cookie: "none=1" })
    expect((await freshLoginRedirect(expectResponse(routeResponse))).returnUrl).toBe(`${PAGE}?signin=view`)
  })

  it.each(["authenticated", "anonymous"])("does not redirect a still-stale %s return again", async (who) => {
    const cookie = who === "anonymous" ? "none=1" : await cookieOf({ amr: ["pwd"] })
    const routeResponse = await load({ cookie, search: "?signin=view" })
    expect(expectData<{ view: string }>(routeResponse).view).toBe("still-stale")
  })

  it("changes nothing on a stale POST and sends the person to log in again", async () => {
    const routeResponse = await submit("approve", { cookie: await cookieOf({ authTime: secondsAgo(6 * 60) }) })
    expect((await freshLoginRedirect(expectResponse(routeResponse))).returnUrl).toBe(`${PAGE}?signin=decide`)
    expect(await stateOf()).toBe("pending")
  })

  it.each(["https://evil.daddyshome.fr", "null"])("changes nothing from the origin %s", async (origin) => {
    const routeResponse = await submit("approve", { origin })
    expect(expectResponse(routeResponse).status).toBe(403)
    expect(await stateOf()).toBe("pending")
  })
})

/** The page, served by the real loader and action for a freshly signed-in owner. */
function renderPage(
  search = "",
  action = async ({ request }: { request: Request }) =>
    expectData(await submit(String((await request.formData()).get("intent")))),
) {
  const Stub = createRoutesStub([
    {
      path: "/cert/approve/:id",
      // The stub's component takes no props: React Router's generated ones are wired here.
      Component: () => {
        const loaderData = useLoaderData()
        const actionData = useActionData()
        return <CertApprovePage {...({ loaderData, actionData } as React.ComponentProps<typeof CertApprovePage>)} />
      },
      HydrateFallback: () => null,
      loader: async () => expectData(await load({ search })),
      action,
    },
  ])
  render(<Stub initialEntries={[PAGE]} />)
}

describe("/cert/approve/:id page", () => {
  it("shows the code, the warning and the two decisions while pending", async () => {
    renderPage()
    expect(await screen.findByRole("heading", { name: t("certApprove.title") })).toBeInTheDocument()
    expect(screen.getByText("KTR-PMW")).toBeInTheDocument()
    expect(screen.getByText(t("certApprove.warning"))).toBeInTheDocument()
    expect(screen.getByText("203.0.113.7")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: t("certApprove.approve") })).not.toHaveFocus()
    expect(screen.queryByText(t("certApprove.signedInAgain"))).not.toBeInTheDocument()
  })

  it("asks to choose again after a new login", async () => {
    renderPage("?signin=decide")
    expect(await screen.findByText(t("certApprove.signedInAgain"))).toBeInTheDocument()
  })

  it.each([
    ["approve", "approved"],
    ["deny", "denied"],
  ] as const)("%s sets the state and renders it without buttons", async (intent, state) => {
    renderPage()
    await userEvent.click(await screen.findByRole("button", { name: t(`certApprove.${intent}`) }))
    const heading = await screen.findByRole("heading", { name: t(`certApprove.${state}.title`) })
    expect(screen.getByText(t(`certApprove.${state}.message`))).toBeInTheDocument()
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
    await waitFor(() => expect(heading.parentElement).toHaveFocus())
    expect(await stateOf()).toBe(state)
  })

  it("announces a failed decision and keeps the request pending", async () => {
    renderPage("", async () => ({ failed: true }))
    await userEvent.click(await screen.findByRole("button", { name: t("certApprove.approve") }))
    expect(await screen.findByRole("alert")).toHaveTextContent(t("certApprove.failed"))
    expect(await stateOf()).toBe("pending")
  })

  it("sends one decision while another is in flight", async () => {
    const decisions: string[] = []
    renderPage("", async ({ request }) => {
      decisions.push(String((await request.formData()).get("intent")))
      return new Promise<never>(() => {})
    })
    await userEvent.click(await screen.findByRole("button", { name: t("certApprove.approve") }))
    await waitFor(() => expect(decisions).toEqual(["approve"]))
    await userEvent.click(screen.getByRole("button", { name: t("certApprove.deny") }))
    expect(decisions).toEqual(["approve"])
  })

  it("renders a collected request", async () => {
    await query("UPDATE cert_renewal_requests SET state = 'collected'")
    renderPage()
    expect(await screen.findByText(t("certApprove.collected.message"))).toBeInTheDocument()
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })

  it("renders an expired request, focused on its heading", async () => {
    await query("UPDATE cert_renewal_requests SET expires_at = NOW() - INTERVAL '1 second'")
    renderPage()
    const heading = await screen.findByRole("heading", { name: t("certApprove.expired.title") })
    expect(screen.getByText(t("certApprove.expired.message"))).toBeInTheDocument()
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
    // The card's wrapper holds focus, so no ring is drawn around the heading text.
    await waitFor(() => expect(document.activeElement).not.toBe(document.body))
    expect(document.activeElement).toContainElement(heading)
  })
})
