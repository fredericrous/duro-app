import { useTranslation } from "react-i18next"
import { Button, Callout, Heading, LinkButton, Stack, Text } from "@greenharness/greenrack-ui"
import { useCopyFeedback } from "~/hooks/useCopyFeedback"
import { NumberedSteps } from "~/components/CertInstallSteps/CertInstallSteps"

/** Which page the card stands on: its copy speaks of an invite or of a certificate link. */
type UnsupportedCopy = "invite" | "certReveal"

type UnsupportedOs = "ios" | "android"

/** The translation keys each page's card reads, by the visitor's platform. */
type CopyKeyset = Record<"title" | "body" | "openChrome" | "copyLink" | "copied" | "copyFailed", string>

/** The certificate page reassures (the password is safe); the invite page reports a dead end. */
const CALLOUT_VARIANT: Record<UnsupportedCopy, "warning" | "error"> = { certReveal: "warning", invite: "error" }

const COPY_KEYS: Record<UnsupportedCopy, (os: UnsupportedOs) => CopyKeyset> = {
  certReveal: (os) => ({
    title: `certReveal.guard.${os}.title`,
    body: `certReveal.guard.${os}.body`,
    openChrome: "certReveal.guard.openChrome",
    copyLink: "certReveal.guard.copyLink",
    copied: "certReveal.guard.copied",
    copyFailed: "certReveal.guard.copyFailed",
  }),
  invite: (os) => ({
    title: "invite.cert.unsupported.title",
    body: `invite.cert.unsupported.${os}`,
    openChrome: "invite.cert.unsupported.openChrome",
    copyLink: "invite.cert.unsupported.copyLink",
    copied: "invite.cert.unsupported.copied",
    copyFailed: "invite.cert.unsupported.copyFailed",
  }),
}

/**
 * The dead end made legible: this browser has no client-certificate store, so
 * the cert probe can never pass here no matter how many times the visitor
 * reloads. Every affordance on this card is about reaching a browser that can
 * finish the flow, because nothing in this one will.
 */
export function UnsupportedBrowser({
  onIos,
  inviteUrl,
  chromeUrl,
  copy: copyFor = "invite",
  steps,
  onContinue,
  continueLabel,
}: {
  onIos: boolean
  inviteUrl?: string
  chromeUrl?: string | null
  copy?: UnsupportedCopy
  /** Numbered steps under the buttons: how to get to the right browser. */
  steps?: string[]
  /** A way past the card, for a browser the page could not place. */
  onContinue?: () => void
  continueLabel?: string
}) {
  const { t } = useTranslation()
  const { copied, copyFailed, copy } = useCopyFeedback()
  const keys = COPY_KEYS[copyFor](onIos ? "ios" : "android")
  // With no Chrome link, copying the address IS the way out: make it the primary action.
  const copyVariant = !chromeUrl && steps ? "primary" : "secondary"

  return (
    <Stack gap="sm">
      {/* On the certificate page nothing is lost yet (the password is unburned),
          so it reads as a warning; the invite flow's dead end stays an error. */}
      <Callout variant={CALLOUT_VARIANT[copyFor]} icon="alert-triangle" align="start">
        <Stack gap="xs">
          <Heading level={2} variant="headingSm">
            {t(keys.title)}
          </Heading>
          <Text as="p">{t(keys.body)}</Text>
        </Stack>
      </Callout>
      {/* An intent:// link is the only one-tap way out of Firefox for Android,
          but it is Android-only and an OEM can refuse it — so the copyable URL
          is always offered alongside it, never instead of it. */}
      {chromeUrl ? (
        <LinkButton href={chromeUrl} variant="primary" fullWidth>
          {t(keys.openChrome)}
        </LinkButton>
      ) : null}
      {inviteUrl ? (
        <Button variant={copyVariant} fullWidth onClick={() => copy(inviteUrl)}>
          {t(copied ? keys.copied : keys.copyLink)}
        </Button>
      ) : null}
      {copyFailed ? (
        <Text as="p" color="muted" variant="bodySm">
          {t(keys.copyFailed)}
        </Text>
      ) : null}
      {steps ? <NumberedSteps items={steps} /> : null}
      {onContinue && continueLabel ? (
        <Button variant="link" onClick={onContinue}>
          {continueLabel}
        </Button>
      ) : null}
    </Stack>
  )
}
