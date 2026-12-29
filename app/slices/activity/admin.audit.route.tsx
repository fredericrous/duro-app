import { useMemo, useState } from "react"
import { useSearchParams } from "react-router"
import { useTranslation } from "react-i18next"
import { useDisplayFormat } from "~/shared/hooks/useDisplayFormat"
import { enumLabel } from "~/shared/enum-labels"
import { Effect } from "effect"
import type { Route } from "./+types/admin.audit.route"
import { runEffect } from "~/runtime.server"
import { requireAdmin } from "~/shared/admin-guard.server"
import { AuditService } from "~/shared/governance/AuditService.server"
import { enrichAuditEvents, loadAuditNameMaps, type AuditEventWithNames } from "~/shared/governance/audit-naming"
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  createColumnHelper,
  type SortingState,
} from "@tanstack/react-table"
import { css, html } from "react-strict-dom"
import { spacing } from "@greenharness/greenrack-tokens/tokens/spacing.css"
import { Badge, Button, Combobox, EmptyState, Inline, Input, Stack, Text } from "@greenharness/greenrack-ui"
import { Table } from "@greenharness/greenrack-ui/table"
import { CardSection } from "~/shared/components/CardSection/CardSection"
import { HelpPopover } from "~/shared/components/HelpPopover/HelpPopover"
import type { TranslateFn } from "~/shared/translate"

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request)
  const url = new URL(request.url)
  const eventType = url.searchParams.get("eventType") || undefined
  const actorId = url.searchParams.get("actorId") || undefined
  const targetType = url.searchParams.get("targetType") || undefined
  const targetId = url.searchParams.get("targetId") || undefined
  const applicationId = url.searchParams.get("applicationId") || undefined
  const source = url.searchParams.get("source") || undefined
  const page = parseInt(url.searchParams.get("page") || "0", 10)
  const pageSize = 50

  const { events, error } = await runEffect(
    Effect.gen(function* () {
      const svc = yield* AuditService

      const raw = yield* svc.query({
        eventType,
        actorId,
        targetType,
        targetId,
        applicationId,
        limit: source ? pageSize * 5 : pageSize,
        offset: source ? 0 : page * pageSize,
      })
      const maps = yield* loadAuditNameMaps
      const sanitized = enrichAuditEvents(maps, raw)

      if (!source) return sanitized

      return sanitized
        .filter((e) => {
          const meta = (e.metadata ?? {}) as Record<string, unknown>
          return meta.source === source
        })
        .slice(0, pageSize)
    }).pipe(
      Effect.map((events) => ({ events, error: undefined as string | undefined })),
      Effect.catchAll((e) =>
        Effect.succeed({
          events: [] as AuditEventWithNames[],
          error: e instanceof Error ? e.message : String(e),
        }),
      ),
    ),
  )

  return { events, page, pageSize, source, error }
}

const columnHelper = createColumnHelper<AuditEventWithNames>()

function buildColumns(t: TranslateFn, formatDateTime: (value: string) => string) {
  return [
    columnHelper.accessor("eventType", {
      header: t("admin.cols.eventType"),
      enableSorting: true,
      cell: ({ getValue }) => <Badge>{enumLabel(t, "eventType", getValue())}</Badge>,
    }),
    columnHelper.accessor("actorId", {
      header: t("admin.cols.actor"),
      cell: ({ row }) => row.original.actorName ?? row.original.actorId ?? "\u2014",
    }),
    columnHelper.accessor("targetType", {
      header: t("admin.cols.targetType"),
      cell: ({ getValue }) => getValue() ?? "\u2014",
    }),
    columnHelper.accessor("targetId", {
      header: t("admin.cols.target"),
      cell: ({ row }) => {
        // Prefer the resolved target name; fall back to the (truncated) id for
        // target types we can't name (grant, invitation, access_request, \u2026).
        const name = row.original.targetName
        if (name) return name
        const v = row.original.targetId
        if (!v) return "\u2014"
        return v.length > 16 ? v.slice(0, 16) + "..." : v
      },
    }),
    columnHelper.accessor("applicationId", {
      header: t("admin.cols.application"),
      cell: ({ row }) => row.original.applicationName ?? "\u2014",
    }),
    columnHelper.accessor("ipAddress", {
      header: t("admin.cols.ipAddress"),
      cell: ({ getValue }) => getValue() ?? "\u2014",
    }),
    columnHelper.accessor("createdAt", {
      header: t("admin.cols.timestamp"),
      enableSorting: true,
      cell: ({ getValue }) => formatDateTime(getValue()),
    }),
  ]
}

export default function AdminAuditPage({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation()
  const { formatDateTime } = useDisplayFormat()
  const { events, page, pageSize, error } = loaderData as Awaited<ReturnType<typeof loader>>
  const [searchParams, setSearchParams] = useSearchParams()
  const [sorting, setSorting] = useState<SortingState>([])
  const columns = useMemo(() => buildColumns(t, formatDateTime), [t, formatDateTime])

  const table = useReactTable({
    data: events,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  })

  const currentEventType = searchParams.get("eventType") || ""
  const currentActor = searchParams.get("actorId") || ""
  const currentTargetType = searchParams.get("targetType") || ""
  const currentTargetId = searchParams.get("targetId") || ""

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(searchParams)
    if (value) {
      next.set(key, value)
    } else {
      next.delete(key)
    }
    next.set("page", "0")
    setSearchParams(next)
  }

  const clearFilters = () => {
    const next = new URLSearchParams(searchParams)
    next.delete("eventType")
    next.delete("actorId")
    next.delete("targetType")
    next.delete("targetId")
    next.delete("applicationId")
    next.set("page", "0")
    setSearchParams(next)
  }

  const goToPage = (newPage: number) => {
    const next = new URLSearchParams(searchParams)
    next.set("page", String(newPage))
    setSearchParams(next)
  }

  // Derive unique values for filter comboboxes from the current page's events
  const uniqueEventTypes = useMemo(() => [...new Set(events.map((e) => e.eventType))].sort(), [events])
  const uniqueActors = useMemo(
    () => [...new Set(events.map((e) => e.actorId).filter((v): v is string => Boolean(v)))].sort(),
    [events],
  )
  const uniqueTargetTypes = useMemo(
    () => [...new Set(events.map((e) => e.targetType).filter((v): v is string => Boolean(v)))].sort(),
    [events],
  )

  const hasActiveFilters =
    Boolean(currentEventType) || Boolean(currentActor) || Boolean(currentTargetType) || Boolean(currentTargetId)

  return (
    <Stack gap="md">
      {error && <Text color="error">{t("admin.audit.loadFailed", { error })}</Text>}
      <CardSection
        title={
          <>
            {t("admin.audit.title")}
            <HelpPopover termKey="glossary.audit" />
          </>
        }
      >
        <html.div style={styles.filterBar}>
          <Inline gap="sm">
            <Combobox.Root
              value={currentEventType}
              onValueChange={(v) => setParam("eventType", v)}
              onInputChange={(v) => setParam("eventType", v)}
            >
              <Combobox.Input placeholder={t("admin.audit.filterPlaceholder")} />
              <Combobox.Popup>
                {uniqueEventTypes.map((et) => (
                  <Combobox.Item key={et} value={et}>
                    {et}
                  </Combobox.Item>
                ))}
                <Combobox.Empty>{t("admin.principals.noResults")}</Combobox.Empty>
              </Combobox.Popup>
            </Combobox.Root>
            <Combobox.Root
              value={currentActor}
              onValueChange={(v) => setParam("actorId", v)}
              onInputChange={(v) => setParam("actorId", v)}
            >
              <Combobox.Input placeholder={t("admin.audit.filterByActor")} />
              <Combobox.Popup>
                {uniqueActors.map((a) => (
                  <Combobox.Item key={a} value={a}>
                    {a}
                  </Combobox.Item>
                ))}
                <Combobox.Empty>{t("admin.principals.noResults")}</Combobox.Empty>
              </Combobox.Popup>
            </Combobox.Root>
            <Combobox.Root
              value={currentTargetType}
              onValueChange={(v) => setParam("targetType", v)}
              onInputChange={(v) => setParam("targetType", v)}
            >
              <Combobox.Input placeholder={t("admin.cols.targetType")} />
              <Combobox.Popup>
                {uniqueTargetTypes.map((tt) => (
                  <Combobox.Item key={tt} value={tt}>
                    {tt}
                  </Combobox.Item>
                ))}
                <Combobox.Empty>{t("admin.principals.noResults")}</Combobox.Empty>
              </Combobox.Popup>
            </Combobox.Root>
            <TargetIdFilter currentValue={currentTargetId} onCommit={(v) => setParam("targetId", v)} />
            {hasActiveFilters && (
              <Button variant="secondary" size="small" onClick={clearFilters}>
                {t("admin.audit.clearFilters")}
              </Button>
            )}
          </Inline>
        </html.div>

        {events.length === 0 ? (
          <EmptyState message={t("admin.empty.audit")} />
        ) : (
          <Table.Root
            sortChip={
              <Table.SortChip
                options={table
                  .getAllColumns()
                  .filter((c) => c.getCanSort())
                  .map((c) => ({ id: c.id, label: String(c.columnDef.header ?? c.id) }))}
                value={sorting[0] ? { id: sorting[0].id, desc: sorting[0].desc } : null}
                onChange={(next) => setSorting(next ? [{ id: next.id, desc: next.desc }] : [])}
              />
            }
          >
            <Table.Header>
              {table.getHeaderGroups().map((headerGroup) => (
                <Table.Row key={headerGroup.id}>
                  {headerGroup.headers.map((header) => (
                    <Table.HeaderCell key={header.id} label={String(header.column.columnDef.header ?? "")}>
                      {header.isPlaceholder ? null : header.column.getCanSort() ? (
                        <html.span style={styles.sortHeader} onClick={header.column.getToggleSortingHandler()}>
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          <Table.SortIndicator column={header.column} />
                        </html.span>
                      ) : (
                        flexRender(header.column.columnDef.header, header.getContext())
                      )}
                    </Table.HeaderCell>
                  ))}
                </Table.Row>
              ))}
            </Table.Header>
            <Table.Body>
              {table.getRowModel().rows.map((row) => (
                <Table.Row key={row.id}>
                  {row.getVisibleCells().map((cell) => (
                    <Table.Cell key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</Table.Cell>
                  ))}
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        )}

        {events.length > 0 && (
          <html.div style={styles.pagination}>
            <Inline gap="sm">
              <Button variant="secondary" size="small" disabled={page === 0} onClick={() => goToPage(page - 1)}>
                {t("admin.audit.previous")}
              </Button>
              <Text color="muted">{t("admin.audit.page", { page: page + 1 })}</Text>
              <Button
                variant="secondary"
                size="small"
                disabled={events.length < pageSize}
                onClick={() => goToPage(page + 1)}
              >
                {t("admin.audit.next")}
              </Button>
            </Inline>
          </html.div>
        )}
      </CardSection>
    </Stack>
  )
}

/**
 * Target-id filter is a free-text input — Input's onBlur signature doesn't
 * receive the event, and the design system has no onKeyDown affordance, so we
 * keep a local string and call onCommit when the input loses focus.
 */
function TargetIdFilter({
  currentValue,
  onCommit,
}: {
  currentValue: string
  onCommit: (value: string | null) => void
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(currentValue)
  return (
    <Input
      placeholder={t("admin.audit.filterByTarget")}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== currentValue) onCommit(draft.trim() || null)
      }}
    />
  )
}

const styles = css.create({
  filterBar: {
    paddingBottom: spacing.sm,
  },
  sortHeader: {
    display: "inline-flex",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    cursor: "pointer",
    userSelect: "none",
  },
  pagination: {
    paddingTop: spacing.sm,
    display: "flex",
    justifyContent: "center",
  },
})
