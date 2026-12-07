import { describe, expect, it } from "vitest"
import { render, screen, within } from "@testing-library/react"
import { BulkRevokeDialog } from "./RevokeDialogs"
import { t as tt } from "~/test/test-utils"

const t = (key: string, opts?: Record<string, unknown>) => tt(key, undefined, opts)

const dialog = (certCount: number) => (
  <BulkRevokeDialog kind="certs" userCount={0} certCount={certCount} onConfirm={() => {}} onClose={() => {}} t={t} />
)

describe("BulkRevokeDialog with nothing left to revoke", () => {
  it("announces it through a live region that was already mounted", async () => {
    const { rerender } = render(dialog(2))
    const region = await screen.findByRole("status")
    expect(region).not.toHaveTextContent(t("admin.users.certs.noneLeftToRevoke"))
    rerender(dialog(0))
    expect(screen.getByRole("status")).toBe(region)
    expect(region).toHaveTextContent(t("admin.users.certs.noneLeftToRevoke"))
  })

  it("says the sentence once, inside the status region", async () => {
    render(dialog(0))
    const region = await screen.findByRole("status")
    const sentences = within(screen.getByRole("dialog")).getAllByText(t("admin.users.certs.noneLeftToRevoke"))
    expect(sentences).toHaveLength(1)
    expect(region).toContainElement(sentences[0])
  })

  it("has one control named Close, not two", async () => {
    render(dialog(0))
    await screen.findByRole("status")
    expect(screen.getAllByRole("button", { name: t("common.close") })).toHaveLength(1)
  })
})
