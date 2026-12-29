import { Fragment, useEffect, useRef, useState } from "react"
import { css, html } from "react-strict-dom"
import { useTranslation } from "react-i18next"
import { useFetcher } from "react-router"
import type { UserCertificate } from "~/shared/services/CertificateRepo.server"
import type { PresentedRevokedNotice } from "~/shared/workflows/presented-cert.server"
import { NEW_DEVICE_LIMIT, type DeviceBudget } from "./device-budget"
import type { DeviceResult } from "./device-mutations"
import { useFetcherToast } from "~/shared/useFetcherToast"
import { useDisplayFormat } from "~/shared/hooks/useDisplayFormat"
import { certErrorKey } from "./cert-errors"
import { canRetryRevocation, daysUntil, expiryStatus, isRevocationInFlight } from "~/shared/cert-status"
import { buildDeviceRows, renewalCooldownUntil, sortDeviceRows, type DeviceSort } from "./devices"
import { CardSection } from "~/shared/components/CardSection/CardSection"
import { QrCode } from "~/shared/components/QrCode/QrCode"
import { useCopyFeedback } from "~/shared/hooks/useCopyFeedback"
import {
  Alert,
  Dialog,
  Badge,
  Button,
  Callout,
  Inline,
  Input,
  ScrollArea,
  Spinner,
  Stack,
  Table,
  Text,
  Toggle,
  ToggleGroup,
  Tooltip,
  type ToastOptions,
} from "@greenharness/greenrack-ui"
import type { TranslateFn } from "~/shared/translate"

/**
 * Toast copy for a settled cert mutation. The list can be long enough that a
 * given row — or the section's own alerts — sits well off-screen from whatever
 * the user just clicked, so outcomes are announced where they're looking.
 */
function certToast(raw: unknown, t: TranslateFn): ToastOptions | null {
  const deviceResult = raw as DeviceResult | null
  if (!deviceResult) return null
  if ("certSent" in deviceResult) return { variant: "success", message: t("devices.success") }
  if ("certRevoked" in deviceResult) return { variant: "success", message: t("devices.list.revoked") }
  if ("certRenamed" in deviceResult) return { variant: "success", message: t("devices.list.renamed") }
  // A row's renew button has no inline cooldown text to fall back on the way
  // the section's "add a device" button does, so this has to be announced.
  if ("rateLimited" in deviceResult) return { variant: "error", message: t("devices.renewTooSoon") }
  if ("retrying" in deviceResult) return { variant: "error", message: t("devices.list.revokeFailedRetrying") }
  if ("certError" in deviceResult) return { variant: "error", message: t(certErrorKey(deviceResult.certError)) }
  if ("error" in deviceResult) return { variant: "error", message: t(certErrorKey(deviceResult.error)) }
  return null
}

const API_URL = "/devices"

/**
 * The QR keeps its own size constant so the pending placeholder can reserve
 * exactly the space the code will occupy — the dialog must not resize under
 * the user's eyes when the link arrives.
 */
const QR_SIZE = 224

const styles = css.create({
  qrSlot: {
    width: QR_SIZE,
    height: QR_SIZE,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
})

/**
 * What the claim dialog is showing. One click opens the dialog immediately —
 * every outcome then lands INSIDE it, because a disabled button and a muted
 * line of body text elsewhere on the page is not feedback: the click gets
 * swallowed and the user is told nothing.
 */
type ClaimState =
  | { kind: "pending" }
  | { kind: "ready"; revealToken: string; expiresAt: string; claimUrl: string }
  | { kind: "cooldown"; nextAvailable: string }
  | { kind: "error"; answeredError: string }
  /** The link went to the mailbox only (a device presenting a revoked
   *  certificate never gets it on screen: see emailOnlyWhileRevoked). */
  | { kind: "emailed" }

/**
 * The QR handoff for a freshly issued device certificate. The link is the
 * same single-use /cert/:token the email flow sends — here it's shown
 * directly so the NEW device can scan its way in without a mailbox on it.
 * The token is a bearer secret with a TTL: shown once to the authenticated
 * owner, gone when the dialog closes (it lives only in the action result).
 */
/** Where the link goes: on screen as a QR, or to the mailbox only (a revoked device). */
type ClaimDelivery = "qr" | "email"
/** What the link is for: a new device, or a renewed one's replacement certificate. */
type ClaimPurpose = "new" | "renewal"

/** The dialog's title for each state, by what the link is for and where it goes. */
const COOLDOWN_TITLE_KEYS: Record<ClaimPurpose, string> = {
  new: "devices.qr.cooldownTitle",
  renewal: "devices.qr.renewCooldownTitle",
}
const ERROR_TITLE_KEYS: Record<ClaimDelivery, string> = {
  qr: "devices.qr.errorTitle",
  email: "devices.qr.sendErrorTitle",
}
const LINK_TITLE_KEYS: Record<ClaimPurpose, string> = {
  new: "devices.qr.title",
  renewal: "devices.qr.renewTitle",
}
const PENDING_TITLE_KEYS: Record<ClaimDelivery, (purpose: ClaimPurpose) => string> = {
  qr: (purpose) => LINK_TITLE_KEYS[purpose],
  email: () => "devices.qr.sendingTitle",
}

function claimDialogTitleKey(state: ClaimState | null, delivery: ClaimDelivery, purpose: ClaimPurpose): string {
  if (state === null) return LINK_TITLE_KEYS[purpose]
  switch (state.kind) {
    case "cooldown":
      return COOLDOWN_TITLE_KEYS[purpose]
    case "error":
      return ERROR_TITLE_KEYS[delivery]
    case "emailed":
      return "devices.qr.emailedTitle"
    case "pending":
      return PENDING_TITLE_KEYS[delivery](purpose)
    case "ready":
      return LINK_TITLE_KEYS[purpose]
    default: {
      const unhandled: never = state
      return unhandled
    }
  }
}

type CopyState = "idle" | "copied" | "failed"
const COPY_LABEL_KEYS: Record<CopyState, string> = {
  idle: "devices.qr.copyLink",
  copied: "devices.qr.copied",
  failed: "devices.qr.copyFailed",
}

type EmailState = "idle" | "sending" | "sent"
const EMAIL_LABEL_KEYS: Record<EmailState, string> = {
  idle: "devices.qr.emailInstead",
  sending: "devices.qr.emailing",
  sent: "devices.qr.emailSent",
}

/** The dialog's two link actions — copy it, or email it — and what each one is doing. */
function useClaimLinkActions() {
  const { t } = useTranslation()
  const { copied, copyFailed, copy } = useCopyFeedback()
  // "Email me this link instead" — the SAME token goes out by mail; no second
  // certificate is minted and the per-user budget is untouched.
  const emailFetcher = useFetcher<DeviceResult>()
  // The dialog swallows the page behind it, so the send outcome (success or
  // "link not found") has to be announced from here.
  useFetcherToast(emailFetcher, { render: (d) => certToast(d, t) })
  const emailed = emailFetcher.data != null && "certSent" in emailFetcher.data
  const emailState: EmailState = emailed ? "sent" : emailFetcher.state !== "idle" ? "sending" : "idle"
  const copyState: CopyState = copyFailed ? "failed" : copied ? "copied" : "idle"
  return { copy, copyState, emailFetcher, emailState }
}

function ClaimLinkDialog({
  state,
  delivery,
  purpose,
  onClose,
  onRetry,
}: {
  state: ClaimState | null
  /** A renewal's link replaces an existing device's certificate: titles and cooldown say so. */
  purpose: ClaimPurpose
  /** "email": the link goes to the mailbox only — no QR, no copy, a sending state while it goes. */
  delivery: ClaimDelivery
  onClose: () => void
  onRetry: () => void
}) {
  const { t } = useTranslation()
  const { formatDateTime } = useDisplayFormat()
  const { copy, copyState, emailFetcher, emailState } = useClaimLinkActions()
  const renewal = purpose === "renewal"

  const emailOnly = delivery === "email"
  // What the status region says: only the email path has something to tell.
  let emailStatus: string | null = null
  if (state?.kind === "emailed") emailStatus = t("devices.qr.emailedBody")
  else if (emailOnly && state?.kind === "pending") emailStatus = t("devices.qr.sending")
  const title = t(claimDialogTitleKey(state, delivery, purpose))

  return (
    <Dialog.Root
      open={state !== null}
      onOpenChange={(o) => {
        if (!o) onClose()
      }}
    >
      <Dialog.Portal size="sm">
        <Dialog.Header>
          <Dialog.Title>{title}</Dialog.Title>
        </Dialog.Header>
        <Dialog.Body>
          {state?.kind === "cooldown" && (
            <Stack gap="md">
              <Text as="p">
                {t(renewal ? "devices.qr.renewCooldownBody" : "devices.qr.cooldownBody", {
                  time: formatDateTime(state.nextAvailable),
                  limit: NEW_DEVICE_LIMIT,
                })}
              </Text>
            </Stack>
          )}

          {/* One polite live region for as long as the dialog is open, so the
              change to "emailed" is announced from a node already there. The
              server may email even when the page did not ask (a status it
              could not settle), so it is there, empty, beside the QR too. */}
          <Stack gap="md" align="center">
            <html.div role="status">
              {emailStatus !== null && (
                <Stack gap="xs">
                  <Text as="p">{emailStatus}</Text>
                  <Text as="p" variant="bodySm" color="muted">
                    {t(emailOnly ? "devices.qr.emailReasonRevoked" : "devices.qr.emailReasonNeutral")}
                  </Text>
                </Stack>
              )}
            </html.div>
            {emailOnly && state?.kind === "pending" && <Spinner size="lg" />}
          </Stack>

          {state?.kind === "error" && (
            <Stack gap="md">
              <Alert variant="error">{t(certErrorKey(state.answeredError))}</Alert>
              <Inline gap="sm" align="center">
                <Button variant="secondary" size="small" onClick={onRetry}>
                  {t("devices.qr.retry")}
                </Button>
              </Inline>
            </Stack>
          )}

          {!emailOnly && (state?.kind === "pending" || state?.kind === "ready") && (
            <Stack gap="md" align="center">
              <Text as="p" variant="bodySm" color="muted">
                {state.kind === "ready" ? t("devices.qr.hint") : t("devices.qr.preparing")}
              </Text>
              {/* The placeholder occupies exactly the QR's footprint, so the
                  code appears in place instead of shoving the dialog around.
                  The Spinner takes no `label`: the visible line above already
                  says it, and the DS renders that label sr-only, so passing it
                  would announce the same sentence twice. */}
              <html.div style={styles.qrSlot}>
                {state.kind === "ready" ? (
                  <QrCode value={state.claimUrl} label={t("devices.qr.alt")} size={QR_SIZE} />
                ) : (
                  <Spinner size="lg" />
                )}
              </html.div>
              {/* The certificate only installs from the right browser; the
                  camera app opens the user's default one, which may not be it.
                  Opening it elsewhere burns the one-time password, so this
                  sits above the actions, not in the fine print. */}
              <Callout variant="warning" align="start">
                <Stack gap="xs">
                  <Text as="p">{t("devices.qr.browserHint")}</Text>
                  <Text as="p" variant="bodySm">
                    {t("devices.qr.browserHintIos")}
                  </Text>
                  <Text as="p" variant="bodySm">
                    {t("devices.qr.browserHintAndroid")}
                  </Text>
                </Stack>
              </Callout>
              <Inline gap="sm" align="center">
                <Button
                  variant="secondary"
                  size="small"
                  disabled={state.kind !== "ready"}
                  onClick={() => state.kind === "ready" && copy(state.claimUrl)}
                >
                  {t(COPY_LABEL_KEYS[copyState])}
                </Button>
                <Button
                  variant="secondary"
                  size="small"
                  disabled={state.kind !== "ready" || emailState !== "idle"}
                  onClick={() => {
                    if (state.kind === "ready")
                      emailFetcher.submit(
                        { intent: "emailRevealLink", revealToken: state.revealToken },
                        { method: "post", action: API_URL },
                      )
                  }}
                >
                  {t(EMAIL_LABEL_KEYS[emailState])}
                </Button>
              </Inline>
              <Text as="p" variant="bodySm" color="muted">
                {state.kind === "ready" ? t("devices.qr.expiry", { time: formatDateTime(state.expiresAt) }) : null}
              </Text>
              <Text as="p" variant="bodySm" color="muted">
                {t(renewal ? "devices.qr.renewNameHint" : "devices.qr.nameHint")}
              </Text>
            </Stack>
          )}
        </Dialog.Body>
        <Dialog.Footer>
          <Button variant="primary" onClick={onClose}>
            {state?.kind === "ready" ? t("common.done") : t("common.close")}
          </Button>
        </Dialog.Footer>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function ExpiryBadge({ expiresAt }: { expiresAt: string }) {
  const { t } = useTranslation()
  const status = expiryStatus(expiresAt)
  if (status === "expired") {
    return (
      <Badge variant="error" size="sm">
        {t("devices.list.expired")}
      </Badge>
    )
  }
  if (status === "imminent") {
    return (
      <Badge variant="error" size="sm">
        {t("devices.list.expiresInDays", { count: Math.max(daysUntil(expiresAt), 0) })}
      </Badge>
    )
  }
  if (status === "soon") {
    return (
      <Badge variant="warning" size="sm">
        {t("devices.list.expiresInDays", { count: daysUntil(expiresAt) })}
      </Badge>
    )
  }
  return null
}

/**
 * Revoke control, shared by a device's current certificate and the ones it
 * superseded. A pending revocation is retried by the sweeper; an abandoned
 * one (a permanent CA refusal, or the attempt cap) is not, so the retry has
 * to be offered here.
 */
function RevokeCell({ cert, onRevoked }: { cert: UserCertificate; onRevoked: () => void }) {
  const { t } = useTranslation()
  const [confirming, setConfirming] = useState(false)
  const fetcher = useFetcher<DeviceResult>()
  useFetcherToast(fetcher, { render: (d) => certToast(d, t) })
  const isSubmitting = fetcher.state !== "idle"
  // Closing the confirm step removes its focused button, and the
  // revalidation can then turn the row pending, removing the Revoke button
  // too. Each time, focus goes to whichever control the cell still shows,
  // and only when the page has lost it, so a person who moved on keeps it.
  const triggerRef = useRef<HTMLButtonElement>(null)
  const pendingRef = useRef<HTMLSpanElement>(null)
  const wasConfirming = useRef(false)
  const restoreFocus = useRef(false)
  useEffect(() => {
    if (confirming) restoreFocus.current = false
    else if (wasConfirming.current) restoreFocus.current = true
    wasConfirming.current = confirming
    if (!restoreFocus.current) return
    const focusLost = !document.activeElement || document.activeElement === document.body
    const target = triggerRef.current ?? pendingRef.current
    if (target && focusLost) target.focus()
    // The status text is where this flow ends.
    if (target === pendingRef.current) restoreFocus.current = false
  }, [confirming, cert.revokeState])

  // The revalidation a revoke triggers drops the row from the loader data
  // anyway; telling the parent lets it hide until that lands.
  const [handled, setHandled] = useState<DeviceResult | undefined>(undefined)
  if (fetcher.data !== handled) {
    setHandled(fetcher.data)
    if (fetcher.data != null && "certRevoked" in fetcher.data) onRevoked()
    // Any settled answer ends the confirm step: a refusal leaves nothing to
    // confirm, and a failed CA call leaves the row pending, so "Yes, revoke"
    // must not stay on screen for it.
    if (fetcher.data != null) setConfirming(false)
  }
  // A state change no answer of this cell caused (another tab, the sweeper)
  // also ends the confirm step, so it cannot come back unasked.
  const [seenState, setSeenState] = useState(cert.revokeState)
  if (cert.revokeState !== seenState) {
    setSeenState(cert.revokeState)
    setConfirming(false)
  }

  // A row the revalidation has turned pending shows that, even mid-confirm:
  // "Yes, revoke" must not come back on it.
  if (cert.revokeState === "pending") {
    return (
      <html.span ref={pendingRef} tabIndex={-1}>
        <Text variant="bodySm" color="muted">
          {t("devices.list.revoking")}
        </Text>
      </html.span>
    )
  }
  if (confirming) {
    return (
      <Inline gap="sm">
        <fetcher.Form method="post" action={API_URL}>
          <html.input type="hidden" name="intent" value="revokeCert" />
          <html.input type="hidden" name="serialNumber" value={cert.serialNumber} />
          <Button type="submit" variant="danger" size="small" disabled={isSubmitting}>
            {isSubmitting ? t("devices.list.revoking") : t("devices.list.revokeYes")}
          </Button>
        </fetcher.Form>
        <Button variant="secondary" size="small" onClick={() => setConfirming(false)}>
          {t("common.cancel")}
        </Button>
      </Inline>
    )
  }
  // An expired failed revocation has nothing left to retry: offer no action.
  // The text is where focus lands after the refusal that brought the
  // row here, instead of falling to the page.
  if (cert.revokeState === "failed" && !canRetryRevocation(cert, new Date())) {
    return (
      <html.span ref={pendingRef} tabIndex={-1}>
        <Text variant="bodySm" color="muted">
          {t("devices.list.nothingToRevoke")}
        </Text>
      </html.span>
    )
  }
  return (
    <Button ref={triggerRef} variant="danger" size="small" onClick={() => setConfirming(true)}>
      {cert.revokeState === "failed" ? t("devices.list.revokeFailed") : t("devices.list.revoke")}
    </Button>
  )
}

/**
 * A certificate that a renewal replaced. It stays usable until the
 * replacement's reveal link is opened, so it is shown — muted, beneath its
 * device — rather than hidden: the user may still have it installed, and
 * revoking it by hand is the only way out if the renewal email was lost.
 */
function SupersededRow({ cert }: { cert: UserCertificate }) {
  const { t } = useTranslation()
  const { formatDate } = useDisplayFormat()
  const [revoked, setRevoked] = useState(false)

  if (revoked) return null

  return (
    <Table.Row>
      <Table.Cell>
        <Text as="span" color="muted" variant="bodySm">
          {t("devices.replaced")}
        </Text>
      </Table.Cell>
      <Table.Cell>
        <Tooltip.Root content={cert.serialNumber}>
          <Tooltip.Trigger>
            <Text as="span" variant="code">
              {cert.serialNumber.slice(-8)}
            </Text>
          </Tooltip.Trigger>
        </Tooltip.Root>
      </Table.Cell>
      <Table.Cell>
        <Text as="span" color="muted" variant="bodySm">
          {formatDate(cert.issuedAt)}
        </Text>
      </Table.Cell>
      <Table.Cell>
        <Text as="span" color="muted" variant="bodySm">
          {formatDate(cert.expiresAt)}
        </Text>
      </Table.Cell>
      <Table.Cell>
        <RevokeCell cert={cert} onRevoked={() => setRevoked(true)} />
      </Table.Cell>
    </Table.Row>
  )
}

function DeviceRow({
  cert,
  certificates,
  onRenew,
  renewDisabled,
}: {
  cert: UserCertificate
  certificates: UserCertificate[]
  /** Opens the QR dialog for this device's replacement certificate. */
  onRenew: (serialNumber: string) => void
  renewDisabled: boolean
}) {
  const { t } = useTranslation()
  const { formatDate, formatDateTime } = useDisplayFormat()
  const [renaming, setRenaming] = useState(false)
  const [revoked, setRevoked] = useState(false)
  // Optimistic device label: the submitted value shows while the rename is in
  // flight or once the server confirmed it — otherwise `cert.label` stays the
  // source of truth, so a loader revalidation can never render a stale label.
  const [pendingLabel, setPendingLabel] = useState<{ value: string | null } | null>(null)
  const fetcher = useFetcher<DeviceResult>()
  useFetcherToast(fetcher, { render: (d) => certToast(d, t) })
  const isSubmitting = fetcher.state !== "idle"
  const renamed = fetcher.data != null && "certRenamed" in fetcher.data
  const label = pendingLabel && (isSubmitting || renamed) ? pendingLabel.value : cert.label

  if (revoked) return null

  const status = expiryStatus(cert.expiresAt)
  const atRisk = status === "expired" || status === "imminent"
  const cooldownUntil = renewalCooldownUntil(cert, certificates)
  // A revocation under way leaves RevokeCell as the row's only action: the
  // server refuses to renew such a certificate.
  const renewable = !isRevocationInFlight(cert)

  return (
    <Table.Row>
      <Table.Cell>
        {renaming ? (
          <fetcher.Form
            method="post"
            action={API_URL}
            onSubmit={(e) => {
              const fd = new FormData(e.currentTarget)
              const next = ((fd.get("label") as string) ?? "").trim() || null
              setPendingLabel({ value: next })
              setRenaming(false)
            }}
          >
            <html.input type="hidden" name="intent" value="renameCert" />
            <html.input type="hidden" name="serialNumber" value={cert.serialNumber} />
            <Inline gap="sm">
              <Input
                name="label"
                defaultValue={label ?? ""}
                placeholder={t("devices.devicePlaceholder")}
                maxLength={64}
              />
              <Button type="submit" variant="primary" size="small" disabled={isSubmitting}>
                {t("common.save")}
              </Button>
              <Button type="button" variant="secondary" size="small" onClick={() => setRenaming(false)}>
                {t("common.cancel")}
              </Button>
            </Inline>
          </fetcher.Form>
        ) : (
          <Inline gap="sm" align="center">
            {label ? (
              <Text as="span">{label}</Text>
            ) : (
              <Text as="span" color="muted">
                {t("devices.list.unnamed")}
              </Text>
            )}
            {/* UA-observed device kind, captured at claim time in its own
                column — survives renames, so "perso" is still knowably an
                iPhone. Hidden when it would just repeat the label. */}
            {cert.claimedPlatform && cert.claimedPlatform !== label && (
              <Text as="span" variant="bodySm" color="muted">
                {cert.claimedPlatform}
              </Text>
            )}
            <Button type="button" variant="link" size="small" onClick={() => setRenaming(true)}>
              {t("devices.list.rename")}
            </Button>
          </Inline>
        )}
      </Table.Cell>
      <Table.Cell>
        <Tooltip.Root content={cert.serialNumber}>
          <Tooltip.Trigger>
            <Text as="span" variant="code">
              {cert.serialNumber.slice(-8)}
            </Text>
          </Tooltip.Trigger>
        </Tooltip.Root>
      </Table.Cell>
      <Table.Cell>{formatDate(cert.issuedAt)}</Table.Cell>
      <Table.Cell>
        <Inline gap="sm">
          <Text as="span">{formatDate(cert.expiresAt)}</Text>
          <ExpiryBadge expiresAt={cert.expiresAt} />
        </Inline>
      </Table.Cell>
      <Table.Cell>
        <Stack gap="sm">
          <Inline gap="sm">
            {/* Promoted only when the certificate is actually at risk — a
                renew button competing with revoke on every healthy row is
                noise, but on an expiring one it IS the next step. The click
                opens the same QR dialog a new device gets: the replacement
                is claimed from the device itself or by scanning. */}
            {renewable && (
              <Button
                type="button"
                size="small"
                variant={atRisk ? "primary" : "secondary"}
                disabled={isSubmitting || renewDisabled || cooldownUntil !== null}
                onClick={() => onRenew(cert.serialNumber)}
              >
                {t("devices.renew")}
              </Button>
            )}
            <RevokeCell cert={cert} onRevoked={() => setRevoked(true)} />
          </Inline>
          {renewable && cooldownUntil !== null && (
            <Text variant="bodySm" color="muted">
              {t("devices.renewNextAvailable", { time: formatDateTime(cooldownUntil) })}
            </Text>
          )}
        </Stack>
      </Table.Cell>
    </Table.Row>
  )
}

function claimStateFrom(
  session: { blockedUntil: string | null } | null,
  answer: DeviceResult | undefined,
): ClaimState | null {
  if (session === null) return null
  if (session.blockedUntil !== null) return { kind: "cooldown", nextAvailable: session.blockedUntil }
  if (answer === undefined) return { kind: "pending" }
  if ("certLinkReady" in answer) {
    return { kind: "ready", revealToken: answer.revealToken, expiresAt: answer.expiresAt, claimUrl: answer.claimUrl }
  }
  if ("rateLimited" in answer) return { kind: "cooldown", nextAvailable: answer.nextAvailable }
  if ("certSent" in answer) return { kind: "emailed" }
  if ("certError" in answer) return { kind: "error", answeredError: answer.certError }
  if ("error" in answer) return { kind: "error", answeredError: answer.error }
  return { kind: "pending" }
}

/** What stands in for the revoked certificate, and how to get the browser to offer it. */
const REPLACED_BY_KEYS: Record<
  NonNullable<PresentedRevokedNotice["replacedBy"]>,
  { sentence: string; restart: string }
> = {
  renewal: {
    sentence: "devices.presentedRevoked.replacedByRenewal",
    restart: "devices.presentedRevoked.restartRenewal",
  },
  other: {
    sentence: "devices.presentedRevoked.replacedByOther",
    restart: "devices.presentedRevoked.restartOther",
  },
}

/** What to do otherwise, by whether a setup waits and whether another certificate may already be here. */
const REMEDY_KEYS = {
  noSetup: { none: "devices.presentedRevoked.addNew", replaced: "devices.presentedRevoked.addOtherwise" },
  waitingSetup: { none: "devices.presentedRevoked.pending", replaced: "devices.presentedRevoked.pendingOtherwise" },
} as const

/** The paragraphs of the revoked-certificate warning: what happened, then what to do, in order. */
function RevokedNotice({ notice, setup }: { notice: PresentedRevokedNotice; setup: keyof typeof REMEDY_KEYS }) {
  const { t } = useTranslation()
  const { formatDateTime } = useDisplayFormat()
  const date = formatDateTime(notice.revokedAt)
  const { label, replacedBy } = notice
  const happened = label
    ? t("devices.presentedRevoked.bodyLabelled", { date, label })
    : t("devices.presentedRevoked.body", { date })
  return (
    <>
      <Text as="p">{replacedBy === null ? happened : `${happened} ${t(REPLACED_BY_KEYS[replacedBy].sentence)}`}</Text>
      {replacedBy !== null && <Text as="p">{t(REPLACED_BY_KEYS[replacedBy].restart)}</Text>}
      <Text as="p">
        {`${t(REMEDY_KEYS[setup][replacedBy === null ? "none" : "replaced"])} ${t("devices.presentedRevoked.emailReason")}`}
      </Text>
    </>
  )
}

export function DevicesSection({
  budget,
  certificates,
  pendingClaim = null,
  presentedRevoked = null,
  certificatesFailed = false,
  pendingClaimFailed = false,
}: {
  /** Live new-device slots — see ~/slices/certificates/device-budget. */
  budget: DeviceBudget
  certificates: UserCertificate[]
  /** A device setup still waiting to be claimed — expiry only; the link
   *  itself is fetched by an explicit POST, never served in loader data. */
  pendingClaim?: { expiresAt: string } | null
  /** The certificate this device presented, when it is one of the user's
   *  own and revoked (see ~/shared/workflows/presented-cert.server). */
  presentedRevoked?: PresentedRevokedNotice | null
  /** The certificate list could not be read: say so instead of "no devices". */
  certificatesFailed?: boolean
  /** Whether a setup is pending could not be read: issuing is held back, since a second claim would spend the budget. */
  pendingClaimFailed?: boolean
}) {
  const { t } = useTranslation()
  const { formatDateTime } = useDisplayFormat()
  const fetcher = useFetcher<DeviceResult>()
  const [sort, setSort] = useState<DeviceSort>("name")

  const isSubmitting = fetcher.state !== "idle"
  const rows = sortDeviceRows(buildDeviceRows(certificates), sort)

  // One dialog session per click. `staleData` is whatever the fetcher was
  // holding when this session opened, so a previous session's answer is never
  // mistaken for this one's; `blockedUntil` is set when the click never
  // reached the server because the client already knew about the cooldown.
  // Both are frozen at open time — the revalidation that follows a successful
  // issue moves the cooldown forward, and a live read would flip an
  // already-open QR dialog into "come back tomorrow".
  const [session, setSession] = useState<{
    staleData: DeviceResult | undefined
    blockedUntil: string | null
    /** What opened the dialog: "Try again" repeats THIS, never another action
     *  (re-sending a waiting link must not issue a new certificate). */
    intent: "issueCert" | "showClaimLink" | "renewCert"
    /** The certificate being replaced, for a renewal. */
    serialNumber?: string
    /** Where the page asked the link to go, frozen like the rest: a
     *  revalidation must not change what an open dialog says. */
    delivery: "link" | "email"
  } | null>(null)

  // A device presenting its revoked certificate gets the link by email only;
  // the server enforces it, the page just asks for what it will get.
  const requestDelivery = presentedRevoked !== null ? "email" : "link"

  const submitIntent = (intent: "issueCert" | "showClaimLink" | "renewCert", serialNumber?: string) => {
    // Every caller opens its session with this same value in the same event.
    const fields = { intent, delivery: requestDelivery }
    fetcher.submit(serialNumber === undefined ? fields : { ...fields, serialNumber }, {
      method: "post",
      action: API_URL,
    })
  }

  // The button never swallows a click: the dialog opens first, and whatever
  // happens next (link, cooldown, failure) is shown there. Reading the
  // cooldown here rather than at render time keeps it honest to the moment of
  // the click without re-rendering on a timer.
  const openClaimDialog = () => {
    const full = budget.used >= budget.limit && budget.nextAvailable !== null
    setSession({
      staleData: fetcher.data,
      blockedUntil: full ? budget.nextAvailable : null,
      intent: "issueCert",
      delivery: requestDelivery,
    })
    if (!full) submitIntent("issueCert")
  }

  // A renewal spends no new-device slot, so the budget gate does not apply;
  // the server's per-device cooldown answers inside the dialog.
  const openRenewDialog = (serialNumber: string) => {
    setSession({
      staleData: fetcher.data,
      blockedUntil: null,
      intent: "renewCert",
      serialNumber,
      delivery: requestDelivery,
    })
    submitIntent("renewCert", serialNumber)
  }

  const retry = () => {
    const intent = session?.intent ?? "issueCert"
    setSession({
      staleData: fetcher.data,
      blockedUntil: null,
      intent,
      serialNumber: session?.serialNumber,
      delivery: requestDelivery,
    })
    submitIntent(intent, session?.serialNumber)
  }

  // Resume an interrupted setup: same certificate, fresh link, no budget
  // spent. Opens the same dialog so there is one place a claim link lives.
  const resumeClaim = () => {
    setSession({ staleData: fetcher.data, blockedUntil: null, intent: "showClaimLink", delivery: requestDelivery })
    submitIntent("showClaimLink")
  }

  // Only THIS session's answer counts — `fetcher.data` outlives the dialog.
  const sessionResult = session !== null && fetcher.data !== session.staleData ? fetcher.data : undefined
  const claimState = claimStateFrom(session, sessionResult)

  // Ambient hint so the limit is visible BEFORE the click too; the dialog is
  // what explains it after one.
  const atLimit = budget.used >= budget.limit && budget.nextAvailable !== null

  return (
    <CardSection
      title={t("devices.heading")}
      // Adding a device is what this page is for, so its control sits in the
      // section header where it is always in the same place — not under a list
      // whose length varies, where it drifts off-screen as devices accumulate.
      action={
        // ONE click: issuing is the whole point of the button, so it issues —
        // the QR dialog that follows is the confirmation surface (and offers
        // "email me this link" for the same token). Cooldown still gates it.
        <Button variant="primary" disabled={isSubmitting || pendingClaimFailed} onClick={openClaimDialog}>
          {t("devices.newCert")}
        </Button>
      }
    >
      <Stack gap="md">
        {certificatesFailed && <Alert variant="error">{t("devices.list.loadFailed")}</Alert>}
        {pendingClaimFailed && <Alert variant="error">{t("devices.pending.checkFailed")}</Alert>}

        <Text as="p" color="muted">
          {t("devices.description")}
        </Text>

        {/* This device is still presenting a certificate duro revoked: say so,
            and offer the way to a new one right here (on a phone the header
            button can be off-screen). With a setup already waiting, resuming it
            is the one remedy: a second claim would spend the budget. */}
        {presentedRevoked !== null && (
          <Alert variant="warning">
            <Stack gap="sm">
              <RevokedNotice notice={presentedRevoked} setup={pendingClaim === null ? "noSetup" : "waitingSetup"} />
              {pendingClaim === null && (
                <Inline gap="sm">
                  {/* Default size, not small: this is the phone path, and the
                      larger target is easier to hit there. */}
                  <Button variant="secondary" disabled={isSubmitting || pendingClaimFailed} onClick={openClaimDialog}>
                    {t("devices.presentedRevoked.action")}
                  </Button>
                </Inline>
              )}
            </Stack>
          </Alert>
        )}

        {atLimit && budget.nextAvailable !== null && (
          <Text as="p" variant="bodySm" color="muted">
            {t("devices.nextAvailable", { time: formatDateTime(budget.nextAvailable) })}
          </Text>
        )}

        {/* The link outlives the dialog that showed it: closing the QR used to
            strand a perfectly good setup server-side while the user was told
            to wait a day. */}
        {pendingClaim !== null && (
          <Alert variant="info">
            <Stack gap="sm">
              <Text as="p">{t("devices.pending.body", { time: formatDateTime(pendingClaim.expiresAt) })}</Text>
              <Inline gap="sm">
                {/* Default size on both paths, like the revoked-cert action
                    above: the page's calls to action share one size. */}
                <Button variant="secondary" disabled={isSubmitting} onClick={resumeClaim}>
                  {presentedRevoked !== null ? t("devices.pending.emailAction") : t("devices.pending.action")}
                </Button>
              </Inline>
            </Stack>
          </Alert>
        )}

        <ClaimLinkDialog
          state={claimState}
          delivery={session?.delivery === "email" ? "email" : "qr"}
          purpose={session?.intent === "renewCert" ? "renewal" : "new"}
          onClose={() => setSession(null)}
          onRetry={retry}
        />

        {rows.length > 0 && (
          <>
            <Inline gap="sm" align="center">
              <Text as="span" variant="bodySm" color="muted">
                {t("devices.sort.label")}
              </Text>
              <ToggleGroup size="small" value={[sort]} onValueChange={(v) => setSort((v[0] as DeviceSort) ?? "name")}>
                <Toggle value="name">{t("devices.sort.name")}</Toggle>
                <Toggle value="expiry">{t("devices.sort.expiry")}</Toggle>
              </ToggleGroup>
            </Inline>
            <ScrollArea.Root>
              <ScrollArea.Viewport>
                <ScrollArea.Content>
                  <Table.Root>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>{t("devices.list.device")}</Table.HeaderCell>
                        <Table.HeaderCell>{t("devices.list.serial")}</Table.HeaderCell>
                        <Table.HeaderCell>{t("devices.list.issued")}</Table.HeaderCell>
                        <Table.HeaderCell>{t("devices.list.expires")}</Table.HeaderCell>
                        <Table.HeaderCell>{t("common.actions")}</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {rows.map((row) => (
                        <Fragment key={row.current.id}>
                          <DeviceRow
                            cert={row.current}
                            certificates={certificates}
                            onRenew={openRenewDialog}
                            renewDisabled={pendingClaimFailed}
                          />
                          {row.superseded.map((old) => (
                            <SupersededRow key={old.id} cert={old} />
                          ))}
                        </Fragment>
                      ))}
                    </Table.Body>
                  </Table.Root>
                </ScrollArea.Content>
              </ScrollArea.Viewport>
              <ScrollArea.Scrollbar orientation="horizontal">
                <ScrollArea.Thumb orientation="horizontal" />
              </ScrollArea.Scrollbar>
            </ScrollArea.Root>
          </>
        )}

        {rows.length === 0 && !certificatesFailed && (
          <Text as="p" color="muted" variant="bodySm">
            {t("devices.list.empty")}
          </Text>
        )}
      </Stack>
    </CardSection>
  )
}
