import { describe, expect, it, vi, beforeEach } from "vitest"

vi.mock("~/shared/auth.server", () => ({
  requireAuth: vi.fn(),
}))
vi.mock("~/shared/auth-decision.server", () => ({
  checkAuthDecision: vi.fn(),
}))
vi.mock("~/shared/governance/bootstrap.server", () => ({
  isFirstRun: Symbol("isFirstRunEffect"),
}))
vi.mock("~/runtime.server", () => ({
  runEffect: vi.fn(),
}))

import { requireAuth } from "~/shared/auth.server"
import { checkAuthDecision } from "~/shared/auth-decision.server"
import { runEffect } from "~/runtime.server"
import { loader } from "./dashboard.route"
import { callLoader, expectData, expectResponse } from "~/test/route-utils"

const mockRequireAuth = vi.mocked(requireAuth)
const mockCheckDecision = vi.mocked(checkAuthDecision)
const mockRunEffect = vi.mocked(runEffect)

beforeEach(() => {
  vi.clearAllMocks()
})

describe("/dashboard loader", () => {
  it("redirects to /admin/setup when isFirstRun resolves true", async () => {
    mockRunEffect.mockResolvedValueOnce(true as never)

    const result = await callLoader(loader)
    const res = expectResponse(result)
    expect(res.status).toBeGreaterThanOrEqual(300)
    expect(res.headers.get("location")).toBe("/admin/setup")
    // requireAuth must NOT be called when first-run redirect fires.
    expect(mockRequireAuth).not.toHaveBeenCalled()
  })

  it("returns user/admin shape and resolves currentPrincipalId when authenticated", async () => {
    mockRunEffect
      .mockResolvedValueOnce(false as never) // isFirstRun
      .mockResolvedValueOnce("principal-1" as never) // principal lookup
      .mockResolvedValueOnce(2 as never) // open-request-items count
      .mockResolvedValueOnce({ timezone: "Europe/Paris", timeFormat: "24", linkTargetMode: "auto" } as never) // user prefs (display + link target)
      .mockResolvedValueOnce(1 as never) // expiring-certificate count
    mockRequireAuth.mockResolvedValue({
      user: "alice",
      email: "alice@example.com",
      groups: ["users"],
      sub: "alice-sub",
    } as never)
    mockCheckDecision.mockResolvedValue({ allow: true } as never)

    const result = await callLoader(loader)
    const data = expectData<{
      user: string
      email: string
      isAdmin: boolean
      currentPrincipalId: string | null
      openRequestItems: number
      certAlerts: number
      timezone: string | null
      timeFormat: string | null
    }>(result)

    expect(data).toEqual({
      user: "alice",
      email: "alice@example.com",
      groups: ["users"],
      isAdmin: true,
      currentPrincipalId: "principal-1",
      openRequestItems: 2,
      certAlerts: 1,
      timezone: "Europe/Paris",
      timeFormat: "24",
      linkTargetMode: "auto",
    })
  })

  it("currentPrincipalId is null when the governance lookup throws", async () => {
    mockRunEffect
      .mockResolvedValueOnce(false as never) // isFirstRun
      // Principal lookup failure is caught inside the effect (catchAll →
      // logWarning → null), so runEffect resolves null instead of rejecting.
      .mockResolvedValueOnce(null as never) // principal lookup
      .mockResolvedValueOnce({ timezone: null, timeFormat: null, linkTargetMode: "same_tab" } as never) // user prefs (display + link target)
      .mockResolvedValueOnce(0 as never) // expiring-certificate count
    mockRequireAuth.mockResolvedValue({
      user: "alice",
      email: "alice@example.com",
      groups: [],
      sub: "alice-sub",
    } as never)
    mockCheckDecision.mockResolvedValue({ allow: false } as never)

    const result = await callLoader(loader)
    const data = expectData<{ currentPrincipalId: string | null; isAdmin: boolean }>(result)
    expect(data.currentPrincipalId).toBeNull()
    expect(data.isAdmin).toBe(false)
  })

  it("currentPrincipalId stays null when auth.sub is missing", async () => {
    mockRunEffect
      .mockResolvedValueOnce(false as never) // isFirstRun
      .mockResolvedValueOnce({ timezone: null, timeFormat: null, linkTargetMode: "same_tab" } as never) // user prefs (display + link target)
      .mockResolvedValueOnce(0 as never) // expiring-certificate count
    mockRequireAuth.mockResolvedValue({
      user: "alice",
      email: "alice@example.com",
      groups: [],
      sub: null,
    } as never)
    mockCheckDecision.mockResolvedValue({ allow: false } as never)

    const result = await callLoader(loader)
    const data = expectData<{ currentPrincipalId: string | null }>(result)
    expect(data.currentPrincipalId).toBeNull()
    // No principal lookup / request count without a sub — isFirstRun, display
    // prefs, and the cert-alert count (which keys off auth.user, not sub).
    expect(mockRunEffect).toHaveBeenCalledTimes(3)
  })
})
