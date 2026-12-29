import { useState } from "react"
import { useFetcher } from "react-router"
import { useTranslation } from "react-i18next"
import { Effect } from "effect"
import type { Route } from "./+types/admin.access-requests.$id.route"
import { runEffect } from "~/runtime.server"
import { requirePrincipal } from "~/shared/governance/current-principal.server"
import { requireAdmin, requireAdminAction } from "~/shared/admin-guard.server"
import { AccessRequestRepo } from "~/shared/governance/AccessRequestRepo.server"
import { handleAdminAccessRequestsMutation } from "./admin-access-requests"
import { enumLabel } from "~/shared/enum-labels"
import { css, html } from "react-strict-dom"
import { spacing } from "@greenharness/greenrack-tokens/tokens/spacing.css"
import { borders } from "@greenharness/greenrack-tokens/tokens/borders.css"
import {
  Alert,
  Badge,
  Button,
  ButtonGroup,
  ConfirmDialog,
  Field,
  Heading,
  Panel,
  Stack,
  Text,
  Textarea,
} from "@greenharness/greenrack-ui"
import { CardSection } from "~/shared/components/CardSection/CardSection"

export async function loader({ request, params }: Route.LoaderArgs) {
  await requireAdmin(request)
  const requestId = params.id

  const [accessRequest, approvals] = await Promise.all([
    runEffect(
      Effect.gen(function* () {
        const repo = yield* AccessRequestRepo
        return yield* repo.findByIdEnriched(requestId)
      }).pipe(Effect.orDie),
    ),
    runEffect(
      Effect.gen(function* () {
        const repo = yield* AccessRequestRepo
        return yield* repo.getApprovals(requestId)
      }).pipe(Effect.orDie),
    ),
  ])

  if (!accessRequest) {
    throw new Response("Access request not found", { status: 404 })
  }

  return { accessRequest, approvals }
}

export async function action({ request, params }: Route.ActionArgs) {
  const auth = await requireAdminAction(request)

  const formData = await request.formData()
  const intent = formData.get("intent") as string
  const requestId = params.id

  // Resolve the OIDC subject to a governance principal id. The downstream
  // tables (request_approvals.approver_id, audit_events.actor_id) are FK to
  // principals(id), so passing the username string would FK-violate.
  const approver = await runEffect(
    requirePrincipal(auth.sub!).pipe(
      Effect.catchTag("PrincipalNotFound", () => Effect.succeed(null)),
      Effect.orDie,
    ),
  )
  if (!approver) return { error: "principal_not_found" as const }

  if (intent === "approve" || intent === "reject" || intent === "cancel") {
    const comment = (formData.get("comment") as string) || undefined
    const result = await runEffect(
      handleAdminAccessRequestsMutation(
        intent === "cancel" ? { intent, requestId } : { intent, requestId, approverId: approver.id, comment },
      ),
    )
    return result
  }

  return { error: "Unknown intent" as const }
}

export default function AdminAccessRequestDetailPage({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation()
  const { accessRequest, approvals } = loaderData
  const fetcher = useFetcher<typeof action>()
  const [comment, setComment] = useState("")
  const [rejectOpen, setRejectOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)

  const isSubmitting = fetcher.state !== "idle"
  const isPending = accessRequest.status === "pending"
  const result = (fetcher.data ?? null) as { success?: boolean; message?: string; error?: string } | null

  const statusVariant =
    accessRequest.status === "pending"
      ? "warning"
      : accessRequest.status === "approved"
        ? "success"
        : accessRequest.status === "rejected"
          ? "error"
          : "default"

  return (
    <Stack gap="md">
      <html.div>
        <Heading level={2}>{t("admin.accessRequests.detail.heading")}</Heading>
        <Text color="muted">
          <Badge variant={statusVariant}>{enumLabel(t, "requestStatus", accessRequest.status)}</Badge> &middot;{" "}
          {t("admin.accessRequests.detail.created", {
            date: new Date(accessRequest.createdAt).toLocaleString(),
          })}
        </Text>
      </html.div>

      {result?.success && result.message && <Alert variant="success">{result.message}</Alert>}
      {result?.error && <Alert variant="error">{result.error}</Alert>}

      <Panel.Root bordered>
        <Panel.Body>
          <Stack gap="sm">
            <html.div style={styles.field}>
              <Text color="muted">{t("admin.accessRequests.detail.fields.requester")}</Text>
              <Text>{accessRequest.requesterName ?? accessRequest.requesterId}</Text>
            </html.div>
            <html.div style={styles.field}>
              <Text color="muted">{t("admin.accessRequests.detail.fields.application")}</Text>
              <Text>{accessRequest.applicationName || accessRequest.applicationId}</Text>
            </html.div>
            {accessRequest.roleId && (
              <html.div style={styles.field}>
                <Text color="muted">{t("admin.accessRequests.detail.fields.role")}</Text>
                <Text>{accessRequest.roleName ?? accessRequest.roleId}</Text>
              </html.div>
            )}
            {accessRequest.entitlementId && (
              <html.div style={styles.field}>
                <Text color="muted">{t("admin.accessRequests.detail.fields.entitlement")}</Text>
                <Text>{accessRequest.entitlementName ?? accessRequest.entitlementId}</Text>
              </html.div>
            )}
            {accessRequest.resourceId && (
              <html.div style={styles.field}>
                <Text color="muted">{t("admin.accessRequests.detail.fields.resource")}</Text>
                <Text>{accessRequest.resourceId}</Text>
              </html.div>
            )}
            {accessRequest.justification && (
              <html.div style={styles.field}>
                <Text color="muted">{t("admin.accessRequests.detail.fields.justification")}</Text>
                <Text>{accessRequest.justification}</Text>
              </html.div>
            )}
            {accessRequest.requestedDurationHours != null && (
              <html.div style={styles.field}>
                <Text color="muted">{t("admin.accessRequests.detail.fields.requestedDuration")}</Text>
                <Text>
                  {t("admin.accessRequests.detail.fields.durationHours", {
                    count: accessRequest.requestedDurationHours,
                  })}
                </Text>
              </html.div>
            )}
          </Stack>
        </Panel.Body>
      </Panel.Root>

      {approvals.length > 0 && (
        <CardSection title={t("admin.accessRequests.detail.approvals", { count: approvals.length })}>
          <Stack gap="sm">
            {approvals.map((approval) => (
              <html.div key={approval.id} style={styles.approvalRow}>
                <Text>
                  {approval.approverId} &middot;{" "}
                  {approval.decision ? (
                    <Badge variant={approval.decision === "approved" ? "success" : "error"}>
                      {enumLabel(t, "requestStatus", approval.decision)}
                    </Badge>
                  ) : (
                    <Badge variant="warning">{enumLabel(t, "requestStatus", "pending")}</Badge>
                  )}
                </Text>
                {approval.comment && <Text color="muted">{approval.comment}</Text>}
                {approval.decidedAt && <Text color="muted">{new Date(approval.decidedAt).toLocaleString()}</Text>}
              </html.div>
            ))}
          </Stack>
        </CardSection>
      )}

      {isPending && (
        <Panel.Root bordered>
          <Panel.Body>
            <Stack gap="md">
              <Heading level={4}>{t("admin.accessRequests.detail.decision")}</Heading>
              <Field.Root>
                <Field.Label>{t("admin.accessRequests.detail.commentLabel")}</Field.Label>
                <Textarea
                  name="comment"
                  placeholder={t("admin.accessRequests.detail.commentPlaceholder")}
                  value={comment}
                  onChange={(e) => setComment((e.target as HTMLTextAreaElement).value)}
                />
              </Field.Root>
              <ButtonGroup>
                <fetcher.Form method="post">
                  <html.input type="hidden" name="intent" value="approve" />
                  <html.input type="hidden" name="comment" value={comment} />
                  <Button type="submit" variant="primary" disabled={isSubmitting}>
                    {isSubmitting ? t("common.processing") : t("admin.accessRequests.detail.approve")}
                  </Button>
                </fetcher.Form>
                <Button type="button" variant="danger" disabled={isSubmitting} onClick={() => setRejectOpen(true)}>
                  {isSubmitting ? t("common.processing") : t("admin.accessRequests.detail.reject")}
                </Button>
                {/* Cancel is consequential (marks the request obsolete), so it
                    gets the same confirm gate as Reject rather than firing on
                    a single click. */}
                <Button type="button" variant="secondary" disabled={isSubmitting} onClick={() => setCancelOpen(true)}>
                  {isSubmitting ? t("common.processing") : t("common.cancel")}
                </Button>
              </ButtonGroup>
              <ConfirmDialog
                open={rejectOpen}
                onOpenChange={setRejectOpen}
                title={t("admin.accessRequests.detail.rejectConfirmTitle")}
                confirmSlot={() => (
                  <fetcher.Form method="post" onSubmit={() => setRejectOpen(false)}>
                    <html.input type="hidden" name="intent" value="reject" />
                    <html.input type="hidden" name="comment" value={comment} />
                    <Button type="submit" variant="danger">
                      {t("admin.accessRequests.detail.reject")}
                    </Button>
                  </fetcher.Form>
                )}
              >
                {t("admin.accessRequests.detail.rejectConfirmBody")}
              </ConfirmDialog>
              <ConfirmDialog
                open={cancelOpen}
                onOpenChange={setCancelOpen}
                title={t("admin.accessRequests.detail.cancelConfirmTitle")}
                confirmSlot={() => (
                  <fetcher.Form method="post" onSubmit={() => setCancelOpen(false)}>
                    <html.input type="hidden" name="intent" value="cancel" />
                    <Button type="submit" variant="secondary">
                      {t("common.cancel")}
                    </Button>
                  </fetcher.Form>
                )}
              >
                {t("admin.accessRequests.detail.cancelConfirmBody")}
              </ConfirmDialog>
              <Text variant="bodySm" color="muted">
                {t("admin.accessRequests.decisionHint")}
              </Text>
            </Stack>
          </Panel.Body>
        </Panel.Root>
      )}
    </Stack>
  )
}

const styles = css.create({
  field: {
    display: "flex",
    flexDirection: "column",
    gap: spacing.xs,
  },
  approvalRow: {
    display: "flex",
    flexDirection: "column",
    gap: spacing.xs,
    paddingBottom: spacing.sm,
    borderBottomWidth: borders.hairline,
    borderBottomStyle: "solid",
    borderBottomColor: "var(--color-border)",
  },
})
