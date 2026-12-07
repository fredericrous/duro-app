import type { TFunction } from "i18next"
import { describe, it, expect } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { Table } from "@greenharness/greenrack-ui/table"
import { useReactTable, getCoreRowModel, getSortedRowModel } from "@tanstack/react-table"
import { IdentityHeaderRows } from "./IdentitiesTable"
import { buildIdentityColumns } from "./IdentityColumns"

const t = ((key: string) => key) as unknown as TFunction

function Harness() {
  const table = useReactTable({
    data: [],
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
  it("is a focusable button that sorts and announces its state", () => {
    render(<Harness />)
    const btn = screen.getByRole("button", { name: /admin\.cols\.displayName/ })
    btn.focus()
    expect(document.activeElement).toBe(btn)
    fireEvent.click(btn)
    const first = screen.getByRole("button", { name: /admin\.cols\.sorted(Asc|Desc)/ })
    const firstName = first.textContent
    fireEvent.click(first)
    const second = screen.getByRole("button", { name: /admin\.cols\.sorted(Asc|Desc)/ })
    expect(second.textContent).not.toBe(firstName)
  })
})
