import { describe, expect, it } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { useRef, useState } from "react"
import { BulkRevokeDialog, RevokeUserDialog } from "./RevokeDialogs"
import type { BulkRevokeKind } from "./useCertPanel"
import { t as tt } from "~/test/test-utils"

const t = (key: string, opts?: Record<string, unknown>) => tt(key, undefined, opts)

const dialog = (certCount: number) => (
  <BulkRevokeDialog
    kind="certs"
    userCount={0}
    certCount={certCount}
    onConfirm={() => {}}
    onClose={() => {}}
    returnFocusRef={{ current: null }}
    t={t}
  />
)

// Echoes the key: greenrack's Dialog.Close is already named "Close" by default,
// so an English `t` cannot tell a passed label from a missing one.
const keyT = (key: string) => key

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

  it("offers Done, not Cancel", async () => {
    render(dialog(0))
    await screen.findByRole("status")
    expect(screen.getByRole("button", { name: t("common.done") })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: t("common.cancel") })).toBeNull()
  })
})

describe("revoke dialogs' header Close", () => {
  it("takes the bulk dialog's name from the catalog", async () => {
    render(
      <BulkRevokeDialog
        kind="certs"
        userCount={0}
        certCount={0}
        onConfirm={() => {}}
        onClose={() => {}}
        returnFocusRef={{ current: null }}
        t={keyT}
      />,
    )
    expect(await screen.findByRole("button", { name: "common.close" })).toBeInTheDocument()
  })

  it("takes the single-user dialog's name from the catalog", async () => {
    render(
      <RevokeUserDialog
        target={{ id: "alice", email: "alice@corp.com", displayName: "Alice" }}
        reason=""
        onReasonChange={() => {}}
        isRevoking={false}
        onConfirm={() => {}}
        onClose={() => {}}
        t={keyT}
      />,
    )
    expect(await screen.findByRole("button", { name: "common.close" })).toBeInTheDocument()
  })
})

// The page around the dialog: an opener, a focus target, and `kind` cleared on close.
function Page({ openKind }: { openKind: BulkRevokeKind }) {
  const [kind, setKind] = useState<BulkRevokeKind | null>(null)
  const [hasOpener, setHasOpener] = useState(true)
  const targetRef = useRef<HTMLHeadingElement>(null)
  return (
    <>
      <h2 ref={targetRef} tabIndex={-1}>
        target
      </h2>
      {hasOpener && <button onClick={() => setKind(openKind)}>opener</button>}
      <button onClick={() => setHasOpener(false)}>drop opener</button>
      <BulkRevokeDialog
        kind={kind}
        userCount={1}
        certCount={0}
        onConfirm={() => {}}
        onClose={() => setKind(null)}
        returnFocusRef={targetRef}
        t={t}
      />
    </>
  )
}

describe("BulkRevokeDialog focus after closing", () => {
  const openThenClose = async (openKind: BulkRevokeKind, { dropOpener }: { dropOpener: boolean }) => {
    render(<Page openKind={openKind} />)
    const opener = screen.getByRole("button", { name: "opener" })
    // A click alone moves no focus in jsdom; the Dialog records what holds it.
    opener.focus()
    fireEvent.click(opener)
    await screen.findByRole("dialog")
    // Behind the modal the page is hidden from the accessibility tree.
    if (dropOpener) fireEvent.click(screen.getByRole("button", { name: "drop opener", hidden: true }))
    const dismiss = openKind === "certs" ? t("common.done") : t("common.cancel")
    fireEvent.click(screen.getByRole("button", { name: dismiss }))
    // The exit runs on a timer; focus moves only once the dialog is gone.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    return { opener, target: screen.getByRole("heading", { name: "target" }) }
  }

  it("goes to the target when the opener is gone", async () => {
    const { target } = await openThenClose("certs", { dropOpener: true })
    await waitFor(() => expect(target).toHaveFocus())
  })

  it("stays on the opener when it is still there", async () => {
    const { opener } = await openThenClose("certs", { dropOpener: false })
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it("leaves the users dialog's focus alone", async () => {
    const { target } = await openThenClose("users", { dropOpener: true })
    expect(target).not.toHaveFocus()
    expect(document.body).toHaveFocus()
  })
})
