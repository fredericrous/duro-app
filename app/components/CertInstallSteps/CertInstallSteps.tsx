import { Trans, useTranslation } from "react-i18next"
import { css, html } from "react-strict-dom"
import { Stack, Text } from "@greenharness/greenrack-ui"
import { spacing } from "@greenharness/greenrack-tokens/tokens/spacing.css"
import type { CertPlatform, CertStore } from "~/lib/cert-store"

const styles = css.create({
  list: {
    margin: 0,
    padding: 0,
    display: "flex",
    flexDirection: "column",
    gap: spacing.xs,
  },
  item: {
    display: "flex",
    flexDirection: "row",
    gap: spacing.xs,
  },
})

/**
 * A numbered list of short instructions: a real <ol>, so the count is read out.
 * react-strict-dom resets list-style, so the number is drawn by hand and hidden
 * from assistive technology (the <ol> already announces the position).
 */
export function NumberedSteps({ items }: { items: string[] }) {
  return (
    <html.ol role="list" style={styles.list}>
      {items.map((item, index) => (
        <html.li key={`${index}-${item}`} role="listitem" style={styles.item}>
          {/* Text drops aria-* props, so the hidden wrapper is a plain span. */}
          <html.span aria-hidden={true}>
            <Text as="span">{index + 1}.</Text>
          </html.span>
          <Text as="span">{item}</Text>
        </html.li>
      ))}
    </html.ol>
  )
}

const IOS_STEPS = ["ios1", "ios2", "ios3", "ios4", "ios5"] as const
const ANDROID_STEPS = ["android1", "android2", "android3", "android4"] as const

/**
 * How to install the downloaded .p12 on this device. Phones get numbered
 * steps through Settings; a desktop gets its one paragraph: Firefox's own
 * store when the browser is Firefox, else the platform's, else a generic line.
 */
export function CertInstallSteps({ platform, store }: { platform: CertPlatform | null; store: CertStore }) {
  const { t } = useTranslation()

  if (platform === "ios") {
    return (
      <Stack gap="sm">
        <NumberedSteps items={IOS_STEPS.map((k) => t(`certReveal.installStep.${k}`))} />
        <Text as="p" variant="bodySm" color="muted">
          {t("certReveal.installStep.iosFallback")}
        </Text>
      </Stack>
    )
  }
  if (platform === "android") {
    return <NumberedSteps items={ANDROID_STEPS.map((k) => t(`certReveal.installStep.${k}`))} />
  }
  if (store === "own") {
    return (
      <Text as="p">
        <Trans i18nKey="certInstall.firefox" components={{ strong: <html.strong /> }} />
      </Text>
    )
  }
  if (platform === null) {
    return <Text as="p">{t("certReveal.installStep.unknown")}</Text>
  }
  return (
    <Text as="p">
      <Trans i18nKey={`certInstall.${platform}`} components={{ strong: <html.strong /> }} />
    </Text>
  )
}
