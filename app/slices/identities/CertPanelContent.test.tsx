import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { createRoutesStub } from "react-router"
import { ToastProvider } from "@greenharness/greenrack-ui"
import { AdminDetailSurface } from "~/shared/components/admin/AdminDetailSurface"
import { CertPanelContent } from "./CertPanelContent"
import { RevokeCertToasts } from "./RevokeCertToasts"
import { t as tt } from "~/test/test-utils"
import type { UserCertificate } from "~/shared/services/CertificateRepo.server"

const t = (key: string, opts?: Record<string, unknown>) => tt(key, undefined, opts)

const cert = (
  serialNumber: string,
  revokeState: UserCertificate["revokeState"],
  expiresAt = "2099-01-01T00:00:00Z",
): UserCertificate =>
  ({
    id: serialNumber,
    serialNumber,
    issuedAt: "2026-01-01T00:00:00Z",
    expiresAt,
    revokedAt: null,
    revokeState,
  }) as unknown as UserCertificate

const STUCK = "AAAA1111BBBB2222CCCC"
const STALE = "DDDD3333EEEE4444FFFF"
const LIVE = "1111222233334444AAAA"

const identitiesAction = vi.fn(async (_args: unknown): Promise<Record<string, unknown>> => ({ certRevoked: true }))

function Harness({ certs }: { certs: UserCertificate[] }) {
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const toggleCert = (serial: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(serial)) next.delete(serial)
      else next.add(serial)
      return next
    })
  // The page's toasts and the panel's open state, as the identities route owns them.
  const [open, setOpen] = useState(true)
  return (
    <>
      <RevokeCertToasts t={t} />
      <button onClick={() => setOpen(false)}>close panel</button>
      {open && (
        <AdminDetailSurface isWide open onOpenChange={() => {}} label="Details">
          <CertPanelContent
            t={t}
            certPanelUser={{ displayName: "Alice" }}
            certPanelUserId="alice"
            certPanelCerts={certs}
            selectedCerts={selected}
            toggleCert={toggleCert}
            onClose={() => {}}
            onRevokeSelected={() => {}}
            headingRef={{ current: null }}
          />
        </AdminDetailSurface>
      )}
    </>
  )
}

const renderPanel = (initial: UserCertificate[]) => {
  // The action marks every row pending, as the revalidated loader would.
  let setRows: (rows: UserCertificate[]) => void = () => {}
  const Stub = createRoutesStub([
    {
      path: "/admin",
      Component: () => {
        const [rows, set] = useState(initial)
        setRows = set
        return <Harness certs={rows} />
      },
    },
    {
      path: "/admin/identities",
      action: async (args) => {
        const actionResponse = await identitiesAction(args)
        if ("retrying" in actionResponse)
          setRows(initial.map((c) => ({ ...c, revokeState: "pending" as const }) satisfies UserCertificate))
        return actionResponse
      },
    },
  ])
  return render(
    <ToastProvider>
      <Stub initialEntries={["/admin"]} />
    </ToastProvider>,
  )
}

const retryName = (serial: string) => t("admin.users.certs.retryRevokeSerial", { serial: serial.slice(0, 16) })
const retryText = t("admin.users.certs.retryRevoke")
const revokeRe = new RegExp(
  `^${t("admin.users.certs.revokeCertSerial", { serial: "@" }).replace("@", "[0-9A-F]{16}")}$`,
)

beforeEach(() => identitiesAction.mockClear())

describe("CertPanelContent — retrying a failed revocation", () => {
  it("offers one Retry on a failed unexpired row, none on an expired failed or an active row", () => {
    renderPanel([cert(STUCK, "failed"), cert(STALE, "failed", "2020-01-01T00:00:00Z"), cert(LIVE, null)])

    expect(screen.getAllByRole("button", { name: new RegExp(`^${retryText}`) })).toHaveLength(1)
    expect(screen.getByRole("button", { name: retryName(STUCK) })).toHaveTextContent(t("admin.users.certs.retryRevoke"))
    expect(screen.queryByRole("button", { name: retryName(STALE) })).toBeNull()
    // The active row keeps its plain Revoke.
    expect(screen.getAllByRole("button", { name: revokeRe })).toHaveLength(1)
  })

  it("a failed row has no checkbox, so it cannot join the batch selection", () => {
    renderPanel([cert(STUCK, "failed"), cert(LIVE, null)])

    expect(screen.queryByRole("checkbox", { name: STUCK })).toBeNull()
    expect(screen.getByRole("checkbox", { name: LIVE })).toBeTruthy()
  })

  it("Retry posts revokeCert for its serial to the identities action", async () => {
    renderPanel([cert(STUCK, "failed")])

    await userEvent.click(screen.getByRole("button", { name: retryName(STUCK) }))

    expect(identitiesAction).toHaveBeenCalledTimes(1)
    const [{ request }] = identitiesAction.mock.calls[0] as unknown as [{ request: Request }]
    const form = await request.formData()
    expect(form.get("intent")).toBe("revokeCert")
    expect(form.get("serialNumber")).toBe(STUCK)
  })

  it("a Retry the CA refuses again says it will be retried", async () => {
    identitiesAction.mockResolvedValueOnce({
      error: "Revocation failed (vault 503); it will be retried",
      retrying: true,
    } as never)
    renderPanel([cert(STUCK, "failed")])

    await userEvent.click(screen.getByRole("button", { name: retryName(STUCK) }))

    expect(await screen.findByText(t("admin.users.certs.revokeFailedRetrying"))).toBeTruthy()
  })

  it("any other error is shown as the action words it, with no promise of a retry", async () => {
    identitiesAction.mockResolvedValueOnce({ error: "Certificate not found or already revoked" } as never)
    renderPanel([cert(STUCK, "failed")])

    await userEvent.click(screen.getByRole("button", { name: retryName(STUCK) }))

    expect(await screen.findByText("Certificate not found or already revoked")).toBeTruthy()
    expect(screen.queryByText(t("admin.users.certs.revokeFailedRetrying"))).toBeNull()
  })

  it("a Revoke the CA refuses still says it will be retried after the row turns pending", async () => {
    identitiesAction.mockResolvedValueOnce({
      error: "Revocation failed (vault 503); it will be retried",
      retrying: true,
    })
    renderPanel([cert(LIVE, null)])

    await userEvent.click(screen.getByRole("button", { name: revokeRe }))

    expect(await screen.findByText(t("admin.users.certs.revokeFailedRetrying"))).toBeTruthy()
    expect(screen.getByText(t("admin.users.certs.pending"))).toBeTruthy()
  })

  it("a Revoke answered after the panel closed still toasts its answer", async () => {
    let release: () => void = () => {}
    identitiesAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ error: "Revocation failed (vault 503); it will be retried", retrying: true })
        }),
    )
    renderPanel([cert(LIVE, null)])

    await userEvent.click(screen.getByRole("button", { name: revokeRe }))
    await userEvent.click(screen.getByRole("button", { name: "close panel" }))
    expect(screen.queryByRole("button", { name: revokeRe })).toBeNull()
    release()

    expect(await screen.findByText(t("admin.users.certs.revokeFailedRetrying"))).toBeTruthy()
  })
})
