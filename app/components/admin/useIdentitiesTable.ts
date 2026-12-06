import { useEffect, useMemo, useState } from "react"
import { useSearchParams } from "react-router"
import {
  useReactTable,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  getFilteredRowModel,
  type SortingState,
  type ColumnFiltersState,
} from "@tanstack/react-table"
import type { Identity, IdentityType } from "~/lib/identities"
import { buildIdentityColumns } from "./IdentityColumns"

export type IdentityFacet = "all" | IdentityType

type Translate = (key: string, opts?: Record<string, unknown>) => string

// The type facet lives in the URL (?type=user|group|…) so it's bookmarkable
// and shareable, and survives reloads. Derive it (source of truth = the URL).
export function facetFromParam(param: string | null): IdentityFacet {
  return param === "user" || param === "group" || param === "service_account" || param === "device" ? param : "all"
}

export function useIdentitiesTable(identities: Identity[], t: Translate) {
  const [searchParams, setSearchParams] = useSearchParams()
  const facet = facetFromParam(searchParams.get("type"))
  const columns = useMemo(() => buildIdentityColumns(t), [t])

  const [sorting, setSorting] = useState<SortingState>([])
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>(() =>
    facet === "all" ? [] : [{ id: "type", value: facet }],
  )
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 })
  const [rowSelection, setRowSelection] = useState<Record<string, boolean>>({})
  // The URL is the source of the type facet: when it changes (also by Back or
  // Forward), the table's type filter follows it and the selection is cleared.
  useEffect(() => {
    setRowSelection({})
    setColumnFilters((prev) => [
      ...prev.filter((f) => f.id !== "type"),
      ...(facet === "all" ? [] : [{ id: "type", value: facet }]),
    ])
  }, [facet])

  const table = useReactTable({
    data: identities,
    columns,
    state: { sorting, columnFilters, pagination, rowSelection },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onPaginationChange: setPagination,
    onRowSelectionChange: setRowSelection,
    // Key the selection by the row's stable key, not its position: a sort, a
    // facet or a page change would otherwise select other people's rows.
    getRowId: (row) => row.key,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    // Only human users with active certs can be bulk-selected for cert revoke.
    enableRowSelection: (row) => row.original.type === "user" && row.original.hasActiveCerts && !row.original.isSystem,
  })

  const selectedUserIds = table
    .getSelectedRowModel()
    .rows.map((row) => row.original.uid)
    .filter((u): u is string => Boolean(u))

  const applyFacet = (next: IdentityFacet) => {
    setRowSelection({})
    const sp = new URLSearchParams(searchParams)
    if (next === "all") sp.delete("type")
    else sp.set("type", next)
    setSearchParams(sp, { replace: true })
    table.getColumn("type")?.setFilterValue(next === "all" ? undefined : next)
  }

  const setNameFilter = (value: string | null) => {
    setRowSelection({})
    table.getColumn("displayName")?.setFilterValue(value || undefined)
  }

  return { table, sorting, setSorting, facet, applyFacet, setNameFilter, selectedUserIds }
}
