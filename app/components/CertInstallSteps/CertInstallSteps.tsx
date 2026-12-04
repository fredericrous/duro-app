import { Trans, useTranslation } from "react-i18next"
import { html } from "react-strict-dom"
import { OrderedList, Stack, Text } from "@greenharness/greenrack-ui"
import type { CertPlatform, CertStore } from "~/lib/cert-store"

/**
 * A numbered list of short instructions. OrderedList draws each number in a
 * cell of its own, hidden from assistive technology on the web (the list
 * already announces the position).
 */
export function NumberedSteps({ items }: { items: string[] }) {
  return (
    <OrderedList.Root>
      {items.map((item, index) => (
        <OrderedList.Item key={`${index}-${item}`}>{item}</OrderedList.Item>
      ))}
    </OrderedList.Root>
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
