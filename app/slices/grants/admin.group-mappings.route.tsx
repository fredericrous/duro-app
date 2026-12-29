import { useMemo, useState } from "react"
import { useFetcher } from "react-router"
import { useTranslation } from "react-i18next"
import { Effect } from "effect"
import type { Route } from "./+types/admin.group-mappings.route"
import { runEffect } from "~/runtime.server"
import { requireAdmin, requireAdminAction } from "~/shared/admin-guard.server"
import { GroupMappingRepo, type GroupMappingWithNames } from "./GroupMappingRepo.server"
import { ApplicationRepo } from "~/shared/governance/ApplicationRepo.server"
import { PrincipalRepo } from "~/shared/governance/PrincipalRepo.server"
import { RbacRepo } from "~/shared/governance/RbacRepo.server"
import type { Application, Principal, Role } from "~/shared/governance/types"
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getPaginationRowModel,
  flexRender,
  createColumnHelper,
  type SortingState,
} from "@tanstack/react-table"
import { css, html } from "react-strict-dom"
import {
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Input,
  Select,
  Stack,
} from "@greenharness/greenrack-ui"
import { Table } from "@greenharness/greenrack-ui/table"
import { useFetcherToast } from "~/shared/useFetcherToast"
import { CardSection } from "~/shared/components/CardSection/CardSection"
import { HelpPopover } from "~/shared/components/HelpPopover/HelpPopover"
import { spacing } from "@greenharness/greenrack-tokens/tokens/spacing.css"
import type { TranslateFn } from "~/shared/translate"

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request)
  const [mappings, applications, principals] = await Promise.all([
    runEffect(
      Effect.gen(function* () {
        const repo = yield* GroupMappingRepo
        return yield* repo.list()
      }).pipe(Effect.orDie),
    ),
    runEffect(
      Effect.gen(function* () {
        const repo = yield* ApplicationRepo
        return yield* repo.list()
      }).pipe(Effect.orDie),
    ),
    runEffect(
      Effect.gen(function* () {
        const repo = yield* PrincipalRepo
        return yield* repo.list()
      }).pipe(Effect.orDie),
    ),
  ])

  // Load roles for each application
  const rolesByApp: Record<string, Role[]> = {}
  for (const app of applications) {
    rolesByApp[app.id] = await runEffect(
      Effect.gen(function* () {
        const repo = yield* RbacRepo
        return yield* repo.listRoles(app.id)
      }).pipe(Effect.orDie),
    )
  }

  const groups = principals.filter((p) => p.principalType === "group")

  return { mappings, applications, groups, rolesByApp }
}

export async function action({ request }: Route.ActionArgs) {
  await requireAdminAction(request)

  const formData = await request.formData()
  const intent = formData.get("intent") as string

  if (intent === "create") {
    const oidcGroupName = (formData.get("oidcGroupName") as string)?.trim()
    const mappingType = formData.get("mappingType") as string
    const principalGroupId = (formData.get("principalGroupId") as string) || undefined
    const roleId = (formData.get("roleId") as string) || undefined
    const applicationId = (formData.get("applicationId") as string) || undefined

    if (!oidcGroupName) {
      return { error: "OIDC group name is required" }
    }

    if (mappingType === "group" && !principalGroupId) {
      return { error: "Principal group is required" }
    }
    if (mappingType === "role" && (!roleId || !applicationId)) {
      return { error: "Application and role are required" }
    }

    await runEffect(
      Effect.gen(function* () {
        const repo = yield* GroupMappingRepo
        return yield* repo.create(
          mappingType === "group" ? { oidcGroupName, principalGroupId } : { oidcGroupName, roleId, applicationId },
        )
      }).pipe(Effect.orDie),
    )
    return { success: true }
  }

  if (intent === "delete") {
    const id = formData.get("id") as string
    if (!id) return { error: "Mapping ID is required" }

    await runEffect(
      Effect.gen(function* () {
        const repo = yield* GroupMappingRepo
        return yield* repo.remove(id)
      }).pipe(Effect.orDie),
    )
    return { success: true }
  }

  return { error: "Unknown intent" }
}

const columnHelper = createColumnHelper<GroupMappingWithNames>()

const buildColumns = (t: TranslateFn) => [
  columnHelper.accessor("oidcGroupName", {
    header: t("admin.groupMappings.cols.oidcGroup"),
    enableSorting: true,
  }),
  columnHelper.display({
    id: "type",
    header: t("admin.groupMappings.cols.type"),
    cell: ({ row }) =>
      row.original.principalGroupId ? (
        <Badge variant="info">{t("admin.groupMappings.typeGroup")}</Badge>
      ) : (
        <Badge variant="default">{t("admin.groupMappings.typeRole")}</Badge>
      ),
  }),
  columnHelper.display({
    id: "target",
    header: t("admin.groupMappings.cols.target"),
    cell: ({ row }) => {
      const m = row.original
      if (m.principalGroupId) {
        return m.principalGroupName ?? m.principalGroupId
      }
      const parts = [m.applicationName ?? m.applicationId, m.roleName ?? m.roleId].filter(Boolean)
      return parts.join(" / ")
    },
  }),
  columnHelper.accessor("createdAt", {
    header: t("admin.groupMappings.cols.created"),
    enableSorting: true,
    cell: ({ getValue }) => new Date(getValue()).toLocaleDateString(),
  }),
  columnHelper.display({
    id: "actions",
    header: "",
    cell: () => null, // rendered via DeleteCell
  }),
]

export default function AdminGroupMappingsPage({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation()
  const { mappings, applications, groups, rolesByApp } = loaderData
  const fetcher = useFetcher()
  useFetcherToast(fetcher, { successMessage: t("admin.groupMappings.created") })
  const columns = useMemo(() => buildColumns(t), [t])
  const [dialogOpen, setDialogOpen] = useState(false)
  const [sorting, setSorting] = useState<SortingState>([])
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 })
  const [mappingType, setMappingType] = useState("group")
  const [selectedAppId, setSelectedAppId] = useState("")

  const isCreating = fetcher.state !== "idle"

  const table = useReactTable({
    data: mappings,
    columns,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  })

  const rolesForSelectedApp = selectedAppId ? (rolesByApp[selectedAppId] ?? []) : []

  return (
    <Stack gap="md">
      <CardSection
        title={
          <>
            {t("admin.groupMappings.title", { count: mappings.length })}
            <HelpPopover termKey="glossary.groupMappings" />
          </>
        }
        action={
          <Button variant="primary" size="small" onClick={() => setDialogOpen(true)}>
            {t("admin.groupMappings.add")}
          </Button>
        }
      >
        {mappings.length === 0 ? (
          <EmptyState message={t("admin.groupMappings.empty")} />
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
            pagination={<Table.Pagination table={table} />}
          >
            <Table.Header>
              {table.getHeaderGroups().map((headerGroup) => (
                <Table.Row key={headerGroup.id}>
                  {headerGroup.headers.map((header) => (
                    <Table.HeaderCell
                      key={header.id}
                      label={String(header.column.columnDef.header ?? "")}
                      width={header.column.id === "actions" ? "max-content" : undefined}
                    >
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
                  {row.getVisibleCells().map((cell) => {
                    const isActions = cell.column.id === "actions"
                    return (
                      <Table.Cell key={cell.id} isActions={isActions}>
                        {isActions ? (
                          <DeleteCell mappingId={row.original.id} />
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
        )}
      </CardSection>

      <Dialog.Root open={dialogOpen} onOpenChange={setDialogOpen}>
        <Dialog.Portal>
          <Dialog.Header>
            <Dialog.Title>{t("admin.groupMappings.addDialogTitle")}</Dialog.Title>
            <Dialog.Close />
          </Dialog.Header>
          <Dialog.Body>
            <fetcher.Form method="post" onSubmit={() => setTimeout(() => setDialogOpen(false), 0)}>
              <html.input type="hidden" name="intent" value="create" />
              <html.input type="hidden" name="mappingType" value={mappingType} />
              <Stack gap="md">
                <Field.Root>
                  <Field.Label>{t("admin.groupMappings.oidcGroupName")}</Field.Label>
                  <Input name="oidcGroupName" placeholder={t("admin.groupMappings.oidcGroupPlaceholder")} required />
                  <Field.Description>{t("admin.groupMappings.oidcGroupDesc")}</Field.Description>
                </Field.Root>

                <Field.Root>
                  <Field.Label>{t("admin.groupMappings.mappingType")}</Field.Label>
                  <Select.Root
                    value={mappingType}
                    onValueChange={(v: string | null) => {
                      if (v) {
                        setMappingType(v)
                        setSelectedAppId("")
                      }
                    }}
                  >
                    <Select.Trigger aria-label={t("admin.groupMappings.mappingType")}>
                      <Select.Value />
                      <Select.Icon />
                    </Select.Trigger>
                    <Select.Popup>
                      <Select.Item value="group">
                        <Select.ItemText>{t("admin.groupMappings.principalGroup")}</Select.ItemText>
                      </Select.Item>
                      <Select.Item value="role">
                        <Select.ItemText>{t("admin.groupMappings.applicationRole")}</Select.ItemText>
                      </Select.Item>
                    </Select.Popup>
                  </Select.Root>
                </Field.Root>

                {mappingType === "group" && (
                  <Field.Root>
                    <Field.Label>{t("admin.groupMappings.principalGroup")}</Field.Label>
                    <Select.Root name="principalGroupId">
                      <Select.Trigger aria-label={t("admin.groupMappings.principalGroup")}>
                        <Select.Value placeholder={t("admin.groupMappings.selectGroup")} />
                        <Select.Icon />
                      </Select.Trigger>
                      <Select.Popup>
                        {groups.map((g: Principal) => (
                          <Select.Item key={g.id} value={g.id}>
                            <Select.ItemText>{g.displayName}</Select.ItemText>
                          </Select.Item>
                        ))}
                      </Select.Popup>
                    </Select.Root>
                  </Field.Root>
                )}

                {mappingType === "role" && (
                  <>
                    <Field.Root>
                      <Field.Label>{t("admin.groupMappings.application")}</Field.Label>
                      <Select.Root
                        name="applicationId"
                        value={selectedAppId}
                        onValueChange={(v: string | null) => setSelectedAppId(v ?? "")}
                      >
                        <Select.Trigger aria-label={t("admin.groupMappings.application")}>
                          <Select.Value placeholder={t("admin.groupMappings.selectApplication")} />
                          <Select.Icon />
                        </Select.Trigger>
                        <Select.Popup>
                          {applications.map((app: Application) => (
                            <Select.Item key={app.id} value={app.id}>
                              <Select.ItemText>{app.displayName}</Select.ItemText>
                            </Select.Item>
                          ))}
                        </Select.Popup>
                      </Select.Root>
                    </Field.Root>

                    <Field.Root>
                      <Field.Label>{t("admin.groupMappings.role")}</Field.Label>
                      <Select.Root name="roleId">
                        <Select.Trigger aria-label={t("admin.groupMappings.role")}>
                          <Select.Value
                            placeholder={
                              selectedAppId
                                ? t("admin.groupMappings.selectRole")
                                : t("admin.groupMappings.selectAppFirst")
                            }
                          />
                          <Select.Icon />
                        </Select.Trigger>
                        <Select.Popup>
                          {rolesForSelectedApp.map((r: Role) => (
                            <Select.Item key={r.id} value={r.id}>
                              <Select.ItemText>{r.displayName}</Select.ItemText>
                            </Select.Item>
                          ))}
                        </Select.Popup>
                      </Select.Root>
                    </Field.Root>
                  </>
                )}

                <Button type="submit" variant="primary" disabled={isCreating}>
                  {isCreating ? t("admin.groupMappings.creating") : t("admin.groupMappings.add")}
                </Button>
              </Stack>
            </fetcher.Form>
          </Dialog.Body>
        </Dialog.Portal>
      </Dialog.Root>
    </Stack>
  )
}

function DeleteCell({ mappingId }: { mappingId: string }) {
  const { t } = useTranslation()
  const fetcher = useFetcher()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const isDeleting = fetcher.state !== "idle"
  useFetcherToast(fetcher, { successMessage: t("admin.groupMappings.deleted") })

  return (
    <>
      <Button type="button" variant="danger" size="small" disabled={isDeleting} onClick={() => setConfirmOpen(true)}>
        {isDeleting ? t("admin.groupMappings.deleting") : t("admin.groupMappings.delete")}
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("admin.groupMappings.confirmDeleteTitle")}
        confirmSlot={() => (
          <fetcher.Form method="post" onSubmit={() => setConfirmOpen(false)}>
            <html.input type="hidden" name="intent" value="delete" />
            <html.input type="hidden" name="id" value={mappingId} />
            <Button type="submit" variant="danger">
              {t("admin.groupMappings.delete")}
            </Button>
          </fetcher.Form>
        )}
      >
        {t("admin.groupMappings.confirmDeleteBody")}
      </ConfirmDialog>
    </>
  )
}

const styles = css.create({
  sortHeader: {
    display: "inline-flex",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    cursor: "pointer",
    userSelect: "none",
  },
})
