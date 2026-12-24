import { useEffect, useRef, type ReactElement, type ReactNode } from "react"
import { css, html } from "react-strict-dom"
import { useTranslation } from "react-i18next"
import { Form, useNavigation } from "react-router"
import { Effect } from "effect"
import { Button, Callout, LinkButton, Stack, StatusIcon, Text, Time } from "@greenharness/greenrack-ui"
import type { Route } from "./+types/cert.approve.$id"
import { CenteredCardPage } from "~/components/CenteredCardPage/CenteredCardPage"
import { StepHeading } from "~/components/CertWizard/CertWizardSteps"
import { ErrorCard } from "~/components/ErrorCard/ErrorCard"
import { colors } from "@greenharness/greenrack-tokens/tokens/colors.css"
import { radii, spacing } from "@greenharness/greenrack-tokens/tokens/spacing.css"
import { typeScale, typography } from "@greenharness/greenrack-tokens/tokens/typography.css"
import { FRESH_LOGIN_RETURN_PARAM, requireAuthForFreshPage, requireFreshLogin } from "~/lib/auth.server"
import type { FreshLoginPurpose } from "~/lib/auth.server"
import { config } from "~/lib/config.server"
import { formatDate } from "~/lib/datetime"
import { runEffect } from "~/lib/runtime.server"
import {
  approveRequest,
  denyRequest,
  findRenewalForOwner,
  type RenewalApproval,
} from "~/lib/workflows/cert-renew-by-possession.server"

const styles = css.create({
  // A long IPv6 address or serial must not widen the card on a narrow screen.
  wrapping: {
    overflowWrap: "anywhere",
  },
  // The code the person compares with the agent session leads the page (CodeFirst artboard).
  userCode: {
    margin: 0,
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.bgInset,
    color: colors.text,
    fontFamily: typography.fontFamilyMono,
    fontSize: typeScale.displaySm,
    letterSpacing: typeScale.letterSpacingWide,
    textAlign: "center",
  },
})

const pagePathOf = (id: string) => `/cert/approve/${encodeURIComponent(id)}`

const notFound = () => new Response("Not found", { status: 404 })

/**
 * Who may act on this request, in order: signed in, the owner (anyone else
 * gets the same 404 as an unknown id), and freshly signed in with a second
 * factor. `still-stale` when a fresh login was just asked for and did not hold.
 */
async function authorizeOwner(request: Request, id: string, purpose: FreshLoginPurpose) {
  const page = { pagePath: pagePathOf(id), purpose }
  const auth = await requireAuthForFreshPage(request, page)
  if (auth === "still-stale") return auth
  const userId = auth.user
  if (!userId) throw notFound()
  const renewal = await runEffect(findRenewalForOwner(id, userId).pipe(Effect.orDie))
  if (!renewal) throw notFound()
  const login = await requireFreshLogin(request, { ...page, since: renewal.createdAt })
  return login === "still-stale" ? login : { userId, renewal }
}

export async function loader({ params, request }: Route.LoaderArgs) {
  const authorized = await authorizeOwner(request, params.id, "view")
  if (authorized === "still-stale") return { view: "still-stale" as const, pagePath: pagePathOf(params.id) }
  const returnedFrom = new URL(request.url).searchParams.get(FRESH_LOGIN_RETURN_PARAM)
  return { view: "request" as const, renewal: authorized.renewal, signedInAgain: returnedFrom === "decide" }
}

export async function action({ params, request }: Route.ActionArgs) {
  // Exact: a sibling subdomain must not be able to approve.
  if (request.headers.get("Origin") !== new URL(config.homeUrl).origin) {
    throw new Response("Forbidden", { status: 403 })
  }
  const authorized = await authorizeOwner(request, params.id, "decide")
  // A `decide` redirects rather than answering stale.
  if (authorized === "still-stale") throw new Response("Forbidden", { status: 403 })

  const intent = (await request.formData()).get("intent")
  if (intent !== "approve" && intent !== "deny") throw new Response("Unknown intent", { status: 400 })
  const decide = intent === "approve" ? approveRequest : denyRequest

  return runEffect(
    decide(params.id, authorized.userId).pipe(
      // A request no longer pending is not a failure: the reloaded page shows its state.
      Effect.as({ failed: false }),
      Effect.catchAll((e) =>
        Effect.logError("[cert-approve] decision failed", { error: String(e) }).pipe(Effect.as({ failed: true })),
      ),
    ),
  )
}

function DecisionForm({ intent, submitting }: { intent: "approve" | "deny"; submitting: boolean }) {
  const { t } = useTranslation()
  return (
    <Form
      method="post"
      // One decision at a time: a second press while one is in flight sends nothing.
      onSubmit={(event) => {
        if (submitting) event.preventDefault()
      }}
    >
      <html.input type="hidden" name="intent" value={intent} />
      <Button
        type="submit"
        variant={intent === "approve" ? "primary" : "secondary"}
        fullWidth
        aria-disabled={submitting}
      >
        {t(intent === "approve" ? "certApprove.approve" : "certApprove.deny")}
      </Button>
    </Form>
  )
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Stack gap="xs">
      <Text variant="label" color="muted">
        {label}
      </Text>
      <html.div style={styles.wrapping}>{children}</html.div>
    </Stack>
  )
}

function PendingRequest({
  renewal,
  signedInAgain,
  failed,
}: {
  renewal: RenewalApproval
  signedInAgain: boolean
  failed: boolean
}) {
  const { t, i18n } = useTranslation()
  const submitting = useNavigation().state !== "idle"
  // UTC, so that the server and the browser render the same day.
  const expiryDate = formatDate(renewal.certificateExpiresAt, { locale: i18n.language, timezone: "UTC" })
  return (
    <Stack gap="lg">
      <StepHeading focus={false}>{t("certApprove.title")}</StepHeading>
      <html.p style={styles.userCode}>{renewal.userCode}</html.p>
      <Callout variant="warning" align="start">
        {t("certApprove.warning")}
      </Callout>
      {signedInAgain && <Callout variant="info">{t("certApprove.signedInAgain")}</Callout>}
      {failed && !submitting && (
        // Callout is a note, not a live region: the alert role announces each failure.
        <html.div role="alert">
          <Callout variant="error">{t("certApprove.failed")}</Callout>
        </html.div>
      )}
      <Stack gap="sm">
        <Detail label={t("certApprove.device")}>
          <Text>{renewal.deviceLabel ?? t("certApprove.unnamedDevice")}</Text>
        </Detail>
        <Detail label={t("certApprove.currentCertificate")}>
          <Stack gap="xs">
            <Text variant="code">{renewal.serialNumber}</Text>
            <Time dateTime={renewal.certificateExpiresAt}>
              {t("certApprove.certificateExpires", { date: expiryDate, count: renewal.daysUntilCertificateExpiry })}
            </Time>
          </Stack>
        </Detail>
        <Detail label={t("certApprove.requestedFrom")}>
          <Text variant="code">{renewal.requesterIp ?? t("certApprove.unknownAddress")}</Text>
        </Detail>
      </Stack>
      <Text as="p" color="muted">
        {t("certApprove.expiresIn", { count: renewal.minutesLeft })}
      </Text>
      <html.div aria-busy={submitting}>
        <Stack gap="sm">
          <DecisionForm intent="approve" submitting={submitting} />
          <DecisionForm intent="deny" submitting={submitting} />
        </Stack>
      </html.div>
    </Stack>
  )
}

function DecidedRequest({ state }: { state: "approved" | "denied" | "collected" }): ReactElement {
  const { t } = useTranslation()
  return (
    <CenteredCardPage>
      {state === "denied" ? (
        <StatusIcon name="x-circle" variant="info" />
      ) : (
        <StatusIcon name="check-done" variant="success" />
      )}
      <Stack gap="lg">
        <Stack gap="sm">
          <StepHeading focus>{t(`certApprove.${state}.title`)}</StepHeading>
          <Text as="p">{t(`certApprove.${state}.message`)}</Text>
        </Stack>
        <Callout variant={state === "denied" ? "info" : "success"}>{t("certApprove.closeTab")}</Callout>
      </Stack>
    </CenteredCardPage>
  )
}

function ExpiredRequest(): ReactElement {
  const { t } = useTranslation()
  const container = useRef<HTMLDivElement | null>(null)
  // The card's wrapper takes focus, as StepHeading's does in the decided states.
  useEffect(() => {
    container.current?.focus()
  }, [])
  return (
    <html.div ref={container} tabIndex={-1}>
      <ErrorCard
        icon="clock"
        tone="warning"
        title={t("certApprove.expired.title")}
        message={t("certApprove.expired.message")}
      />
    </html.div>
  )
}

export default function CertApprovePage({ loaderData, actionData }: Route.ComponentProps): ReactElement {
  const { t } = useTranslation()
  if (loaderData.view === "still-stale") {
    return (
      <ErrorCard
        title={t("certApprove.stale.title")}
        message={t("certApprove.stale.message")}
        action={
          <LinkButton href={loaderData.pagePath} variant="primary" fullWidth>
            {t("certApprove.stale.retry")}
          </LinkButton>
        }
      />
    )
  }
  const { renewal, signedInAgain } = loaderData
  switch (renewal.state) {
    case "pending":
      return (
        <CenteredCardPage>
          <PendingRequest renewal={renewal} signedInAgain={signedInAgain} failed={actionData?.failed === true} />
        </CenteredCardPage>
      )
    case "expired":
      return <ExpiredRequest />
    case "approved":
    case "denied":
    case "collected":
      return <DecidedRequest key={renewal.state} state={renewal.state} />
  }
}
