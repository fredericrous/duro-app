import { useEffect, useRef, useState, type ReactNode } from "react"
import { html } from "react-strict-dom"
import { Trans, useTranslation } from "react-i18next"
import {
  Button,
  Callout,
  Heading,
  Inline,
  Input,
  InputGroup,
  LinkButton,
  LiveRegion,
  Meter,
  OrderedList,
  Spinner,
  Stack,
  Text,
  VisuallyHidden,
} from "@greenharness/greenrack-ui"
import { ScratchCard } from "~/components/ScratchCard/ScratchCard"
import { CertInstallSteps, NumberedSteps } from "~/components/CertInstallSteps/CertInstallSteps"
import { useCopyFeedback } from "~/hooks/useCopyFeedback"
import { checkCertMatch, type CertMatch } from "~/lib/cert-probe"
import type { CertPlatform, CertStore } from "~/lib/cert-store"
import type { WizardStep } from "~/lib/cert-reveal-session"
import { defaultDeviceName } from "~/lib/device-name"

/** What the reveal POST answers: the password rides the response that burns it. */
export type RevealResponse = { revealed?: boolean; password?: string | null }

const TOTAL_STEPS = 4
const STEP_KEYS = ["reveal", "download", "install", "test"] as const

/**
 * "Step n of 4", a meter, and the step list for assistive tech with the
 * current one marked. The visible line is hidden from assistive tech: the
 * meter's value and the list already say it (see the plan's Decision log on
 * the Meter in place of SteppedList).
 */
function WizardHeader({ step }: { step: WizardStep }) {
  const { t } = useTranslation()
  const progress = t("certReveal.progress", { step, total: TOTAL_STEPS })
  return (
    <Stack gap="xs">
      <Text as="p" variant="bodySm" color="muted" aria-hidden>
        {progress}
      </Text>
      <Meter value={step} max={TOTAL_STEPS} label={t("certReveal.progressLabel")} valueText={progress} />
      <VisuallyHidden>
        <OrderedList.Root>
          {STEP_KEYS.map((key, i) => (
            <OrderedList.Item key={key} aria-current={i + 1 === step ? "step" : undefined}>
              {t(`certReveal.steps.${key}`)}
            </OrderedList.Item>
          ))}
        </OrderedList.Root>
      </VisuallyHidden>
    </Stack>
  )
}

/** The step's heading; it takes focus when the person moved to this step. */
export function StepHeading({ children, focus }: { children: string; focus: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (focus) ref.current?.focus()
  }, [focus])
  return (
    <html.div ref={ref} tabIndex={-1}>
      <Heading level={1}>{children}</Heading>
    </html.div>
  )
}

/** The revealed password, selectable and copyable, with the way to forget it. */
function PasswordBox({ password, onClear }: { password: string; onClear: () => void }) {
  const { t } = useTranslation()
  const { copied, copyFailed, copy } = useCopyFeedback()
  return (
    <Stack gap="xs">
      <InputGroup.Root>
        <Input value={password} readOnly aria-label={t("certReveal.password.label")} />
        <InputGroup.Addon minWidth="fieldMinWSm" onClick={() => copy(password)}>
          {t(copied ? "invite.password.copied" : "invite.password.copy")}
        </InputGroup.Addon>
      </InputGroup.Root>
      {copyFailed && (
        <Text variant="bodySm" color="muted">
          {t("invite.password.copyFailed")}
        </Text>
      )}
      <Inline gap="sm" align="center">
        <Button variant="link" size="small" onClick={onClear}>
          {t("certReveal.password.clear")}
        </Button>
        <Text variant="bodySm" color="muted">
          {t("certReveal.password.clearHint")}
        </Text>
      </Inline>
    </Stack>
  )
}

/**
 * Step 1: scratch to reveal. The scratch posts the burn; Continue waits for a
 * response that carried the password, never for the foil alone. A failed
 * request offers an explicit retry; nothing repeats the burn on its own.
 */
export function RevealStep({
  email,
  password,
  failed,
  focus,
  nameCard,
  onScratchStart,
  onRetry,
  onContinue,
}: {
  email: string
  password: string | null
  failed: boolean
  focus: boolean
  nameCard: ReactNode
  onScratchStart: () => void
  onRetry: () => void
  onContinue: () => void
}) {
  const { t } = useTranslation()
  const { copied, copyFailed, copy } = useCopyFeedback()
  // The wizard's own flag, never the scratch card's stored one: a stale
  // "scratched" flag from a failed attempt must not open an empty foil.
  const [foilOff, setFoilOff] = useState(password !== null)
  const ready = foilOff && password !== null

  return (
    <Stack gap="lg">
      <WizardHeader step={1} />
      <Stack gap="sm">
        <StepHeading focus={focus}>{t("certReveal.revealStep.title")}</StepHeading>
        <Text as="p" color="muted">
          <Trans i18nKey="certReveal.subtitle" values={{ email }} components={{ strong: <html.strong /> }} />
        </Text>
      </Stack>
      <Stack gap="xs">
        <InputGroup.Root>
          <ScratchCard
            width={320}
            height={48}
            revealThreshold={0.8}
            initialRevealed={foilOff}
            onScratchStart={onScratchStart}
            onReveal={() => setFoilOff(true)}
            label={t("common.scratchToReveal")}
          >
            <Input value={password ?? ""} readOnly aria-label={t("certReveal.password.label")} />
          </ScratchCard>
          <InputGroup.Addon disabled={!ready} minWidth="fieldMinWSm" onClick={() => ready && copy(password)}>
            {t(copied ? "invite.password.copied" : "invite.password.copy")}
          </InputGroup.Addon>
        </InputGroup.Root>
        {copyFailed && (
          <Text variant="bodySm" color="muted">
            {t("invite.password.copyFailed")}
          </Text>
        )}
      </Stack>
      {/* Mounted from the start, filled on failure: a region that appears
          already holding its text is often not announced. */}
      <LiveRegion politeness="assertive">
        {failed ? (
          <Text as="p" variant="bodySm" color="error">
            {t("certReveal.revealFailed")}
          </Text>
        ) : null}
      </LiveRegion>
      {failed && (
        <Inline gap="sm">
          <Button variant="secondary" size="small" onClick={onRetry}>
            {t("certReveal.revealStep.retry")}
          </Button>
        </Inline>
      )}
      <Text as="p" variant="bodySm" color="muted">
        {t("invite.password.oneTime")}
      </Text>
      {nameCard}
      <Button variant="primary" fullWidth disabled={!ready} onClick={onContinue}>
        {t("certReveal.revealStep.continue")}
      </Button>
    </Stack>
  )
}

const foundKey = (platform: CertPlatform | null) =>
  platform === "ios" ? "foundIos" : platform === "android" ? "foundAndroid" : "foundDesktop"

/**
 * Step 2: the password beside the download; Continue opens once the download
 * was tapped, or at once when the step was resumed after a reload (the file
 * may already be on the device, and the tap is not remembered).
 */
export function DownloadStep({
  platform,
  password,
  downloadHref,
  focus,
  resumed,
  onClear,
  onContinue,
}: {
  platform: CertPlatform | null
  password: string
  downloadHref: string
  focus: boolean
  resumed: boolean
  onClear: () => void
  onContinue: () => void
}) {
  const { t } = useTranslation()
  const [downloaded, setDownloaded] = useState(false)
  const canContinue = downloaded || resumed

  return (
    <Stack gap="lg">
      <WizardHeader step={2} />
      <Stack gap="sm">
        <StepHeading focus={focus}>{t("certReveal.downloadStep.title")}</StepHeading>
        <Text as="p" color="muted">
          {t("certReveal.password.keep")}
        </Text>
      </Stack>
      <PasswordBox password={password} onClear={onClear} />
      {/* A real link, so the download works as a link; the wrapper only notes the tap. */}
      <html.div onClick={() => setDownloaded(true)}>
        <LinkButton href={downloadHref} variant={downloaded ? "secondary" : "primary"} fullWidth>
          {t(downloaded ? "certReveal.downloadStep.again" : "certReveal.download")}
        </LinkButton>
      </html.div>
      {/* Mounted from the start so the swap to "where the file went" is
          announced; below the button, so the button does not move under the tap. */}
      <LiveRegion>
        {downloaded ? (
          <Callout variant="success" align="start">
            {t(`certReveal.downloadStep.${foundKey(platform)}`)}
          </Callout>
        ) : null}
      </LiveRegion>
      {!downloaded && resumed && (
        <Text as="p" variant="bodySm" color="muted">
          {t("certReveal.downloadStep.downloadedBefore")}
        </Text>
      )}
      {platform === "ios" && !downloaded && !resumed && (
        <Text as="p" variant="bodySm" color="muted">
          {t("certReveal.downloadStep.iosOutcomes")}
        </Text>
      )}
      <Button variant={canContinue ? "primary" : "secondary"} fullWidth disabled={!canContinue} onClick={onContinue}>
        {t("certReveal.downloadStep.continue")}
      </Button>
    </Stack>
  )
}

/** True once the tab was hidden and came back: the person went to Settings and returned. */
function useReturnedToTab(): boolean {
  const [returned, setReturned] = useState(false)
  useEffect(() => {
    let left = false
    const onChange = () => {
      if (document.visibilityState === "hidden") left = true
      else if (left) setReturned(true)
    }
    document.addEventListener("visibilitychange", onChange)
    return () => document.removeEventListener("visibilitychange", onChange)
  }, [])
  return returned
}

/** Step 3: the platform's install steps, the password above them. The button always advances. */
export function InstallStep({
  platform,
  store,
  password,
  focus,
  onClear,
  onContinue,
}: {
  platform: CertPlatform | null
  store: CertStore
  password: string
  focus: boolean
  onClear: () => void
  onContinue: () => void
}) {
  const { t } = useTranslation()
  const returned = useReturnedToTab()
  const phone = platform === "ios" || platform === "android"

  return (
    <Stack gap="lg">
      <WizardHeader step={3} />
      <StepHeading focus={focus}>
        {t(phone ? "certReveal.installStep.title" : "certReveal.installStep.titleDesktop")}
      </StepHeading>
      <PasswordBox password={password} onClear={onClear} />
      <CertInstallSteps platform={platform} store={store} />
      <Button variant="primary" fullWidth onClick={onContinue}>
        {t(returned ? "certReveal.installStep.back" : "certReveal.installStep.installed")}
      </Button>
    </Stack>
  )
}

const CAUSES: Record<"ios" | "android" | "desktop", string[]> = {
  ios: ["ios1", "ios2", "ios3"],
  android: ["android1", "android2", "android3"],
  desktop: ["desktop1", "desktop2"],
}

const causesFor = (platform: CertPlatform | null) =>
  CAUSES[platform === "ios" || platform === "android" ? platform : "desktop"]

/** One recovery card for every failure, worded by what the probe could tell. */
function RecoveryCard({
  outcome,
  platform,
  appName,
}: {
  outcome: CertMatch
  platform: CertPlatform | null
  appName: string
}) {
  const { t } = useTranslation()
  if (outcome === "other" || outcome === "unverified") {
    return (
      <Callout variant="warning" align="start">
        <Stack gap="xs">
          <Heading level={2} variant="headingSm">
            {t(`certReveal.testStep.${outcome}Title`)}
          </Heading>
          <Text as="p">{t(`certReveal.testStep.${outcome}Body`, { appName })}</Text>
        </Stack>
      </Callout>
    )
  }
  return (
    <Callout variant="warning" align="start">
      <Stack gap="xs">
        <Heading level={2} variant="headingSm">
          {t("certReveal.testStep.failTitle")}
        </Heading>
        <Text as="p">{t("certReveal.testStep.failIntro")}</Text>
        <NumberedSteps items={causesFor(platform).map((k) => t(`certReveal.testStep.causes.${k}`))} />
      </Stack>
    </Callout>
  )
}

/**
 * Runs the identity probe once per visit, and again for each nonce. Leaving
 * the step, or a re-run, aborts the request still in flight.
 */
function useCertMatch(homeUrl: string, expectedSerial: string | null, nonce: number, onMatched: () => void) {
  const [answered, setAnswered] = useState<{ nonce: number; match: CertMatch } | null>(null)
  useEffect(() => {
    if (expectedSerial === null) return
    const controller = new AbortController()
    void checkCertMatch(homeUrl, expectedSerial, { signal: controller.signal }).then((match) => {
      if (controller.signal.aborted) return
      setAnswered({ nonce, match })
      if (match === "match") onMatched()
    })
    return () => controller.abort()
  }, [homeUrl, expectedSerial, nonce, onMatched])
  // A row with no serial cannot be matched: it fails closed to the recovery card.
  if (expectedSerial === null) return "unreachable"
  return answered?.nonce === nonce ? answered.match : "checking"
}

/** False on the first render, true from the next frame: a live region mounted empty, then filled, is announced. */
function useAfterMount(): boolean {
  const [after, setAfter] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setAfter(true))
    return () => cancelAnimationFrame(frame)
  }, [])
  return after
}

const OUTCOME_TITLE_KEYS: Record<Exclude<CertMatch, "match">, string> = {
  other: "certReveal.testStep.otherTitle",
  unverified: "certReveal.testStep.unverifiedTitle",
  unreachable: "certReveal.testStep.failTitle",
}

/** Step 4: test that this browser presents the new certificate. */
export function TestStep({
  homeUrl,
  expectedSerial,
  platform,
  password,
  downloadHref,
  appName,
  renewal,
  focus,
  onClear,
  onMatched,
}: {
  homeUrl: string
  expectedSerial: string | null
  platform: CertPlatform | null
  password: string | null
  downloadHref: string
  appName: string
  renewal: boolean
  focus: boolean
  onClear: () => void
  onMatched: () => void
}) {
  const { t } = useTranslation()
  const [nonce, setNonce] = useState(0)
  const outcome = useCertMatch(homeUrl, expectedSerial, nonce, onMatched)
  const afterMount = useAfterMount()
  const checking = outcome === "checking"

  // One region, mounted empty and kept across every state: "checking", then
  // the failure's title. A match moves focus to its heading, which says it.
  let announcement = ""
  if (afterMount && checking) announcement = t("certReveal.testStep.checking")
  else if (outcome !== "checking" && outcome !== "match") announcement = t(OUTCOME_TITLE_KEYS[outcome])

  if (outcome === "match") {
    const device = defaultDeviceName(navigator.userAgent) ?? t("certReveal.testStep.thisDevice")
    return (
      <Stack gap="lg">
        <WizardHeader step={4} />
        <StepHeading key="match" focus>
          {t("certReveal.testStep.readyTitle", { device })}
        </StepHeading>
        <LiveRegion visuallyHidden>{announcement}</LiveRegion>
        <Callout variant="success" align="start">
          <Stack gap="xs">
            <Text as="p">{t("certReveal.testStep.readyBody")}</Text>
            {renewal && <Text as="p">{t("certReveal.testStep.renewalNote")}</Text>}
          </Stack>
        </Callout>
        <LinkButton href={homeUrl} variant="primary" fullWidth>
          {t("certReveal.testStep.openApp", { appName })}
        </LinkButton>
      </Stack>
    )
  }

  return (
    <Stack gap="lg">
      <WizardHeader step={4} />
      {/* A re-test disables the button that has focus; remounting the heading
          per attempt puts focus back on a live element. */}
      <StepHeading key={`test-${nonce}`} focus={focus || nonce > 0}>
        {t("certReveal.testStep.title")}
      </StepHeading>
      <LiveRegion visuallyHidden>{announcement}</LiveRegion>
      {checking ? (
        <Inline gap="sm" align="center">
          <Spinner size="sm" />
          <Text as="p" color="muted">
            {t("certReveal.testStep.checking")}
          </Text>
        </Inline>
      ) : (
        <RecoveryCard outcome={outcome} platform={platform} appName={appName} />
      )}
      {!checking && password !== null && <PasswordBox password={password} onClear={onClear} />}
      {!checking && (
        <LinkButton href={downloadHref} variant="secondary" fullWidth>
          {t("certReveal.testStep.downloadAgain")}
        </LinkButton>
      )}
      <Button variant="primary" fullWidth disabled={checking} onClick={() => setNonce((n) => n + 1)}>
        {t("certReveal.testStep.again")}
      </Button>
    </Stack>
  )
}
