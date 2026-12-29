// Split out of app/slices/identities/admin.identities.route.tsx, which opts out of the React
// Compiler: TanStack Table hands back a mutable table that compiled
// memoization leaves stale. Keep this module opted out with it.
"use no memo"

import type { TFunction } from "i18next"
import { useMemo, type ReactNode } from "react"
import { flexRender } from "@tanstack/react-table"
import { css, html } from "react-strict-dom"
import { spacing } from "@greenharness/greenrack-tokens/tokens/spacing.css"
import { Combobox, LinkButton, Toggle, ToggleGroup, VisuallyHidden } from "@greenharness/greenrack-ui"
import { Table } from "@greenharness/greenrack-ui/table"
import { CardSection } from "~/shared/components/CardSection/CardSection"
import { enumLabel } from "~/shared/enum-labels"
import type { Identity } from "./identities"
import { ActionCell } from "./ActionCell"
import type { RevokeTarget } from "./UserColumns"
import { facetFromParam, type useIdentitiesTable, type IdentityFacet } from "./useIdentitiesTable"

const styles = css.create({
  filterRow: {
    display: "flex",
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: spacing.sm,
    paddingBottom: spacing.sm,
  },
  sortHeader: {
    display: "inline-flex",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    cursor: "pointer",
    userSelect: "none",
    // A real button: reset its chrome so it reads as the header text.
    backgroundColor: "transparent",
    borderWidth: 0,
    padding: 0,
    color: "inherit",
    font: "inherit",
  },
})

type Translate = TFunction

// Row actions: human users get the cert/revoke controls (reusing ActionCell);
// non-user principals (group/service_account/device) are view-only and link to
// their governance detail.
function IdentityActions({
  identity,
  certPanelUserId,
  onRevoke,
  onViewCerts,
  t,
}: {
  identity: Identity
  certPanelUserId: string | null
  onRevoke: (user: RevokeTarget) => void
  onViewCerts: (userId: string) => void
  t: Translate
}) {
  if (identity.type !== "user") {
    if (!identity.principalId) return null
    return (
      <LinkButton href={`/admin/principals/${identity.principalId}`} variant="secondary" size="small">
        {t("admin.identities.view")}
      </LinkButton>
    )
  }
  if (!identity.uid) return null
  return (
    <ActionCell
      row={{
        id: identity.uid,
        displayName: identity.displayName,
        email: identity.email ?? "",
        creationDate: identity.creationDate ?? "",
        certs: identity.certs,
        isSystem: identity.isSystem,
        hasActiveCerts: identity.hasActiveCerts,
        activeCertCount: identity.activeCertCount,
      }}
      certPanelUserId={certPanelUserId}
      onRevoke={onRevoke}
      onViewCerts={onViewCerts}
      t={t}
    />
  )
}

function FacetFilters({
  identities,
  facet,
  applyFacet,
  setNameFilter,
  t,
}: {
  identities: Identity[]
  facet: IdentityFacet
  applyFacet: (next: IdentityFacet) => void
  setNameFilter: (value: string | null) => void
  t: Translate
}) {
  // Type facet drives the `type` column filter. Counts per type for the chips.
  const typeCounts = useMemo(() => {
    const c: Record<string, number> = { all: identities.length }
    for (const i of identities) c[i.type] = (c[i.type] ?? 0) + 1
    return c
  }, [identities])

  const facetChips: Array<{ value: IdentityFacet; label: string }> = [
    { value: "all", label: t("admin.identities.facet.all") },
    { value: "user", label: enumLabel(t, "principalType", "user") },
    { value: "group", label: enumLabel(t, "principalType", "group") },
    { value: "service_account", label: enumLabel(t, "principalType", "service_account") },
    { value: "device", label: enumLabel(t, "principalType", "device") },
  ]

  return (
    <html.div style={styles.filterRow}>
      <ToggleGroup size="small" value={[facet]} onValueChange={(v) => applyFacet(facetFromParam(v[0] ?? null))}>
        {facetChips.map((chip) => {
          const count = typeCounts[chip.value] ?? 0
          if (chip.value !== "all" && count === 0) return null
          return (
            <Toggle key={chip.value} value={chip.value}>
              {chip.label} · {count}
            </Toggle>
          )
        })}
      </ToggleGroup>
      <Combobox.Root onValueChange={setNameFilter} onInputChange={setNameFilter}>
        <Combobox.Input placeholder={t("admin.principals.filterByName")} />
        <Combobox.Popup>
          {identities.map((i) => (
            <Combobox.Item key={i.key} value={i.displayName}>
              {i.displayName}
            </Combobox.Item>
          ))}
          <Combobox.Empty>{t("admin.principals.noResults")}</Combobox.Empty>
        </Combobox.Popup>
      </Combobox.Root>
    </html.div>
  )
}

type IdentityTable = ReturnType<typeof useIdentitiesTable>["table"]

type IdentityHeader = ReturnType<IdentityTable["getHeaderGroups"]>[number]["headers"][number]

// holds-until: Table.HeaderCell takes aria-sort (greenrack 7.11 lacks it).
// A button, so Tab reaches it and Enter/Space sort. HeaderCell takes no
// aria-sort, so the sort state is hidden text in the button's name.
function SortHeaderButton({ header, t }: { header: IdentityHeader; t: TFunction }) {
  const sorted = header.column.getIsSorted()
  return (
    <html.button type="button" style={styles.sortHeader} onClick={header.column.getToggleSortingHandler()}>
      {flexRender(header.column.columnDef.header, header.getContext())}
      <Table.SortIndicator column={header.column} />
      {sorted ? (
        <VisuallyHidden>{sorted === "asc" ? t("admin.cols.sortedAsc") : t("admin.cols.sortedDesc")}</VisuallyHidden>
      ) : null}
    </html.button>
  )
}

/** The table's header rows: one row per header group, a cell per column. */
export function IdentityHeaderRows({ table, t }: { table: IdentityTable; t: TFunction }) {
  return (
    <>
      {table.getHeaderGroups().map((headerGroup) => (
        <Table.Row key={headerGroup.id}>
          {headerGroup.headers.map((header) => {
            const isActions = header.column.columnDef.id === "actions"
            return (
              <Table.HeaderCell
                key={header.id}
                // The select column's header is a checkbox, so it has no
                // text: name it, or stack mode shows an unlabelled cell.
                label={
                  typeof header.column.columnDef.header === "string"
                    ? header.column.columnDef.header
                    : header.column.id === "select"
                      ? t("admin.users.cols.select")
                      : ""
                }
                width={isActions ? "max-content" : header.column.id === "select" ? "controlLg" : undefined}
              >
                {header.isPlaceholder ? null : header.column.getCanSort() ? (
                  <SortHeaderButton header={header} t={t} />
                ) : (
                  flexRender(header.column.columnDef.header, header.getContext())
                )}
              </Table.HeaderCell>
            )
          })}
        </Table.Row>
      ))}
    </>
  )
}

export function IdentitiesTable({
  identities,
  tableState,
  sectionTitle,
  certPanelUserId,
  onRevoke,
  onViewCerts,
  t,
}: {
  identities: Identity[]
  tableState: ReturnType<typeof useIdentitiesTable>
  sectionTitle: ReactNode
  certPanelUserId: string | null
  onRevoke: (user: RevokeTarget) => void
  onViewCerts: (userId: string) => void
  t: Translate
}) {
  const { table, sorting, setSorting, facet, applyFacet, setNameFilter } = tableState
  return (
    <CardSection
      title={
        <>
          {sectionTitle} ({identities.length})
        </>
      }
      action={
        <LinkButton href="/admin/group-mappings" variant="secondary" size="small">
          {t("admin.nav.groupMappings", "Group Mappings")}
        </LinkButton>
      }
    >
      <FacetFilters identities={identities} facet={facet} applyFacet={applyFacet} setNameFilter={setNameFilter} t={t} />
      <Table.Root
        sortChip={
          <Table.SortChip
            options={table
              .getAllColumns()
              .filter((c) => c.getCanSort())
              .map((c) => ({
                id: c.id,
                label: typeof c.columnDef.header === "string" ? c.columnDef.header : c.id,
              }))}
            value={sorting[0] ? { id: sorting[0].id, desc: sorting[0].desc } : null}
            onChange={(next) => setSorting(next ? [{ id: next.id, desc: next.desc }] : [])}
          />
        }
        pagination={<Table.Pagination table={table} />}
      >
        <Table.Header>
          <IdentityHeaderRows table={table} t={t} />
        </Table.Header>
        <Table.Body>
          {table.getRowModel().rows.map((row) => (
            <Table.Row key={row.id}>
              {row.getVisibleCells().map((cell) => {
                const isActions = cell.column.id === "actions"
                return (
                  <Table.Cell key={cell.id} isActions={isActions}>
                    {isActions ? (
                      <IdentityActions
                        identity={row.original}
                        certPanelUserId={certPanelUserId}
                        onRevoke={onRevoke}
                        onViewCerts={onViewCerts}
                        t={t}
                      />
                    ) : (
                      flexRender(cell.column.columnDef.cell, cell.getContext())
                    )}
                  </Table.Cell>
                )
              })}
            </Table.Row>
          ))}
        </Table.Body>
      </Table.Root>
    </CardSection>
  )
}
