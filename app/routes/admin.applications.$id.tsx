import { useEffect, useMemo, useRef, useState } from "react"
import { Link, useFetcher, useSearchParams } from "react-router"
import { useTranslation } from "react-i18next"
import type { TFunction } from "i18next"
import { Effect } from "effect"
import type { Route } from "./+types/admin.applications.$id"
import { useFetcherToast } from "~/lib/useFetcherToast"
import { runEffect } from "~/lib/runtime.server"
import { requireAdmin, requireAdminAction } from "~/lib/admin-guard.server"
import { requirePrincipal } from "~/lib/governance/current-principal.server"
import { parseAdminApplicationMutation, handleAdminApplicationMutation } from "~/lib/mutations/admin-application.server"
import { ApplicationRepo } from "~/lib/governance/ApplicationRepo.server"
import { RbacRepo } from "~/lib/governance/RbacRepo.server"
import { GrantRepo } from "~/lib/governance/GrantRepo.server"
import { PrincipalRepo } from "~/lib/governance/PrincipalRepo.server"
import { AccessRequestRepo, type AccessRequestEnriched } from "~/lib/governance/AccessRequestRepo.server"
import { ConnectedSystemRepo } from "~/lib/governance/ConnectedSystemRepo.server"
import { ApprovalPolicyRepo } from "~/lib/governance/ApprovalPolicyRepo.server"
import type { Role, Entitlement, Resource, Grant, Principal, ApprovalPolicy, AccessMode } from "~/lib/governance/types"
import { useReactTable, getCoreRowModel, createColumnHelper } from "@tanstack/react-table"
import { css, html } from "react-strict-dom"
import { spacing } from "@greenharness/greenrack-tokens/tokens/spacing.css"
import {
  Badge,
  Button,
  Callout,
  Checkbox,
  Cluster,
  Dialog,
  EmptyState,
  Field,
  Heading,
  Icon,
  Input,
  Select,
  Stack,
  Tabs,
  Text,
  Tooltip,
  type ToastOptions,
} from "@greenharness/greenrack-ui"
import { Table } from "@greenharness/greenrack-ui/table"
import { CardSection } from "~/components/CardSection/CardSection"
import { AnimatedNumber } from "~/components/motion/AnimatedNumber"
import { AppOverview } from "~/components/AppOverview/AppOverview"
import { QuickGrantDialog } from "~/components/QuickGrantDialog/QuickGrantDialog"
import { ApprovalGates } from "~/components/ApprovalGates/ApprovalGates"

// ---------------------------------------------------------------------------
// Loader
// ---------------------------------------------------------------------------

export async function loader({ request, params }: Route.LoaderArgs) {
  // Parent /admin loader already runs the admin auth check, but a child loader
  // can still be hit independently (single-fetch `?_routes=`) — self-gate.
  await requireAdmin(request)

  const appId = params.id

  const data = await runEffect(
    Effect.gen(function* () {
      const appRepo = yield* ApplicationRepo
      const rbac = yield* RbacRepo
      const grantRepo = yield* GrantRepo
      const principalRepo = yield* PrincipalRepo
      const connectedSystems = yield* ConnectedSystemRepo
      const approvalPolicyRepo = yield* ApprovalPolicyRepo

      const requestRepo = yield* AccessRequestRepo

      const application = yield* appRepo.findById(appId)
      if (!application) return null

      const roles = yield* rbac.listRoles(appId)
      const entitlements = yield* rbac.listEntitlements(appId)
      const resources = yield* rbac.listResources(appId)
      const grants = yield* grantRepo.findActiveForApp(appId)
      const principals = yield* principalRepo.list()
      const pendingRequests = yield* requestRepo.listAllEnriched({ applicationId: appId, status: "pending" })
      const approvalPolicies = yield* approvalPolicyRepo.listByApplication(appId)
      const pluginSystem = yield* connectedSystems.findByApplicationAndType(appId, "plugin")
      const ldapProvisioned = pluginSystem !== null && pluginSystem.status === "active"

      const pluginInfo = pluginSystem?.pluginSlug
        ? { pluginSlug: pluginSystem.pluginSlug, pluginVersion: pluginSystem.pluginVersion ?? "?" }
        : null

      return {
        application,
        roles,
        entitlements,
        resources,
        grants,
        principals,
        pendingRequests,
        approvalPolicies,
        ldapProvisioned,
        pluginInfo,
      }
    }).pipe(Effect.orDie),
  )

  if (!data) {
    throw new Response("Application not found", { status: 404 })
  }

  return data
}

// ---------------------------------------------------------------------------
// Action
// ---------------------------------------------------------------------------

export async function action({ request, params }: Route.ActionArgs) {
  // Shared admin-action gate: admin authz + strict Origin (a mutation with a
  // missing Origin header is now denied, where the old inline check let it
  // through — see admin-guard.server.ts).
  const auth = await requireAdminAction(request)

  const actor = await runEffect(
    requirePrincipal(auth.sub!).pipe(
      Effect.catchTag("PrincipalNotFound", () => Effect.succeed(null)),
      Effect.orDie,
    ),
  )
  if (!actor) throw new Response("Principal not found for current session", { status: 403 })

  const parsed = parseAdminApplicationMutation(await request.formData())
  if ("error" in parsed) return parsed

  // CRUD intents propagate infra failures to the error boundary (orDie);
  // syncNow/createGrant already map their failures to result values inside.
  // A missing application is expected, not a defect: it answers 404.
  return await runEffect(
    handleAdminApplicationMutation(params.id, actor, parsed).pipe(
      Effect.catchTag("ApplicationNotFound", () => Effect.succeed(new Response("Not Found", { status: 404 }))),
      Effect.orDie,
    ),
  )
}

// ---------------------------------------------------------------------------
// Column definitions
// ---------------------------------------------------------------------------

const roleColumnHelper = createColumnHelper<Role>()
const buildRoleColumns = (t: TFunction) => [
  roleColumnHelper.accessor("slug", { header: t("admin.cols.slug") }),
  roleColumnHelper.accessor("displayName", { header: t("admin.cols.name") }),
  roleColumnHelper.accessor("description", {
    header: t("admin.cols.description"),
    cell: ({ getValue }) => getValue() ?? "\u2014",
  }),
  roleColumnHelper.accessor("maxDurationHours", {
    header: t("admin.cols.maxDuration"),
    cell: ({ getValue }) => {
      const v = getValue()
      return v != null ? `${v}h` : t("admin.applications.unlimited")
    },
  }),
]

const entitlementColumnHelper = createColumnHelper<Entitlement>()
const buildEntitlementColumns = (t: TFunction) => [
  entitlementColumnHelper.accessor("slug", { header: t("admin.cols.slug") }),
  entitlementColumnHelper.accessor("displayName", { header: t("admin.cols.name") }),
  entitlementColumnHelper.accessor("description", {
    header: t("admin.cols.description"),
    cell: ({ getValue }) => getValue() ?? "\u2014",
  }),
]

const resourceColumnHelper = createColumnHelper<Resource>()
const buildResourceColumns = (t: TFunction) => [
  resourceColumnHelper.accessor("displayName", { header: t("admin.cols.name") }),
  resourceColumnHelper.accessor("resourceType", { header: t("admin.cols.type") }),
  resourceColumnHelper.accessor("externalId", {
    header: t("admin.cols.externalId"),
    cell: ({ getValue }) => getValue() ?? "\u2014",
  }),
  resourceColumnHelper.accessor("path", {
    header: t("admin.cols.path"),
    cell: ({ getValue }) => getValue() ?? "\u2014",
  }),
]

interface GrantRow {
  id: string
  principalName: string
  roleName: string
  grantedBy: string
  reason: string | null
  expiresAt: string | null
  createdAt: string
}

const grantColumnHelper = createColumnHelper<GrantRow>()
const buildGrantColumns = (t: TFunction) => [
  grantColumnHelper.accessor("principalName", { header: t("admin.cols.principal") }),
  grantColumnHelper.accessor("roleName", { header: t("admin.cols.role") }),
  grantColumnHelper.accessor("grantedBy", { header: t("admin.cols.grantedBy") }),
  grantColumnHelper.accessor("reason", {
    header: t("admin.cols.reason"),
    cell: ({ getValue }) => getValue() ?? "\u2014",
  }),
  grantColumnHelper.accessor("createdAt", {
    header: t("admin.cols.grantedAt"),
    cell: ({ getValue }) => new Date(getValue()).toLocaleString(),
  }),
  grantColumnHelper.accessor("expiresAt", {
    header: t("admin.cols.expires"),
    cell: ({ getValue }) => {
      const v = getValue()
      return v ? new Date(v).toLocaleString() : t("admin.cols.never")
    },
  }),
]

function buildGrantRows(
  grants: Grant[],
  principalNameById: Map<string, string>,
  roleNameById: Map<string, string>,
  t: TFunction,
): GrantRow[] {
  return grants.map((g) => ({
    id: g.id,
    principalName: principalNameById.get(g.principalId) ?? g.principalId,
    roleName: g.roleId ? (roleNameById.get(g.roleId) ?? g.roleId) : t("admin.applications.entitlementLabel"),
    grantedBy: principalNameById.get(g.grantedBy) ?? g.grantedBy,
    reason: g.reason,
    expiresAt: g.expiresAt,
    createdAt: g.createdAt,
  }))
}

function OverviewCallouts({
  pendingCount,
  accessMode,
  onReview,
}: {
  pendingCount: number
  accessMode: AccessMode
  onReview: () => void
}) {
  const { t } = useTranslation()
  if (pendingCount > 0) {
    return (
      <Callout variant="info">
        <Cluster gap="sm" align="center" justify="between">
          <Text>{t("admin.applications.pendingReview", { count: pendingCount })}</Text>
          <Button variant="secondary" size="small" onClick={onReview}>
            {t("admin.applications.review")}
          </Button>
        </Cluster>
      </Callout>
    )
  }
  switch (accessMode) {
    case "request":
    case "invite_only":
      return <Callout variant="success">{t("admin.applications.caughtUp")}</Callout>
    case "open":
      return null
    default: {
      const unhandled: never = accessMode
      return unhandled
    }
  }
}

type ActionReply = NonNullable<ReturnType<typeof useFetcher<typeof action>>["data"]>

type ActionCode =
  | Extract<ActionReply, { error: unknown }>["error"]
  | Extract<ActionReply, { message: unknown }>["message"]

/**
 * Every code the action can reply with: `true` has a toast text under
 * `admin.applications.action`, `false` is excluded. A server code widened to
 * `string` turns the check into `never`, so it fails typecheck too.
 */
export const translatedActionCodes = {
  slug_and_name_required: true,
  invalid_settings: true,
  resource_type_and_name_required: true,
  principal_and_role_required: true,
  invalid_gate: true,
  "Unknown intent": false,
  role_created: true,
  entitlement_created: true,
  settings_updated: true,
  resource_created: true,
  // Its text interpolates the sync counts, which a toast code does not carry.
  synced: false,
  sync_failed: true,
  grant_created: true,
  grant_failed: true,
  gate_scope_unknown: true,
  gate_needs_approver: true,
  gate_no_owner: true,
  gate_saved: true,
  gate_cleared: true,
} as const satisfies string extends ActionCode ? never : Record<ActionCode, boolean>

function isActionReply(data: unknown): data is ActionReply {
  if (typeof data !== "object" || data === null) return false
  return ("error" in data && typeof data.error === "string") || ("success" in data && typeof data.success === "boolean")
}

function isTranslated(code: ActionCode): boolean {
  return Object.hasOwn(translatedActionCodes, code) && translatedActionCodes[code]
}

function actionToast(reply: ActionReply): { variant: "success" | "error"; code: ActionCode | "failed" } | null {
  if ("error" in reply && reply.error !== undefined) {
    return { variant: "error", code: isTranslated(reply.error) ? reply.error : "failed" }
  }
  if ("message" in reply && reply.success && isTranslated(reply.message)) {
    return { variant: "success", code: reply.message }
  }
  return null
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function AdminApplicationDetailPage({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation()
  const {
    application,
    roles,
    entitlements,
    resources,
    grants,
    principals,
    pendingRequests,
    approvalPolicies,
    ldapProvisioned,
    pluginInfo,
  } = loaderData
  const fetcher = useFetcher<typeof action>()
  const [searchParams, setSearchParams] = useSearchParams()
  const initialTab = searchParams.get("tab") ?? "overview"
  const [activeTab, setActiveTab] = useState(initialTab)
  const settingsFetcher = useFetcher<typeof action>()
  const [roleDialogOpen, setRoleDialogOpen] = useState(false)
  const [entitlementDialogOpen, setEntitlementDialogOpen] = useState(false)
  const [resourceDialogOpen, setResourceDialogOpen] = useState(false)
  const [quickGrantOpen, setQuickGrantOpen] = useState(searchParams.get("grant") === "open")

  // If we landed here from /admin/grants → "Create Grant", clear the deep-link
  // params so the dialog state isn't replayed on reload or back-navigation.
  useEffect(() => {
    if (searchParams.get("grant") || searchParams.get("tab")) {
      const next = new URLSearchParams(searchParams)
      next.delete("grant")
      next.delete("tab")
      setSearchParams(next, { replace: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once on mount to consume the grant/tab params; re-running on dep changes would clear them again
  }, [])

  // Surface action results (create role/entitlement/resource, settings save) as
  // transient toasts instead of layout-shifting inline alerts.
  const renderActionToast = (data: unknown): ToastOptions | null => {
    // Anything but a reply object is the action's 404 body arriving as text.
    const outcome: ReturnType<typeof actionToast> = isActionReply(data)
      ? actionToast(data)
      : { variant: "error", code: "failed" }
    return outcome && { variant: outcome.variant, message: t(`admin.applications.action.${outcome.code}`) }
  }
  // holds-until: a text reply can follow an identical one on the same fetcher in
  // normal use. The hook dedupes by value, so the repeat is silent; having the
  // action answer its 404 with an object ends that.
  useFetcherToast(fetcher, { render: renderActionToast })
  useFetcherToast(settingsFetcher, { render: renderActionToast })

  // The tab row scrolls sideways on narrow screens: keep the selected tab
  // whole. Only the scroller moves, so this never moves the page.
  const tabScrollerRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const scroller = tabScrollerRef.current
    const tab = scroller?.querySelector('[role="tab"][aria-selected="true"]')
    if (!scroller || !tab) return
    const visible = scroller.getBoundingClientRect()
    const selected = tab.getBoundingClientRect()
    if (selected.left < visible.left) scroller.scrollLeft -= visible.left - selected.left
    else if (selected.right > visible.right) scroller.scrollLeft += selected.right - visible.right
  }, [activeTab])

  const isSubmitting = fetcher.state !== "idle"

  const principalNameById = new Map<string, string>((principals as Principal[]).map((p) => [p.id, p.displayName]))
  const roleNameById = new Map<string, string>(roles.map((r) => [r.id, `${r.displayName} (${r.slug})`]))

  const grantRows = buildGrantRows(grants as Grant[], principalNameById, roleNameById, t)

  const roleColumns = useMemo(() => buildRoleColumns(t), [t])
  const entitlementColumns = useMemo(() => buildEntitlementColumns(t), [t])
  const resourceColumns = useMemo(() => buildResourceColumns(t), [t])
  const grantColumns = useMemo(() => buildGrantColumns(t), [t])

  const rolesTable = useReactTable({
    data: roles as Role[],
    columns: roleColumns,
    getCoreRowModel: getCoreRowModel(),
  })

  const entitlementsTable = useReactTable({
    data: entitlements as Entitlement[],
    columns: entitlementColumns,
    getCoreRowModel: getCoreRowModel(),
  })

  const resourcesTable = useReactTable({
    data: resources as Resource[],
    columns: resourceColumns,
    getCoreRowModel: getCoreRowModel(),
  })

  const grantsTable = useReactTable({
    data: grantRows,
    columns: grantColumns,
    getCoreRowModel: getCoreRowModel(),
  })

  return (
    <Stack gap="md">
      <html.div>
        <Heading level={2}>{application.displayName}</Heading>
        <Text color="muted">
          {application.slug} &middot;{" "}
          <Badge
            variant={
              application.accessMode === "open"
                ? "success"
                : application.accessMode === "request"
                  ? "warning"
                  : "default"
            }
          >
            {t(`common.enums.accessMode.${application.accessMode}`)}
          </Badge>{" "}
          &middot;{" "}
          <Badge variant={application.enabled ? "success" : "default"}>
            {application.enabled ? t("admin.cols.enabled") : t("admin.cols.disabled")}
          </Badge>
        </Text>
        {application.description && <Text>{application.description}</Text>}
      </html.div>

      <Tabs.Root value={activeTab} onValueChange={setActiveTab}>
        <html.div ref={tabScrollerRef} style={styles.tabScroller}>
          <html.div style={styles.tabTrack}>
            <Tabs.List>
              <Tabs.Tab value="overview">{t("admin.applications.tabs.overview")}</Tabs.Tab>
              <Tabs.Tab value="roles">
                {t("admin.applications.tabs.roles")} (<AnimatedNumber value={roles.length} />)
              </Tabs.Tab>
              <Tabs.Tab value="entitlements">
                {t("admin.applications.tabs.entitlements")} (<AnimatedNumber value={entitlements.length} />)
              </Tabs.Tab>
              <Tabs.Tab value="resources">
                {t("admin.applications.tabs.resources")} (<AnimatedNumber value={resources.length} />)
              </Tabs.Tab>
              <Tabs.Tab value="grants">
                {t("admin.applications.tabs.grants")} (<AnimatedNumber value={grants.length} />)
              </Tabs.Tab>
              <Tabs.Tab value="requests">
                {t("admin.applications.tabs.requests")} (<AnimatedNumber value={pendingRequests.length} />)
              </Tabs.Tab>
              <Tabs.Tab value="approvals">
                {t("admin.applications.tabs.approvals")} (<AnimatedNumber value={approvalPolicies.length} />)
              </Tabs.Tab>
              <Tabs.Tab value="settings">{t("admin.applications.tabs.settings")}</Tabs.Tab>
            </Tabs.List>
          </html.div>
        </html.div>

        <html.div style={styles.tabContent}>
          {activeTab === "overview" && (
            <Stack gap="md">
              <OverviewCallouts
                pendingCount={pendingRequests.length}
                accessMode={application.accessMode}
                onReview={() => setActiveTab("requests")}
              />
              <AppOverview
                application={application}
                roles={roles as Role[]}
                entitlements={entitlements as Entitlement[]}
                grants={grants as Grant[]}
                pluginInfo={pluginInfo}
                onOpenQuickGrant={() => setQuickGrantOpen(true)}
                onSwitchTab={setActiveTab}
              />
            </Stack>
          )}

          {activeTab === "roles" && (
            <CardSection
              title={t("admin.applications.sections.roles")}
              action={
                <Button variant="primary" size="small" onClick={() => setRoleDialogOpen(true)}>
                  {t("admin.applications.addRole")}
                </Button>
              }
            >
              {roles.length === 0 ? (
                <EmptyState
                  icon={<Icon name="shield" size="xl" />}
                  message={t("admin.applications.empty.roles")}
                  action={
                    <Button variant="primary" onClick={() => setRoleDialogOpen(true)}>
                      {t("admin.applications.createFirstRole")}
                    </Button>
                  }
                />
              ) : (
                <Table.FromTanstack table={rolesTable} />
              )}
            </CardSection>
          )}

          {activeTab === "entitlements" && (
            <CardSection
              title={t("admin.applications.sections.entitlements")}
              action={
                <Button variant="primary" size="small" onClick={() => setEntitlementDialogOpen(true)}>
                  {t("admin.applications.addEntitlement")}
                </Button>
              }
            >
              {entitlements.length === 0 ? (
                <EmptyState
                  icon={<Icon name="key" size="xl" />}
                  message={t("admin.applications.empty.entitlements")}
                  action={
                    <Button variant="primary" onClick={() => setEntitlementDialogOpen(true)}>
                      {t("admin.applications.createFirstEntitlement")}
                    </Button>
                  }
                />
              ) : (
                <Table.FromTanstack table={entitlementsTable} />
              )}
            </CardSection>
          )}

          {activeTab === "resources" && (
            <CardSection
              title={t("admin.applications.sections.resources")}
              action={
                <Button variant="primary" size="small" onClick={() => setResourceDialogOpen(true)}>
                  {t("admin.applications.addResource")}
                </Button>
              }
            >
              {resources.length === 0 ? (
                <EmptyState
                  icon={<Icon name="lock" size="xl" />}
                  message={t("admin.applications.empty.resources")}
                  action={
                    <Button variant="primary" onClick={() => setResourceDialogOpen(true)}>
                      {t("admin.applications.createFirstResource")}
                    </Button>
                  }
                />
              ) : (
                <Table.FromTanstack table={resourcesTable} />
              )}
            </CardSection>
          )}

          {activeTab === "grants" && (
            <CardSection
              title={t("admin.applications.sections.grants")}
              action={
                <Button variant="primary" size="small" onClick={() => setQuickGrantOpen(true)}>
                  {t("admin.applications.grantAccess")}
                </Button>
              }
            >
              {grantRows.length === 0 ? (
                <EmptyState
                  icon={<Icon name="check-circle" size="xl" />}
                  message={t("admin.applications.empty.grants")}
                  action={
                    <Button variant="primary" onClick={() => setQuickGrantOpen(true)}>
                      {t("admin.applications.grantFirstAccess")}
                    </Button>
                  }
                />
              ) : (
                <Table.FromTanstack table={grantsTable} />
              )}
            </CardSection>
          )}

          {activeTab === "requests" && (
            <CardSection title={t("admin.applications.sections.requests")}>
              {pendingRequests.length === 0 ? (
                <EmptyState
                  icon={<Icon name="check-circle" size="xl" />}
                  message={t("admin.applications.empty.requests")}
                />
              ) : (
                <Table.Root>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>{t("admin.cols.requester")}</Table.HeaderCell>
                      <Table.HeaderCell>{t("admin.cols.role")}</Table.HeaderCell>
                      <Table.HeaderCell>{t("admin.cols.entitlement")}</Table.HeaderCell>
                      <Table.HeaderCell>{t("admin.cols.justification")}</Table.HeaderCell>
                      <Table.HeaderCell>{t("admin.cols.created")}</Table.HeaderCell>
                      <Table.HeaderCell>{t("admin.cols.action")}</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {(pendingRequests as AccessRequestEnriched[]).map((r) => (
                      <Table.Row key={r.id}>
                        <Table.Cell>{r.requesterName ?? r.requesterId}</Table.Cell>
                        <Table.Cell>{r.roleName ?? r.roleId ?? "—"}</Table.Cell>
                        <Table.Cell>{r.entitlementName ?? r.entitlementId ?? "—"}</Table.Cell>
                        <Table.Cell>
                          {r.justification ? (
                            <Tooltip.Root content={r.justification}>
                              <Tooltip.Trigger>
                                <Text as="span">
                                  {r.justification.length > 60 ? r.justification.slice(0, 60) + "…" : r.justification}
                                </Text>
                              </Tooltip.Trigger>
                            </Tooltip.Root>
                          ) : (
                            "—"
                          )}
                        </Table.Cell>
                        <Table.Cell>{new Date(r.createdAt).toLocaleDateString()}</Table.Cell>
                        <Table.Cell isActions>
                          <Link to={`/admin/access-requests/${r.id}`}>
                            <Button variant="secondary" size="small">
                              {t("admin.applications.review")}
                            </Button>
                          </Link>
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table.Root>
              )}
            </CardSection>
          )}

          {activeTab === "approvals" && (
            <ApprovalGates
              application={application}
              roles={roles as Role[]}
              entitlements={entitlements as Entitlement[]}
              principals={principals as Principal[]}
              policies={approvalPolicies as ApprovalPolicy[]}
            />
          )}

          {activeTab === "settings" && (
            <CardSection title={t("admin.applications.sections.settings")}>
              <settingsFetcher.Form method="post">
                <html.input type="hidden" name="intent" value="updateSettings" />
                <Stack gap="md">
                  <Field.Root>
                    <Field.Label>{t("admin.cols.slug")}</Field.Label>
                    <Input value={application.slug} disabled />
                    <Field.Description>{t("admin.applications.settings.syncedReadOnly")}</Field.Description>
                  </Field.Root>
                  <Field.Root>
                    <Field.Label>{t("admin.cols.displayName")}</Field.Label>
                    <Input value={application.displayName} disabled />
                    <Field.Description>{t("admin.applications.settings.syncedReadOnly")}</Field.Description>
                  </Field.Root>
                  <Field.Root>
                    <Field.Label>{t("admin.cols.accessMode")}</Field.Label>
                    <Select.Root name="accessMode" defaultValue={application.accessMode}>
                      <Select.Trigger aria-label={t("admin.cols.accessMode")}>
                        <Select.Value placeholder={t("admin.applications.settings.accessModePlaceholder")} />
                        <Select.Icon />
                      </Select.Trigger>
                      <Select.Popup>
                        <Select.Item value="open">
                          <Select.ItemText>{t("common.enums.accessMode.open")}</Select.ItemText>
                        </Select.Item>
                        <Select.Item value="request">
                          <Select.ItemText>{t("common.enums.accessMode.request")}</Select.ItemText>
                        </Select.Item>
                        <Select.Item value="invite_only">
                          <Select.ItemText>{t("common.enums.accessMode.invite_only")}</Select.ItemText>
                        </Select.Item>
                      </Select.Popup>
                    </Select.Root>
                  </Field.Root>
                  <Field.Root>
                    <Field.Label>{t("admin.cols.enabled")}</Field.Label>
                    <html.input type="hidden" name="enabled" value={application.enabled ? "true" : "false"} />
                    <Checkbox
                      name="enabled"
                      value="true"
                      defaultChecked={application.enabled}
                      onChange={(e: any) => {
                        const hidden = e.target.form?.querySelector('input[name="enabled"][type="hidden"]')
                        if (hidden) hidden.value = e.target.checked ? "true" : "false"
                      }}
                    >
                      {t("admin.applications.settings.enabledLabel")}
                    </Checkbox>
                  </Field.Root>
                  <Field.Root>
                    <Field.Label>{t("admin.cols.owner")}</Field.Label>
                    <Select.Root name="ownerId" defaultValue={application.ownerId ?? ""}>
                      <Select.Trigger aria-label={t("admin.cols.owner")}>
                        <Select.Value placeholder={t("admin.applications.settings.ownerPlaceholder")} />
                        <Select.Icon />
                      </Select.Trigger>
                      <Select.Popup>
                        {(principals as Principal[]).map((p) => (
                          <Select.Item key={p.id} value={p.id}>
                            <Select.ItemText>{p.displayName}</Select.ItemText>
                          </Select.Item>
                        ))}
                      </Select.Popup>
                    </Select.Root>
                  </Field.Root>
                  <Button type="submit" variant="primary" disabled={settingsFetcher.state !== "idle"}>
                    {settingsFetcher.state !== "idle"
                      ? t("admin.applications.settings.saving")
                      : t("admin.applications.settings.save")}
                  </Button>
                </Stack>
              </settingsFetcher.Form>
            </CardSection>
          )}
        </html.div>
      </Tabs.Root>

      <QuickGrantDialog
        open={quickGrantOpen}
        onOpenChange={setQuickGrantOpen}
        roles={roles as Role[]}
        principals={principals as Principal[]}
        ldapProvisioned={ldapProvisioned}
        onGoToRoles={() => setActiveTab("roles")}
      />

      {/* Create Role Dialog */}
      <Dialog.Root open={roleDialogOpen} onOpenChange={setRoleDialogOpen}>
        <Dialog.Portal>
          <Dialog.Header>
            <Dialog.Title>{t("admin.applications.dialog.createRole")}</Dialog.Title>
            <Dialog.Close />
          </Dialog.Header>
          <Dialog.Body>
            <fetcher.Form method="post" onSubmit={() => setTimeout(() => setRoleDialogOpen(false), 0)}>
              <html.input type="hidden" name="intent" value="createRole" />
              <Stack gap="md">
                <Field.Root>
                  <Field.Label>{t("admin.cols.slug")}</Field.Label>
                  <Input name="slug" placeholder={t("admin.applications.dialog.roleSlugPlaceholder")} required />
                </Field.Root>
                <Field.Root>
                  <Field.Label>{t("admin.cols.displayName")}</Field.Label>
                  <Input name="displayName" placeholder={t("admin.applications.dialog.roleNamePlaceholder")} required />
                </Field.Root>
                <Field.Root>
                  <Field.Label>{t("admin.cols.description")}</Field.Label>
                  <Input name="description" placeholder={t("admin.applications.dialog.descriptionPlaceholder")} />
                </Field.Root>
                <Button type="submit" variant="primary" disabled={isSubmitting}>
                  {isSubmitting ? t("admin.applications.dialog.creating") : t("admin.applications.dialog.createRole")}
                </Button>
              </Stack>
            </fetcher.Form>
          </Dialog.Body>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Create Entitlement Dialog */}
      <Dialog.Root open={entitlementDialogOpen} onOpenChange={setEntitlementDialogOpen}>
        <Dialog.Portal>
          <Dialog.Header>
            <Dialog.Title>{t("admin.applications.dialog.createEntitlement")}</Dialog.Title>
            <Dialog.Close />
          </Dialog.Header>
          <Dialog.Body>
            <fetcher.Form method="post" onSubmit={() => setTimeout(() => setEntitlementDialogOpen(false), 0)}>
              <html.input type="hidden" name="intent" value="createEntitlement" />
              <Stack gap="md">
                <Field.Root>
                  <Field.Label>{t("admin.cols.slug")}</Field.Label>
                  <Input name="slug" placeholder={t("admin.applications.dialog.entitlementSlugPlaceholder")} required />
                </Field.Root>
                <Field.Root>
                  <Field.Label>{t("admin.cols.displayName")}</Field.Label>
                  <Input
                    name="displayName"
                    placeholder={t("admin.applications.dialog.entitlementNamePlaceholder")}
                    required
                  />
                </Field.Root>
                <Field.Root>
                  <Field.Label>{t("admin.cols.description")}</Field.Label>
                  <Input name="description" placeholder={t("admin.applications.dialog.descriptionPlaceholder")} />
                </Field.Root>
                <Button type="submit" variant="primary" disabled={isSubmitting}>
                  {isSubmitting
                    ? t("admin.applications.dialog.creating")
                    : t("admin.applications.dialog.createEntitlement")}
                </Button>
              </Stack>
            </fetcher.Form>
          </Dialog.Body>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Create Resource Dialog */}
      <Dialog.Root open={resourceDialogOpen} onOpenChange={setResourceDialogOpen}>
        <Dialog.Portal>
          <Dialog.Header>
            <Dialog.Title>{t("admin.applications.dialog.createResource")}</Dialog.Title>
            <Dialog.Close />
          </Dialog.Header>
          <Dialog.Body>
            <fetcher.Form method="post" onSubmit={() => setTimeout(() => setResourceDialogOpen(false), 0)}>
              <html.input type="hidden" name="intent" value="createResource" />
              <Stack gap="md">
                <Field.Root>
                  <Field.Label>{t("admin.applications.dialog.resourceType")}</Field.Label>
                  <Input
                    name="resourceType"
                    placeholder={t("admin.applications.dialog.resourceTypePlaceholder")}
                    required
                  />
                </Field.Root>
                <Field.Root>
                  <Field.Label>{t("admin.cols.displayName")}</Field.Label>
                  <Input
                    name="displayName"
                    placeholder={t("admin.applications.dialog.resourceNamePlaceholder")}
                    required
                  />
                </Field.Root>
                <Field.Root>
                  <Field.Label>{t("admin.cols.externalId")}</Field.Label>
                  <Input name="externalId" placeholder={t("admin.applications.dialog.externalIdPlaceholder")} />
                </Field.Root>
                <Field.Root>
                  <Field.Label>{t("admin.cols.path")}</Field.Label>
                  <Input name="path" placeholder={t("admin.applications.dialog.pathPlaceholder")} />
                </Field.Root>
                <Button type="submit" variant="primary" disabled={isSubmitting}>
                  {isSubmitting
                    ? t("admin.applications.dialog.creating")
                    : t("admin.applications.dialog.createResource")}
                </Button>
              </Stack>
            </fetcher.Form>
          </Dialog.Body>
        </Dialog.Portal>
      </Dialog.Root>
    </Stack>
  )
}

const styles = css.create({
  // Keeps the tab list's bottom rule as wide as the tabs it scrolls.
  tabTrack: {
    minWidth: "min-content",
  },
  tabScroller: {
    overflowX: "auto",
    maxWidth: "100%",
  },
  tabContent: {
    paddingTop: spacing.md,
  },
})
