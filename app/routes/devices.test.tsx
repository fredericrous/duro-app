import { describe, expect, it, vi, beforeEach } from "vitest"
import { Effect, Layer, Logger, LogLevel } from "effect"

vi.mock("~/lib/auth.server", () => ({
  requireAuth: vi.fn(),
}))
vi.mock("~/lib/runtime.server", () => ({
  runEffect: vi.fn(),
}))
vi.mock("~/lib/mutations/settings", async (importOriginal) => {
  const mod = await importOriginal<typeof import("~/lib/mutations/settings")>()
  return { ...mod, parseSettingsMutation: vi.fn(), handleSettingsMutation: vi.fn() }
})
vi.mock("~/lib/workflows/cert-reveal.server", () => ({ findPendingClaim: vi.fn() }))
vi.mock("~/lib/workflows/device-budget.server", () => ({
  deviceBudget: vi.fn(() => Effect.succeed({ used: 0, limit: 3, nextAvailable: null })),
}))
vi.mock("~/lib/config.server", () => ({
  isOriginAllowed: vi.fn().mockReturnValue(true),
}))
// The lookup itself is tested in presented-cert.server.test.ts; here only
// what the loader hands it and does with its answer.
vi.mock("~/lib/workflows/presented-cert.server", async (importOriginal) => {
  const mod = await importOriginal<typeof import("~/lib/workflows/presented-cert.server")>()
  return { ...mod, presentedRevokedNotice: vi.fn(() => Effect.succeed(null)) }
})

import { requireAuth } from "~/lib/auth.server"
import { runEffect } from "~/lib/runtime.server"
import { parseSettingsMutation, handleSettingsMutation } from "~/lib/mutations/settings"
import { isOriginAllowed } from "~/lib/config.server"
import { presentedRevokedNotice } from "~/lib/workflows/presented-cert.server"
import { CertificateRepo, CertificateRepoError } from "~/lib/services/CertificateRepo.server"
import { findPendingClaim } from "~/lib/workflows/cert-reveal.server"
import { action, loader } from "./devices"
import { callAction, callLoader, expectData } from "~/test/route-utils"
import { t } from "~/test/test-utils"

// Error-level log lines the loader emitted, read through a replacement logger.
const errorLogs: string[] = []
const captureLogger = Logger.replace(
  Logger.defaultLogger,
  Logger.make(({ logLevel, message }) => {
    if (logLevel === LogLevel.Error) errorLogs.push(String(message))
  }),
)

const mockRequireAuth = vi.mocked(requireAuth)
const mockRunEffect = vi.mocked(runEffect)
const mockParse = vi.mocked(parseSettingsMutation)
const mockHandle = vi.mocked(handleSettingsMutation)
const mockOrigin = vi.mocked(isOriginAllowed)

beforeEach(() => {
  vi.clearAllMocks()
  errorLogs.length = 0
  mockRequireAuth.mockResolvedValue({ user: "alice", email: "a@example.com", sub: "s" } as never)
  mockOrigin.mockReturnValue(true)
})

describe("/devices loader", () => {
  it("packages email + device budget + certificates", async () => {
    const budget = { used: 1, limit: 3, nextAvailable: null }
    mockRunEffect.mockResolvedValue({ budget, certificates: [{ id: "c1" }] } as never)
    const result = await callLoader(loader)
    const data = expectData<{ email: string; budget: typeof budget; certificates: unknown[] }>(result)
    expect(data.email).toBe("a@example.com")
    expect(data.budget).toEqual(budget)
    expect(data.certificates).toEqual([{ id: "c1" }])
    // The one-time password is never handed to this page — it is revealed from
    // the emailed link only.
    expect(data).not.toHaveProperty("p12Password")
  })
})

describe("/devices loader: repository failures", () => {
  const runReal = (listUnrevoked: () => Effect.Effect<unknown[], CertificateRepoError>) =>
    mockRunEffect.mockImplementation(((effect: Effect.Effect<unknown, never, never>) =>
      Effect.runPromise(
        effect.pipe(
          Effect.provide(captureLogger),
          Effect.provide(Layer.succeed(CertificateRepo, { listUnrevoked } as never)),
        ),
      )) as never)
  const failure = () => Effect.fail(new CertificateRepoError({ message: "db down" }))

  it("flags a failed certificate listing and logs it", async () => {
    vi.mocked(findPendingClaim).mockReturnValue(Effect.succeed(null) as never)
    runReal(failure)
    const devicesPage = expectData<Record<string, unknown>>(await callLoader(loader))
    expect(devicesPage).toMatchObject({ certificates: [], certificatesFailed: true, pendingClaimFailed: false })
    expect(errorLogs).toHaveLength(1)
  })

  it("flags a failed pending-claim check and logs it", async () => {
    vi.mocked(findPendingClaim).mockReturnValue(Effect.fail(new Error("vault down")) as never)
    runReal(() => Effect.succeed([]))
    const devicesPage = expectData<Record<string, unknown>>(await callLoader(loader))
    expect(devicesPage).toMatchObject({ pendingClaim: null, certificatesFailed: false, pendingClaimFailed: true })
    expect(errorLogs).toHaveLength(1)
  })
})

describe("/devices loader: the certificate this device presented", () => {
  const budget = { used: 0, limit: 3, nextAvailable: null }
  const XFCC_HEADER = "x-forwarded-client-cert"

  it("asks the lookup with the request's XFCC and the signed-in user", async () => {
    mockRunEffect.mockResolvedValue({ budget, certificates: [], pendingClaim: null, presentedRevoked: null } as never)
    await callLoader(loader, { headers: { [XFCC_HEADER]: 'Cert="x"' } })
    expect(vi.mocked(presentedRevokedNotice)).toHaveBeenCalledWith('Cert="x"', "alice")
  })

  it("asks with no XFCC when the request has none, and passes null through", async () => {
    mockRunEffect.mockResolvedValue({ budget, certificates: [], pendingClaim: null, presentedRevoked: null } as never)
    const loaderData = expectData<{ presentedRevoked: unknown }>(await callLoader(loader))
    expect(vi.mocked(presentedRevokedNotice)).toHaveBeenCalledWith(null, "alice")
    expect(loaderData.presentedRevoked).toBeNull()
  })
})

describe("/devices action: links by email only for a revoked or unknown device", () => {
  const asked = async (status: unknown, delivery: "link" | "email" = "link") => {
    mockParse.mockReturnValue({ intent: "issueCert", delivery, auth: {} } as never)
    mockHandle.mockReturnValue(Effect.void as never)
    mockRunEffect.mockResolvedValueOnce(status as never).mockResolvedValueOnce({ certSent: true } as never)
    await callAction(action, { formData: { intent: "issueCert", delivery } })
    return mockHandle.mock.calls[0]![0]
  }
  const revokedCert = { serial: "a1b2c3d4e5f", revokedAt: "x", label: null }

  it("a proven revoked certificate: email, whatever the form asked", async () => {
    expect(await asked({ _tag: "Revoked", cert: revokedCert })).toMatchObject({ delivery: "email" })
  })

  it("a revoked row whose CA check did not answer: email (the safe side)", async () => {
    expect(await asked({ _tag: "Unproven" })).toMatchObject({ delivery: "email" })
  })

  it("a lookup that could not tell: email too (a security rule fails closed)", async () => {
    expect(await asked({ _tag: "Unavailable" })).toMatchObject({ delivery: "email" })
  })

  it("a certificate that is not revoked keeps the asked delivery", async () => {
    expect(await asked({ _tag: "NotRevoked" })).toMatchObject({ delivery: "link" })
  })
})

describe("/devices action", () => {
  it("rejects a cross-origin post before touching the mutation", async () => {
    mockOrigin.mockReturnValue(false)
    const result = await callAction(action, {
      formData: { intent: "revokeCert", serialNumber: "AB" },
      headers: { Origin: "http://evil" },
    })
    expect(expectData<Response>(result).status).toBe(403)
    expect(mockParse).not.toHaveBeenCalled()
  })

  it("short-circuits with the parser's error shape", async () => {
    mockParse.mockReturnValue({ error: "Missing serial number" } as never)
    const result = await callAction(action, { formData: { intent: "renewCert" } })
    const data = expectData<{ error?: string }>(result)
    expect(data).toEqual({ error: "Missing serial number" })
    expect(mockHandle).not.toHaveBeenCalled()
  })

  it("returns the mutation result on success", async () => {
    mockParse.mockReturnValue({ intent: "renewCert", serialNumber: "AB", auth: {} } as never)
    // The action pipes the handler through Effect.orDie, so the mock must
    // return a real (pipeable) Effect; the mocked runEffect yields the result.
    mockHandle.mockReturnValue(Effect.void as never)
    mockRunEffect.mockResolvedValue({ certSent: true } as never)
    const result = await callAction(action, { formData: { intent: "renewCert", serialNumber: "AB" } })
    const data = expectData<{ certSent?: boolean }>(result)
    expect(data).toEqual({ certSent: true })
  })
})

// ===========================================================================
// Component-render test — a certificate's device label renders in the list
// ===========================================================================

import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import DevicesPage from "./devices"
import { renderRoute } from "~/test/render-route"

const pageData = (extra: Record<string, unknown>) => () => ({
  email: "a@example.com",
  budget: { used: 0, limit: 3, nextAvailable: null },
  certificates: [],
  pendingClaim: null,
  ...extra,
})

/** The warning Alert (greenrack renders every Alert as role="alert"), by its text. */
const findWarning = async (text: RegExp) => {
  await screen.findAllByText(text)
  const warning = screen.getAllByRole("alert").find((alert) => text.test(alert.textContent ?? ""))
  if (!warning) throw new Error(`no alert matching ${text}`)
  return warning
}

describe("DevicesPage: the server emailed though the page did not ask (status it could not settle)", () => {
  it("shows the emailed text in a status region, and no QR layout", async () => {
    renderRoute({
      route: {
        path: "/devices",
        Component: DevicesPage as never,
        // Not restricted as far as the loader knows: no warning, header button asks for a link.
        loader: pageData({ presentedRevoked: null }),
        action: async () => ({ certSent: true }),
      },
      url: "/devices",
    })
    await userEvent.click(await screen.findByRole("button", { name: t("devices.newCert") }))
    await screen.findByText(t("devices.qr.emailedTitle"))
    const region = within(screen.getByRole("dialog"))
      .getAllByRole("status")
      .find((r) => r.textContent?.includes(t("devices.qr.emailedBody")))
    expect(region).toBeDefined()
    expect(screen.queryByRole("button", { name: new RegExp(t("devices.qr.copyLink")) })).toBeNull()
  })
})

describe("DevicesPage: the presented certificate is revoked", () => {
  const revoked = { revokedAt: "2026-09-23T16:22:23.000Z", label: null, replacedBy: null }
  // The catalog sentence up to the date, which the page formats.
  const revokedLead = new RegExp(t("devices.presentedRevoked.body", "", { date: "%" }).split("%")[0])

  it("warns, with the revoke date and its own Add a device button", async () => {
    renderRoute({
      route: { path: "/devices", Component: DevicesPage as never, loader: pageData({ presentedRevoked: revoked }) },
      url: "/devices",
    })
    const warning = await findWarning(revokedLead)
    expect(warning).not.toBeNull()
    expect(within(warning).getByRole("button", { name: t("devices.presentedRevoked.action") })).toBeEnabled()
    // The header keeps its own: same name, two buttons page-wide.
    expect(screen.getAllByRole("button", { name: t("devices.presentedRevoked.action") })).toHaveLength(2)
    // Confined to Devices (requireAuth): the header drops "My requests".
    expect(screen.queryByRole("link", { name: new RegExp(t("header.myRequests")) })).toBeNull()
  })

  it("disables its button while the device setup is being issued", async () => {
    renderRoute({
      route: {
        path: "/devices",
        Component: DevicesPage as never,
        loader: pageData({ presentedRevoked: revoked }),
        action: () => new Promise(() => {}), // the issue never answers: stays submitting
      },
      url: "/devices",
    })
    const warning = await findWarning(revokedLead)
    await userEvent.click(within(warning).getByRole("button", { name: t("devices.presentedRevoked.action") }))
    await waitFor(() => {
      expect(within(warning).getByRole("button", { name: t("devices.presentedRevoked.action") })).toBeDisabled()
    })
  })

  it("asks for the link by email and says it was emailed", async () => {
    const asked: string[] = []
    renderRoute({
      route: {
        path: "/devices",
        Component: DevicesPage as never,
        loader: pageData({ presentedRevoked: revoked }),
        action: async ({ request }) => {
          asked.push(String((await request.formData()).get("delivery")))
          return { certSent: true }
        },
      },
      url: "/devices",
    })
    const warning = await findWarning(revokedLead)
    await userEvent.click(within(warning).getByRole("button", { name: t("devices.presentedRevoked.action") }))
    expect(await screen.findByText(t("devices.qr.emailedTitle"))).toBeInTheDocument()
    expect(asked).toEqual(["email"])
    // No QR code and no copyable link while restricted.
    expect(screen.queryByRole("button", { name: new RegExp(t("devices.qr.copyLink")) })).toBeNull()
  })

  it("shows a sending state, with no QR and no copy button, while the email goes", async () => {
    renderRoute({
      route: {
        path: "/devices",
        Component: DevicesPage as never,
        loader: pageData({ presentedRevoked: revoked }),
        action: () => new Promise(() => {}), // never answers: stays in flight
      },
      url: "/devices",
    })
    const warning = await findWarning(revokedLead)
    await userEvent.click(within(warning).getByRole("button", { name: t("devices.presentedRevoked.action") }))
    expect(await screen.findByText(t("devices.qr.sendingTitle"))).toBeInTheDocument()
    expect(screen.queryByText(t("devices.qr.title"))).toBeNull()
    expect(screen.queryByRole("button", { name: new RegExp(t("devices.qr.copyLink")) })).toBeNull()
    // The sending line sits in a polite live region, which the emailed text then replaces in place.
    const sendingRegion = within(screen.getByRole("dialog"))
      .getAllByRole("status")
      .find((region) => region.textContent?.includes(t("devices.qr.sending")))
    expect(sendingRegion).toBeDefined()
  })

  it("announces the emailed outcome in the same live region", async () => {
    renderRoute({
      route: {
        path: "/devices",
        Component: DevicesPage as never,
        loader: pageData({ presentedRevoked: revoked }),
        action: async () => ({ certSent: true }),
      },
      url: "/devices",
    })
    const warning = await findWarning(revokedLead)
    await userEvent.click(within(warning).getByRole("button", { name: t("devices.presentedRevoked.action") }))
    await screen.findByText(t("devices.qr.emailedTitle"))
    expect(within(screen.getByRole("dialog")).getByRole("status")).toHaveTextContent(t("devices.qr.emailedBody"))
  })

  it("offers 'Email the link again' for a waiting setup, guarded while it is in flight", async () => {
    const asked: string[] = []
    renderRoute({
      route: {
        path: "/devices",
        Component: DevicesPage as never,
        loader: pageData({
          presentedRevoked: revoked,
          pendingClaim: { expiresAt: new Date(Date.now() + 3600_000).toISOString() },
        }),
        action: async ({ request }) => {
          const form = await request.formData()
          asked.push(`${form.get("intent")}:${form.get("delivery")}`)
          return new Promise(() => {}) // never answers: stays in flight
        },
      },
      url: "/devices",
    })
    const waiting = await screen.findByText(/A device setup is waiting/)
    const alert = screen.getAllByRole("alert").find((a) => a.contains(waiting)) as HTMLElement
    const button = within(alert).getByRole("button", { name: t("devices.pending.emailAction") })
    await userEvent.click(button)
    await waitFor(() => expect(button).toBeDisabled())
    expect(asked).toEqual(["showClaimLink:email"])
  })

  it("'Try again' after a failed re-send repeats the re-send, never issues a new certificate", async () => {
    const asked: string[] = []
    renderRoute({
      route: {
        path: "/devices",
        Component: DevicesPage as never,
        loader: pageData({
          presentedRevoked: revoked,
          pendingClaim: { expiresAt: new Date(Date.now() + 3600_000).toISOString() },
        }),
        action: async ({ request }) => {
          const form = await request.formData()
          asked.push(`${form.get("intent")}:${form.get("delivery")}`)
          return { certError: "resendTooSoon" }
        },
      },
      url: "/devices",
    })
    const waiting = await screen.findByText(/A device setup is waiting/)
    const alert = screen.getAllByRole("alert").find((a) => a.contains(waiting)) as HTMLElement
    await userEvent.click(within(alert).getByRole("button", { name: t("devices.pending.emailAction") }))
    expect(await screen.findByText(t("devices.qr.sendErrorTitle"))).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: t("devices.qr.retry") }))
    await waitFor(() => expect(asked).toHaveLength(2))
    expect(asked).toEqual(["showClaimLink:email", "showClaimLink:email"])
  })

  it("points to the waiting setup, with no button, when one is pending", async () => {
    renderRoute({
      route: {
        path: "/devices",
        Component: DevicesPage as never,
        loader: pageData({
          presentedRevoked: revoked,
          pendingClaim: { expiresAt: new Date(Date.now() + 3600_000).toISOString() },
        }),
      },
      url: "/devices",
    })
    const warning = await findWarning(new RegExp(t("devices.pending.emailAction")))
    expect(within(warning).queryByRole("button")).toBeNull()
  })

  it("shows no warning when the presented certificate is not revoked", async () => {
    renderRoute({
      route: {
        path: "/devices",
        Component: DevicesPage as never,
        loader: pageData({
          presentedRevoked: null,
          pendingClaim: { expiresAt: new Date(Date.now() + 3600_000).toISOString() },
        }),
      },
      url: "/devices",
    })
    await screen.findByText(/A device setup is waiting/)
    expect(screen.queryByText(revokedLead)).toBeNull()
  })
})

describe("DevicesPage component", () => {
  it("renders a certificate's device label", async () => {
    renderRoute({
      route: {
        path: "/devices",
        Component: DevicesPage as never,
        loader: () => ({
          email: "a@example.com",
          budget: { used: 0, limit: 3, nextAvailable: null },
          certificates: [
            {
              id: "c1",
              inviteId: null,
              userId: null,
              username: "alice",
              email: "a@example.com",
              label: "MacBook Pro",
              serialNumber: "ABCDEF0123456789",
              issuedAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
              revokedAt: null,
              revokeState: null,
              revokeError: null,
              renewedFromSerial: null,
            },
          ],
        }),
      },
      url: "/devices",
    })
    await waitFor(() => {
      expect(screen.getByText("MacBook Pro")).toBeInTheDocument()
    })
  })
})

describe("DevicesPage: what the revoked warning and the email dialog say", () => {
  const notice = (replacedBy: "renewal" | "other" | null) => ({
    revokedAt: "2026-09-23T16:22:23.000Z",
    label: null,
    replacedBy,
  })
  const waitingSetup = () => ({ expiresAt: new Date(Date.now() + 3600_000).toISOString() })
  const entry = (key: string) => t(`devices.presentedRevoked.${key}`)
  const remedy = (key: string) => `${entry(key)} ${entry("emailReason")}`
  const follows = (before: Element, after: Element) =>
    Boolean(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING)

  const renderDevices = (loader: () => unknown, action?: () => unknown) =>
    renderRoute({
      route: { path: "/devices", Component: DevicesPage as never, loader, action },
      url: "/devices",
    })
  const warningOf = async () => {
    await screen.findAllByRole("button", { name: t("devices.newCert") })
    return screen.getAllByRole("alert")[0]
  }

  it.each([
    ["renewal", "replacedByRenewal", "restartRenewal"],
    ["other", "replacedByOther", "restartOther"],
  ] as const)("%s: says so, then the restart, then adding a device", async (replacedBy, sentence, restartKey) => {
    renderDevices(pageData({ presentedRevoked: notice(replacedBy) }))
    const warning = await warningOf()
    expect(warning).toHaveTextContent(entry(sentence))
    const restart = within(warning).getByText(entry(restartKey))
    const otherwise = within(warning).getByText(remedy("addOtherwise"))
    const button = within(warning).getByRole("button", { name: entry("action") })
    expect(follows(restart, otherwise)).toBe(true)
    expect(follows(otherwise, button)).toBe(true)
  })

  it("null: no replacement sentence and no restart step for a certificate already there", async () => {
    renderDevices(pageData({ presentedRevoked: notice(null) }))
    const warning = await warningOf()
    expect(within(warning).getByText(remedy("addNew"))).toBeInTheDocument()
    expect(warning).not.toHaveTextContent(entry("restartRenewal"))
    expect(warning).not.toHaveTextContent(entry("restartOther"))
    expect(warning).not.toHaveTextContent(entry("replacedByRenewal"))
    expect(warning).not.toHaveTextContent(entry("replacedByOther"))
  })

  it.each([
    [null, "pending"],
    ["renewal", "pendingOtherwise"],
  ] as const)("a waiting setup with replacedBy %s points to it, with no button", async (replacedBy, key) => {
    renderDevices(pageData({ presentedRevoked: notice(replacedBy), pendingClaim: waitingSetup() }))
    await screen.findByText(remedy(key))
    const warning = screen.getAllByRole("alert")[0]
    expect(warning).toContainElement(screen.getByText(remedy(key)))
    expect(within(warning).queryByRole("button")).toBeNull()
  })

  /** An action that answers "emailed" only once the test says so. */
  const heldAnswer = () => {
    let release = () => {}
    const answer = new Promise<{ certSent: true }>((resolve) => {
      release = () => resolve({ certSent: true })
    })
    return { action: () => answer, release }
  }
  const openDialog = async () => {
    await userEvent.click((await screen.findAllByRole("button", { name: t("devices.newCert") }))[0])
    return screen.findByRole("dialog")
  }
  const statusSaying = (dialog: HTMLElement, text: string) => {
    const region = within(dialog)
      .getAllByRole("status")
      .find((r) => (text === "" ? r.textContent === "" : r.textContent?.includes(text)))
    if (!region) throw new Error(`no status region says: ${text}`)
    return region
  }

  it("holds the revoked reason in one status region while sending and once emailed", async () => {
    const { action, release } = heldAnswer()
    renderDevices(pageData({ presentedRevoked: notice(null) }), action)
    const dialog = await openDialog()
    const region = statusSaying(dialog, t("devices.qr.sending"))
    expect(region).toHaveTextContent(t("devices.qr.emailReasonRevoked"))
    release()
    await screen.findByText(t("devices.qr.emailedBody"))
    expect(statusSaying(dialog, t("devices.qr.emailedBody"))).toBe(region)
    expect(region).toHaveTextContent(t("devices.qr.emailReasonRevoked"))
  })

  it("keeps the same status node from a pending QR to emailed, with the neutral reason", async () => {
    const { action, release } = heldAnswer()
    renderDevices(pageData({ presentedRevoked: null }), action)
    const dialog = await openDialog()
    const region = statusSaying(dialog, "")
    release()
    await screen.findByText(t("devices.qr.emailedBody"))
    expect(statusSaying(dialog, t("devices.qr.emailedBody"))).toBe(region)
    expect(region).toHaveTextContent(t("devices.qr.emailReasonNeutral"))
  })

  it.each([
    [notice(null), null, "devices.qr.emailReasonRevoked"],
    [null, notice(null), "devices.qr.emailReasonNeutral"],
  ])("does not change an open dialog when the revalidation flips the notice", async (first, then, reason) => {
    let loads = 0
    renderDevices(
      () => pageData({ presentedRevoked: loads++ === 0 ? first : then })(),
      () => ({ certSent: true }),
    )
    const dialog = await openDialog()
    // The page behind has revalidated once its warning flips.
    await waitFor(() => expect(screen.queryAllByText(remedy("addNew"))).toHaveLength(then === null ? 0 : 1))
    await waitFor(() => expect(loads).toBe(2))
    expect(statusSaying(dialog, t("devices.qr.emailedBody"))).toHaveTextContent(t(reason))
  })
})
