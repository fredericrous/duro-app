import { useState } from "react"
import { html } from "react-strict-dom"
import { Effect, Either, Schema } from "effect"
import { useFetcher, useRouteLoaderData } from "react-router"
import { useTranslation } from "react-i18next"
import type { Route } from "./+types/requests"
import { runEffect } from "~/lib/runtime.server"
import { requirePrincipal } from "~/lib/governance/current-principal.server"
import { decodeForm, FormOptionalText } from "~/lib/form.server"
import { isOriginAllowed } from "~/lib/config.server"
import { AccessRequestRepo, type AccessRequestEnriched } from "~/lib/governance/AccessRequestRepo.server"
import { AccessInvitationRepo, type AccessInvitationEnriched } from "~/lib/governance/AccessInvitationRepo.server"
import { PrincipalRepo } from "~/lib/governance/PrincipalRepo.server"
import { useDisplayFormat } from "~/hooks/useDisplayFormat"
import { cancelOwnAccessRequest } from "~/lib/workflows/access-request.server"
import { acceptInvitation, declineInvitation } from "~/lib/workflows/access-invitation.server"
import { Header } from "~/components/Header/Header"
import { CardSection } from "~/components/CardSection/CardSection"
import { HelpPopover } from "~/components/HelpPopover/HelpPopover"
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Inline,
  LinkButton,
  PageShell,
  ScrollArea,
  Stack,
  Table,
  Text,
} from "@greenharness/greenrack-ui"

export function meta() {
  return [{ title: "My requests - Duro" }]
}

export async function loader({ request }: Route.LoaderArgs) {
  const { getAuth } = await import("~/lib/auth.server")
  const auth = await getAuth(request)
  if (!auth.user || !auth.sub) {
    return { requests: [] as AccessRequestEnriched[], invitations: [] as AccessInvitationEnriched[] }
  }

  const { requests, invitations } = await runEffect(
    Effect.gen(function* () {
      const principalRepo = yield* PrincipalRepo
      const principal = yield* principalRepo.findByExternalId(auth.sub!)
      if (!principal) {
        return { requests: [] as AccessRequestEnriched[], invitations: [] as AccessInvitationEnriched[] }
      }
      const reqRepo = yield* AccessRequestRepo
      const invRepo = yield* AccessInvitationRepo
      // Transition any expired invitations before listing so the invitee never
      // sees (or can accept) a stale one, and the admin badge can settle.
      yield* invRepo.markExpired()
      const requests = yield* reqRepo.listForRequesterEnriched(principal.id)
      const invitations = yield* invRepo.listPendingForPrincipalEnriched(principal.id)
      return { requests, invitations }
    }).pipe(Effect.orDie),
  )

  return { requests, invitations }
}

// Boundary schema: shape only; per-intent required fields stay explicit
// domain checks below so each miss keeps its specific outcome code.
const RequestsActionSchema = Schema.Struct({
  intent: Schema.String,
  requestId: FormOptionalText,
  invitationId: FormOptionalText,
})

async function handleCancelRequest(requestId: string | undefined, sub: string) {
  if (!requestId) return { error: "missing_request_id" as const }

  // Tagged-error handling has to happen INSIDE the Effect, before runPromise
  // turns the failure into a FiberFailure rejection. The previous code
  // caught the rejection and read `(e as {_tag}).tag` on what is actually
  // a FiberFailure wrapper — that match never fired in production, so every
  // cancel error fell through to the generic "cancel_failed" outcome.
  const result = await runEffect(
    Effect.gen(function* () {
      const principal = yield* requirePrincipal(sub)
      yield* cancelOwnAccessRequest({ requestId, requesterId: principal.id })
      return { _kind: "ok" as const }
    }).pipe(
      Effect.catchTag("PrincipalNotFound", () => Effect.succeed({ _kind: "principal_not_found" as const })),
      Effect.catchTag("AccessRequestNotOwnedError", () => Effect.succeed({ _kind: "not_owned" as const })),
      Effect.catchTag("AccessRequestNotCancellableError", () => Effect.succeed({ _kind: "not_cancellable" as const })),
      Effect.catchAll((e) => {
        console.error("[requests] cancel failed:", e)
        return Effect.succeed({ _kind: "cancel_failed" as const })
      }),
    ),
  )

  if (result._kind === "ok") return { success: true as const, message: "cancelled" as const }
  return { error: result._kind }
}

async function handleInvitationIntent(
  intent: "acceptInvitation" | "declineInvitation",
  invitationId: string | undefined,
  sub: string,
) {
  if (!invitationId) return { error: "missing_invitation_id" as const }

  const result = await runEffect(
    Effect.gen(function* () {
      const principal = yield* requirePrincipal(sub)
      if (intent === "acceptInvitation") {
        const accepted = yield* acceptInvitation({ invitationId, principalId: principal.id })
        return { _kind: "ok" as const, intent, failedGrantCount: accepted.failedGrantIds.length }
      }
      yield* declineInvitation({ invitationId, principalId: principal.id })
      return { _kind: "ok" as const, intent, failedGrantCount: 0 }
    }).pipe(
      Effect.catchTag("PrincipalNotFound", () => Effect.succeed({ _kind: "principal_not_found" as const })),
      // Surface the invitation error code so the UI can show a specific,
      // translated message (expired / already resolved / not yours).
      Effect.catchTag("AccessInvitationError", (e) => Effect.succeed({ _kind: e.code })),
      Effect.catchAll((e) => {
        console.error("[requests] invitation action failed:", e)
        return Effect.succeed({ _kind: "invitation_failed" as const })
      }),
    ),
  )

  if (result._kind === "ok") {
    return {
      success: true as const,
      message:
        result.intent === "acceptInvitation" ? ("invitation_accepted" as const) : ("invitation_declined" as const),
      ...(result.failedGrantCount > 0 ? { failedGrantCount: result.failedGrantCount } : {}),
    }
  }
  return { error: result._kind }
}

export async function action({ request }: Route.ActionArgs) {
  if (!isOriginAllowed(request.headers.get("Origin"))) {
    return Response.json({ error: "Invalid origin" }, { status: 403 })
  }

  const { getAuth } = await import("~/lib/auth.server")
  const auth = await getAuth(request)
  if (!auth.user || !auth.sub) {
    return { error: "not_authenticated" as const }
  }

  const formData = await request.formData()
  const parsed = decodeForm(RequestsActionSchema)(formData)
  if (Either.isLeft(parsed)) return { error: "invalid_form" as const }
  const { intent } = parsed.right

  if (intent === "cancel") return handleCancelRequest(parsed.right.requestId, auth.sub)
  if (intent === "acceptInvitation" || intent === "declineInvitation") {
    return handleInvitationIntent(intent, parsed.right.invitationId, auth.sub)
  }

  return { error: "unknown_intent" as const }
}

const statusBadge = (status: string): "default" | "success" | "warning" | "error" => {
  if (status === "pending") return "warning"
  if (status === "approved") return "success"
  if (status === "rejected") return "error"
  return "default"
}

export default function MyRequestsPage({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation()
  const { formatDate } = useDisplayFormat()
  const { requests, invitations } = loaderData
  const fetcher = useFetcher<typeof action>()
  // The consequential row actions (cancel a request, decline an invitation)
  // open a confirm dialog keyed by the row id instead of firing on one click.
  const [cancelId, setCancelId] = useState<string | null>(null)
  const [declineId, setDeclineId] = useState<string | null>(null)
  const dashboardData = useRouteLoaderData("routes/dashboard") as { user?: string; isAdmin?: boolean } | undefined
  const user = dashboardData?.user ?? ""
  const isAdmin = dashboardData?.isAdmin ?? false

  const data = (fetcher.data ?? null) as { success?: boolean; message?: string; error?: string } | null
  const busy = fetcher.state !== "idle"

  return (
    <PageShell maxWidth="lg" header={<Header user={user} isAdmin={isAdmin} />}>
      <Stack gap="md">
        {(data?.success || data?.error) && (
          <>
            {data?.success && (
              <Alert variant="success">
                {t(`requests.success.${data.message}`, { defaultValue: t("requests.cancelled") }) as string}
              </Alert>
            )}
            {data?.error && (
              <Alert variant="error">
                {t(`requests.error.${data.error}`, { defaultValue: t("requests.cancelFailed") }) as string}
              </Alert>
            )}
          </>
        )}

        {invitations.length > 0 && (
          <CardSection
            title={
              <>
                {t("requests.invitations.title")}
                <HelpPopover termKey="glossary.invitations" />
              </>
            }
          >
            <ScrollArea.Root>
              <ScrollArea.Viewport>
                <ScrollArea.Content>
                  <Table.Root>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>{t("requests.invitations.cols.application")}</Table.HeaderCell>
                        <Table.HeaderCell>{t("requests.invitations.cols.access")}</Table.HeaderCell>
                        <Table.HeaderCell>{t("requests.invitations.cols.invitedBy")}</Table.HeaderCell>
                        <Table.HeaderCell>{t("requests.invitations.cols.message")}</Table.HeaderCell>
                        <Table.HeaderCell>{t("requests.invitations.cols.action")}</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {invitations.map((inv) => (
                        <Table.Row key={inv.id}>
                          <Table.Cell>{inv.applicationName || inv.applicationId}</Table.Cell>
                          <Table.Cell>{inv.roleName ?? inv.entitlementName ?? <Text color="muted">—</Text>}</Table.Cell>
                          <Table.Cell>{inv.invitedByName ?? <Text color="muted">—</Text>}</Table.Cell>
                          <Table.Cell>
                            {inv.message ? (
                              inv.message.length > 60 ? (
                                inv.message.slice(0, 60) + "…"
                              ) : (
                                inv.message
                              )
                            ) : (
                              <Text color="muted">—</Text>
                            )}
                          </Table.Cell>
                          <Table.Cell>
                            <Inline gap="sm">
                              <fetcher.Form method="post">
                                <html.input type="hidden" name="intent" value="acceptInvitation" />
                                <html.input type="hidden" name="invitationId" value={inv.id} />
                                <Button type="submit" variant="primary" disabled={busy}>
                                  {t("requests.invitations.accept")}
                                </Button>
                              </fetcher.Form>
                              <Button
                                type="button"
                                variant="secondary"
                                disabled={busy}
                                onClick={() => setDeclineId(inv.id)}
                              >
                                {t("requests.invitations.decline")}
                              </Button>
                            </Inline>
                          </Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table.Root>
                </ScrollArea.Content>
              </ScrollArea.Viewport>
              <ScrollArea.Scrollbar orientation="horizontal">
                <ScrollArea.Thumb orientation="horizontal" />
              </ScrollArea.Scrollbar>
            </ScrollArea.Root>
          </CardSection>
        )}

        <CardSection
          title={
            <>
              {t("requests.title")}
              <HelpPopover termKey="glossary.myRequests" />
            </>
          }
          // Requesting access is what this page is for, so its control sits in
          // the section header where it is always in the same place — not
          // inside the list, where it would move or vanish as requests come
          // and go. The header no longer carries this action at all.
          action={
            <LinkButton href="/catalog" variant="primary">
              {t("header.requestAccess")}
            </LinkButton>
          }
        >
          <Stack gap="md">
            {requests.length === 0 ? (
              <EmptyState message={t("requests.empty")} />
            ) : (
              <ScrollArea.Root>
                <ScrollArea.Viewport>
                  <ScrollArea.Content>
                    <Table.Root>
                      <Table.Header>
                        <Table.Row>
                          <Table.HeaderCell>{t("requests.cols.status")}</Table.HeaderCell>
                          <Table.HeaderCell>{t("requests.cols.application")}</Table.HeaderCell>
                          <Table.HeaderCell>{t("requests.cols.role")}</Table.HeaderCell>
                          <Table.HeaderCell>{t("requests.cols.entitlement")}</Table.HeaderCell>
                          <Table.HeaderCell>{t("requests.cols.justification")}</Table.HeaderCell>
                          <Table.HeaderCell>{t("requests.cols.created")}</Table.HeaderCell>
                          <Table.HeaderCell>{t("requests.cols.action")}</Table.HeaderCell>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {requests.map((r) => (
                          <Table.Row key={r.id}>
                            <Table.Cell>
                              <Badge variant={statusBadge(r.status)}>{r.status}</Badge>
                            </Table.Cell>
                            <Table.Cell>{r.applicationName || r.applicationId}</Table.Cell>
                            <Table.Cell>{r.roleName ?? "—"}</Table.Cell>
                            <Table.Cell>{r.entitlementName ?? "—"}</Table.Cell>
                            <Table.Cell>
                              {r.justification ? (
                                r.justification.length > 60 ? (
                                  r.justification.slice(0, 60) + "…"
                                ) : (
                                  r.justification
                                )
                              ) : (
                                <Text color="muted">—</Text>
                              )}
                            </Table.Cell>
                            <Table.Cell>{formatDate(r.createdAt)}</Table.Cell>
                            <Table.Cell>
                              {r.status === "pending" && (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  disabled={busy}
                                  onClick={() => setCancelId(r.id)}
                                >
                                  {t("requests.cancel")}
                                </Button>
                              )}
                            </Table.Cell>
                          </Table.Row>
                        ))}
                      </Table.Body>
                    </Table.Root>
                  </ScrollArea.Content>
                </ScrollArea.Viewport>
                <ScrollArea.Scrollbar orientation="horizontal">
                  <ScrollArea.Thumb orientation="horizontal" />
                </ScrollArea.Scrollbar>
              </ScrollArea.Root>
            )}
          </Stack>
        </CardSection>
      </Stack>

      <ConfirmDialog
        open={cancelId !== null}
        onOpenChange={(open) => !open && setCancelId(null)}
        title={t("requests.cancelConfirmTitle")}
        confirmSlot={() => (
          <fetcher.Form method="post" onSubmit={() => setCancelId(null)}>
            <html.input type="hidden" name="intent" value="cancel" />
            <html.input type="hidden" name="requestId" value={cancelId ?? ""} />
            <Button type="submit" variant="secondary">
              {t("requests.cancel")}
            </Button>
          </fetcher.Form>
        )}
      >
        {t("requests.cancelConfirmBody")}
      </ConfirmDialog>

      <ConfirmDialog
        open={declineId !== null}
        onOpenChange={(open) => !open && setDeclineId(null)}
        title={t("requests.invitations.declineConfirmTitle")}
        confirmSlot={() => (
          <fetcher.Form method="post" onSubmit={() => setDeclineId(null)}>
            <html.input type="hidden" name="intent" value="declineInvitation" />
            <html.input type="hidden" name="invitationId" value={declineId ?? ""} />
            <Button type="submit" variant="secondary">
              {t("requests.invitations.decline")}
            </Button>
          </fetcher.Form>
        )}
      >
        {t("requests.invitations.declineConfirmBody")}
      </ConfirmDialog>
    </PageShell>
  )
}
