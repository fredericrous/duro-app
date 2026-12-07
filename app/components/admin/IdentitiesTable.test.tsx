import type { TFunction } from "i18next"
import { describe, it, expect } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { Table } from "@greenharness/greenrack-ui/table"
import { useReactTable, getCoreRowModel, getSortedRowModel } from "@tanstack/react-table"
import { createI18nInstance } from "~/lib/i18n.server"
import type { Identity } from "~/lib/identities"
import { IdentityHeaderRows } from "./IdentitiesTable"
import { buildIdentityColumns } from "./IdentityColumns"

const i18n = await createI18nInstance("en")
const t = i18n.getFixedT("en") as TFunction

const identity = (displayName: string) => ({ key: displayName, displayName, type: "group" }) as unknown as Identity

function Harness() {
  const table = useReactTable({
    data: [identity("Alpha"), identity("Beta")],
    columns: buildIdentityColumns(t),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })
  return (
    <Table.Root>
      <Table.Header>
        <IdentityHeaderRows table={table} t={t} />
      </Table.Header>
    </Table.Root>
  )
}

describe("identities sort header", () => {
  it("is a focusable button; each click flips the announced direction", () => {
    render(<Harness />)
    const name = t("admin.cols.displayName")
    const btn = screen.getByRole("button", { name: new RegExp(name) })
    btn.focus()
    expect(document.activeElement).toBe(btn)
    fireEvent.click(btn)
    const first = screen.getByRole("button", { name: new RegExp(name) }).textContent ?? ""
    fireEvent.click(btn)
    const second = screen.getByRole("button", { name: new RegExp(name) }).textContent ?? ""
    const asc = t("admin.cols.sortedAsc")
    const desc = t("admin.cols.sortedDesc")
    expect([first.includes(asc), second.includes(desc)]).toEqual([true, true])
  })
})
