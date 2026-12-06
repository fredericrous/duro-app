import type { FetcherWithComponents } from "react-router"
import { useFetcher } from "react-router"
import { html } from "react-strict-dom"
import { Badge, Button, Checkbox, List } from "@greenharness/greenrack-ui"
import { DetailSurface } from "~/components/admin/AdminDetailSurface"
import type { UserCertificate } from "~/lib/services/CertificateRepo.server"
import { canRetryRevocation, certStatus, statusVariant } from "~/lib/cert-status"
import { useFetcherToast } from "~/lib/useFetcherToast"

/** The serial as the row shows it, so the spoken name matches the visible text. */
const shortSerial = (serialNumber: string | undefined) => (serialNumber ?? "").slice(0, 16)

/**
 * Posts `revokeCert` for one serial through the row's fetcher. On a `failed`
 * row the same request is a Retry: the pending mark resets the attempt count,
 * so a revocation the sweeper abandoned is retried again (and audited as a
 * re-arm).
 */
function CertRevokeButton({
  fetcher,
  serialNumber,
  label,
  accessibleLabel,
  t,
}: {
  fetcher: FetcherWithComponents<unknown>
  serialNumber: string
  label: string
  accessibleLabel?: string
  t: (key: string) => string
}) {
  const isRevoking = fetcher.state !== "idle"
  return (
    // The panel renders under the admin layout (DetailPanel or Drawer), not
    // under the identities route that built it: name the action, or the
    // fetcher posts to /admin, which has none ("Method Not Allowed").
    <fetcher.Form method="post" action="/admin/identities">
      <html.input type="hidden" name="intent" value="revokeCert" />
      <html.input type="hidden" name="serialNumber" value={serialNumber} />
      <Button
        type="submit"
        variant="danger"
        size="small"
        disabled={isRevoking}
        // While the request runs the visible text is "Revoking…", so that is
        // the name: a spoken name that no longer matches the label is WCAG 2.5.3.
        aria-label={isRevoking ? undefined : accessibleLabel}
      >
        {isRevoking ? t("admin.users.actions.revoking") : label}
      </Button>
    </fetcher.Form>
  )
}

/**
 * The status a row shows. A failed row past its expiry has nothing left to
 * revoke (the server refuses it), so it reads as expired. `now` is the panel's
 * render time: a Retry offered before expiry is refused after it.
 */
function rowStatus(cert: UserCertificate, now: Date) {
  const raw = certStatus(cert)
  return raw === "failed" && !canRetryRevocation(cert, now) ? "expired" : raw
}

/**
 * One certificate row. It owns the row's fetcher and its toast and stays
 * mounted (keyed by cert.id) whatever the status, so a Revoke result that
 * arrives after the revalidation turned the row pending or failed still
 * toasts, even though the button that posted it is gone.
 */
function CertRow({
  cert,
  now,
  selected,
  toggleCert,
  t,
}: {
  cert: UserCertificate
  now: Date
  selected: boolean
  toggleCert: (serialNumber: string) => void
  t: (key: string, opts?: Record<string, unknown>) => string
}) {
  const fetcher = useFetcher()
  // A Retry whose CA call fails again is the expected outcome while the CA
  // is down: the row goes back to the sweeper, so say so. Any other error
  // (not found, already revoked, forbidden) is shown as the action words it.
  useFetcherToast(fetcher, {
    render: (data) => {
      if (data == null || typeof data !== "object" || !("error" in data)) return null
      if ("retrying" in data && data.retrying === true) {
        return { variant: "error", message: t("admin.users.certs.revokeFailedRetrying") }
      }
      // A stale panel can still offer Retry on a row that has since expired.
      if ("reason" in data && data.reason === "expired") {
        return { variant: "error", message: t("admin.users.certs.revokeExpired") }
      }
      // A permanent CA refusal: the sweeper will not retry it, so no promise.
      if ("reason" in data && data.reason === "abandoned") {
        return { variant: "error", message: t("admin.users.certs.revokeAbandoned") }
      }
      return { variant: "error", message: String(data.error) }
    },
  })
  // A failed row past its expiry has nothing left to revoke: show it as expired.
  const status = rowStatus(cert, now)
  const isActive = status === "active"
  const canRetry = canRetryRevocation(cert, now)
  return (
    // The Checkbox alone toggles: a row onClick too would receive the
    // checkbox's bubbled click and undo its change.
    <List.Item selected={selected} disabled={!isActive && !canRetry}>
      {isActive && (
        <Checkbox checked={selected} onChange={() => toggleCert(cert.serialNumber)} aria-label={cert.serialNumber} />
      )}
      <List.Content>
        <List.Text>{cert.serialNumber?.slice(0, 16)}...</List.Text>
        <List.Description>
          {t("admin.users.certs.issued")}: {new Date(cert.issuedAt).toLocaleDateString()} ·{" "}
          {t("admin.users.certs.expires")}: {new Date(cert.expiresAt).toLocaleDateString()}
        </List.Description>
      </List.Content>
      <List.Actions>
        <Badge variant={statusVariant(status)} size="sm">
          {t(`admin.users.certs.${status}`)}
        </Badge>
        {isActive && (
          <CertRevokeButton
            fetcher={fetcher}
            serialNumber={cert.serialNumber}
            label={t("admin.users.certs.revokeCert")}
            accessibleLabel={t("admin.users.certs.revokeCertSerial", {
              serial: shortSerial(cert.serialNumber),
            })}
            t={t}
          />
        )}
        {canRetry && (
          <CertRevokeButton
            fetcher={fetcher}
            serialNumber={cert.serialNumber}
            label={t("admin.users.certs.retryRevoke")}
            accessibleLabel={t("admin.users.certs.retryRevokeSerial", {
              serial: shortSerial(cert.serialNumber),
            })}
            t={t}
          />
        )}
      </List.Actions>
    </List.Item>
  )
}

export function CertPanelContent({
  t,
  certPanelUser,
  certPanelUserId,
  certPanelCerts,
  selectedCerts,
  toggleCert,
  onRevokeSelected,
}: {
  t: (key: string, opts?: Record<string, unknown>) => string
  certPanelUser: { displayName: string } | undefined
  certPanelUserId: string
  certPanelCerts: UserCertificate[]
  selectedCerts: Set<string>
  toggleCert: (serialNumber: string) => void
  onClose: () => void
  /** Revoke the currently-selected certs (batch). When set, a footer button
   *  appears once one or more certs are selected — this keeps cert management
   *  inside the identity's detail facet instead of a page-level ActionBar. */
  onRevokeSelected?: () => void
}) {
  const now = new Date()
  return (
    <>
      <DetailSurface.Header>
        <DetailSurface.Title>
          {t("admin.users.actions.viewCerts")} — {certPanelUser?.displayName || certPanelUserId}
        </DetailSurface.Title>
        <DetailSurface.Close aria-label={t("admin.detailPanel.close")} />
      </DetailSurface.Header>
      <DetailSurface.Body padded={false}>
        <List.Root selectionMode="multiple" aria-label={t("admin.users.actions.viewCerts")}>
          {certPanelCerts.map((cert) => (
            <CertRow
              key={cert.id}
              cert={cert}
              now={now}
              selected={selectedCerts.has(cert.serialNumber)}
              toggleCert={toggleCert}
              t={t}
            />
          ))}
          {certPanelCerts.length === 0 && <List.Empty>{t("admin.users.certs.empty")}</List.Empty>}
        </List.Root>
      </DetailSurface.Body>
      {onRevokeSelected && selectedCerts.size > 0 && (
        <DetailSurface.Footer>
          <Button variant="danger" size="small" onClick={onRevokeSelected}>
            {t("admin.users.certs.revokeSelected", { count: selectedCerts.size })}
          </Button>
        </DetailSurface.Footer>
      )}
    </>
  )
}
