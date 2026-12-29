import { useFetcher } from "react-router"
import { html } from "react-strict-dom"
import { Button, ButtonGroup } from "@greenharness/greenrack-ui"
import { useFetcherToast, type MutationResult } from "~/shared/useFetcherToast"
import type { UserData, RevokeTarget } from "./UserColumns"
import type { TranslateFn } from "~/shared/translate"

export function ActionCell({
  row,
  certPanelUserId,
  onRevoke,
  onViewCerts,
  t,
}: {
  row: UserData
  certPanelUserId: string | null
  onRevoke: (user: RevokeTarget) => void
  onViewCerts: (userId: string) => void
  t: TranslateFn
}) {
  const certFetcher = useFetcher()
  const isSendingCert = certFetcher.state !== "idle"
  const { id, email, displayName, isSystem, activeCertCount, certs } = row
  const isPanelOpen = certPanelUserId === id

  // Toast the "Send Cert" outcome. resendCert awaits the email send, so success
  // means the renewal mail actually went out and error carries the reason.
  useFetcherToast(certFetcher, {
    render: (data) => {
      const d = data as MutationResult
      return "error" in d
        ? { variant: "error", message: t("admin.users.actions.certSendFailed", { error: d.error }) }
        : { variant: "success", message: t("admin.users.actions.certSent") }
    },
  })

  if (isSystem) return null

  return (
    <ButtonGroup gap="xs">
      <certFetcher.Form method="post">
        <html.input type="hidden" name="intent" value="resendCert" />
        <html.input type="hidden" name="username" value={id} />
        <html.input type="hidden" name="email" value={email} />
        <Button type="submit" variant="secondary" size="small" disabled={isSendingCert}>
          {isSendingCert ? t("admin.users.actions.sendingCert") : t("admin.users.actions.sendCert")}
        </Button>
      </certFetcher.Form>
      {certs.length > 0 && (
        <Button
          type="button"
          variant={isPanelOpen ? "primary" : "secondary"}
          size="small"
          onClick={() => onViewCerts(id)}
        >
          {t("admin.users.actions.viewCerts")}
        </Button>
      )}
      <Button type="button" variant="danger" size="small" onClick={() => onRevoke({ id, email, displayName })}>
        {activeCertCount > 0 ? t("admin.users.certs.revokeAll") : t("admin.users.actions.revoke")}
      </Button>
    </ButtonGroup>
  )
}
