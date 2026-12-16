import { useState } from "react"
import { html } from "react-strict-dom"
import { useFetcher } from "react-router"
import { useTranslation } from "react-i18next"
import { Effect } from "effect"
import type { Route } from "./+types/admin.invitations"
import { runEffect } from "~/lib/runtime.server"
import { normalizeDateInput } from "~/lib/form.server"
import { requirePrincipal } from "~/lib/governance/current-principal.server"
import { requireAdmin, requireAdminAction } from "~/lib/admin-guard.server"
import { AccessInvitationRepo, type AccessInvitationEnriched } from "~/lib/governance/AccessInvitationRepo.server"
import { ApplicationRepo } from "~/lib/governance/ApplicationRepo.server"
import { PrincipalRepo } from "~/lib/governance/PrincipalRepo.server"
import { RbacRepo } from "~/lib/governance/RbacRepo.server"
import { cancelInvitation, notifyInviteeOfInvitation } from "~/lib/workflows/access-invitation.server"
import type { Role, Entitlement } from "~/lib/governance/types"
import { parseInvitationItems, toItemInput } from "~/lib/governance/invitation-items"
import { loadItemCatalog } from "~/lib/governance/invitation-items.server"
import {
  Badge,
  Button,
  Cluster,
  ConfirmDialog,
  EmptyState,
  Stack,
  Table,
  Tag,
  Text,
  type ToastOptions,
} from "@greenharness/greenrack-ui"
import { useFetcherToast } from "~/lib/useFetcherToast"
import { CardSection } from "~/components/CardSection/CardSection"
import { CreateInvitationDialog } from "~/components/InvitationItemPicker/CreateInvitationDialog"

const DEFAULT_EXPIRY_DAYS = 14

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request)

  const data = await runEffect(
    Effect.gen(function* () {
      const appRepo = yield* ApplicationRepo
      const principalRepo = yield* PrincipalRepo
      const rbac = yield* RbacRepo
      const invRepo = yield* AccessInvitationRepo

      // Settle stale invitations before listing so the table (and the admin
      // pending-count badge) reflect reality.
      yield* invRepo.markExpired()

      const applications = yield* appRepo.list()
      const principals = yield* principalRepo.list()

      const rolesByApp: Record<string, Role[]> = {}
      const entitlementsByApp: Record<string, Entitlement[]> = {}
      for (const app of applications) {
        rolesByApp[app.id] = yield* rbac.listRoles(app.id)
        entitlementsByApp[app.id] = yield* rbac.listEntitlements(app.id)
      }

      const invitations = yield* invRepo.listAllEnriched()
      return { invitations, applications, principals, rolesByApp, entitlementsByApp }
    }).pipe(Effect.orDie),
  )

  return data
}

async function handleCreateInvitation(formData: FormData, adminId: string) {
  const invitedPrincipalId = ((formData.get("invitedPrincipalId") as string) || "").trim()
  const message = ((formData.get("message") as string) || "").trim() || undefined
  const expiresAtRaw = ((formData.get("expiresAt") as string) || "").trim()
  const rawItems = formData.getAll("item").map(String)
  if (rawItems.length === 0) return { error: "items_required" as const }
  if (!invitedPrincipalId) return { error: "principal_required" as const }

  const expiresAt = expiresAtRaw
    ? normalizeDateInput(expiresAtRaw)
    : new Date(Date.now() + DEFAULT_EXPIRY_DAYS * 24 * 60 * 60 * 1000).toISOString()

  const createOutcome = await runEffect(
    Effect.gen(function* () {
      const parsed = parseInvitationItems(rawItems, yield* loadItemCatalog(rawItems))
      if (!parsed.ok) return { ok: false as const, error: parsed.error }
      const items = parsed.items.map(toItemInput)

      const repo = yield* AccessInvitationRepo
      yield* repo.create({ items, invitedPrincipalId, invitedBy: adminId, message, expiresAt })

      // Best-effort: email the invitee so they know an invitation awaits.
      // An email failure must not fail the create.
      yield* notifyInviteeOfInvitation({
        invitedPrincipalId,
        applicationIds: [...new Set(items.map((item) => item.applicationId))],
      }).pipe(
        Effect.catchAll((e) => Effect.logWarning("invitation: notifying the invitee failed", { error: String(e) })),
      )

      return { ok: true as const }
    }).pipe(
      Effect.catchAll((e) => {
        console.error("[admin.invitations] create failed:", e)
        return Effect.succeed({ ok: false as const, error: "create_failed" as const })
      }),
    ),
  )
  return createOutcome.ok ? { success: "created" as const } : { error: createOutcome.error }
}

async function handleCancelInvitation(formData: FormData, adminId: string) {
  const invitationId = (formData.get("invitationId") as string)?.trim()
  if (!invitationId) return { error: "missing_invitation_id" as const }

  const cancelOutcome = await runEffect(
    cancelInvitation({ invitationId, adminPrincipalId: adminId }).pipe(
      Effect.map(() => ({ ok: true as const })),
      Effect.catchTag("AccessInvitationError", (e) => Effect.succeed({ ok: false as const, code: e.code })),
      Effect.catchAll(() => Effect.succeed({ ok: false as const, code: "db" as const })),
    ),
  )
  return cancelOutcome.ok ? { success: "cancelled" as const } : { error: cancelOutcome.code }
}

export async function action({ request }: Route.ActionArgs) {
  await requireAdminAction(request)

  // invited_by / actor are FK to principals(id), so resolve the admin's OIDC
  // subject to a governance principal — passing the display name FK-violates.
  const { getAuth } = await import("~/lib/auth.server")
  const auth = await getAuth(request)
  const admin = auth.sub
    ? await runEffect(
        requirePrincipal(auth.sub).pipe(
          Effect.catchTag("PrincipalNotFound", () => Effect.succeed(null)),
          Effect.orDie,
        ),
      )
    : null
  if (!admin) return { error: "principal_not_found" as const }

  const formData = await request.formData()
  const intent = formData.get("intent") as string

  if (intent === "createInvitation") return handleCreateInvitation(formData, admin.id)
  if (intent === "cancelInvitation") return handleCancelInvitation(formData, admin.id)

  return { error: "unknown_intent" as const }
}

const statusBadge = (status: string): "default" | "success" | "warning" | "error" => {
  if (status === "pending") return "warning"
  if (status === "accepted") return "success"
  if (status === "declined") return "error"
  return "default"
}

/**
 * Map a create/cancel action result to a translated toast — matches the admin
 * area's useFetcherToast convention. Module-level (not a component closure) so
 * it's directly unit-testable. Returns null for non-result data.
 */
export function invitationToast(
  raw: unknown,
  t: (key: string, opts?: Record<string, unknown>) => string,
): ToastOptions | null {
  const d = raw as { success?: string; error?: string } | null
  if (!d) return null
  if (d.success) {
    return { variant: "success", message: t(`admin.invitations.success.${d.success}`, { defaultValue: "" }) }
  }
  if (d.error) {
    return {
      variant: "error",
      message: t(`admin.invitations.error.${d.error}`, { defaultValue: t("admin.invitations.error.generic") }),
    }
  }
  return null
}

function ItemTags({ items }: { items: AccessInvitationEnriched["items"] }) {
  if (items.length === 0) return <Text color="muted">—</Text>
  return (
    <Cluster gap="xs">
      {items.map((item) => (
        <Tag key={item.id}>{`${item.applicationName ?? item.applicationId} · ${item.targetLabel ?? "—"}`}</Tag>
      ))}
    </Cluster>
  )
}

interface InvitationRowProps {
  readonly invitation: AccessInvitationEnriched
  readonly busy: boolean
  readonly onCancel: (id: string) => void
}

function InvitationRow({ invitation: inv, busy, onCancel }: InvitationRowProps) {
  const { t } = useTranslation()
  return (
    <Table.Row>
      <Table.Cell>
        <Badge variant={statusBadge(inv.status)}>
          {t(`admin.invitations.status.${inv.status}`, { defaultValue: inv.status }) as string}
        </Badge>
      </Table.Cell>
      <Table.Cell>{inv.invitedPrincipalName || inv.invitedPrincipalId}</Table.Cell>
      <Table.Cell>
        <ItemTags items={inv.items} />
      </Table.Cell>
      <Table.Cell>{inv.invitedByName ?? <Text color="muted">—</Text>}</Table.Cell>
      <Table.Cell>{new Date(inv.createdAt).toLocaleDateString()}</Table.Cell>
      <Table.Cell>
        {inv.status === "pending" && (
          <Button type="button" variant="secondary" size="small" disabled={busy} onClick={() => onCancel(inv.id)}>
            {t("admin.invitations.cancel")}
          </Button>
        )}
      </Table.Cell>
    </Table.Row>
  )
}

function InvitationsTable(props: {
  invitations: AccessInvitationEnriched[]
  busy: boolean
  onCancel: (id: string) => void
}) {
  const { t } = useTranslation()
  return (
    <Table.Root>
      <Table.Header>
        <Table.Row>
          <Table.HeaderCell>{t("admin.invitations.cols.status")}</Table.HeaderCell>
          <Table.HeaderCell>{t("admin.invitations.cols.invitedPrincipal")}</Table.HeaderCell>
          <Table.HeaderCell>{t("admin.invitations.cols.access")}</Table.HeaderCell>
          <Table.HeaderCell>{t("admin.invitations.cols.invitedBy")}</Table.HeaderCell>
          <Table.HeaderCell>{t("admin.invitations.cols.created")}</Table.HeaderCell>
          <Table.HeaderCell width="max-content">{t("admin.invitations.cols.action")}</Table.HeaderCell>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {props.invitations.map((inv) => (
          <InvitationRow key={inv.id} invitation={inv} busy={props.busy} onCancel={props.onCancel} />
        ))}
      </Table.Body>
    </Table.Root>
  )
}

export default function AdminInvitationsPage({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation()
  const { invitations, applications, principals, rolesByApp, entitlementsByApp } = loaderData
  const fetcher = useFetcher<typeof action>()
  const [dialogOpen, setDialogOpen] = useState(false)
  // A fresh dialog per opening, so a closed dialog's picks and errors never reappear.
  const [dialogKey, setDialogKey] = useState(0)
  // Cancelling an invitation is consequential (the invitee loses their
  // pending grant), so confirm it instead of firing on a single click.
  const [cancelId, setCancelId] = useState<string | null>(null)

  const busy = fetcher.state !== "idle"

  // Toast the cancel result once it settles (the dialog toasts its own create).
  useFetcherToast(fetcher, { render: (d) => invitationToast(d, t) })

  return (
    <Stack gap="md">
      <CardSection
        title={t("admin.invitations.title", { n: invitations.length })}
        action={
          <Button
            variant="primary"
            size="small"
            onClick={() => {
              setDialogKey((key) => key + 1)
              setDialogOpen(true)
            }}
          >
            {t("admin.invitations.create")}
          </Button>
        }
      >
        {invitations.length === 0 ? (
          <EmptyState message={t("admin.invitations.empty")} />
        ) : (
          <InvitationsTable invitations={invitations} busy={busy} onCancel={setCancelId} />
        )}
      </CardSection>

      <CreateInvitationDialog
        key={dialogKey}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        applications={applications}
        principals={principals}
        rolesByApp={rolesByApp}
        entitlementsByApp={entitlementsByApp}
        expiryDays={DEFAULT_EXPIRY_DAYS}
      />

      <ConfirmDialog
        open={cancelId !== null}
        onOpenChange={(open) => !open && setCancelId(null)}
        title={t("admin.invitations.cancelConfirmTitle")}
        confirmSlot={() => (
          <fetcher.Form method="post" onSubmit={() => setCancelId(null)}>
            <html.input type="hidden" name="intent" value="cancelInvitation" />
            <html.input type="hidden" name="invitationId" value={cancelId ?? ""} />
            <Button type="submit" variant="danger">
              {t("admin.invitations.cancel")}
            </Button>
          </fetcher.Form>
        )}
      >
        {t("admin.invitations.cancelConfirmBody")}
      </ConfirmDialog>
    </Stack>
  )
}
