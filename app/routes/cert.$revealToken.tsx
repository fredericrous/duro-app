import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { html } from "react-strict-dom"
import { Trans, useTranslation } from "react-i18next"
import { useFetcher, useParams, useRevalidator } from "react-router"
import type { Route } from "./+types/cert.$revealToken"
import { runEffect } from "~/lib/runtime.server"
import { consumeReveal, nameDeviceFromReveal, resolveReveal } from "~/lib/workflows/cert-reveal.server"
import { canonicalSerial } from "~/lib/client-cert.server"
import { config, isOriginAllowed } from "~/lib/config.server"
import { Effect } from "effect"
import { CenteredCardPage } from "~/components/CenteredCardPage/CenteredCardPage"
import { ErrorCard } from "~/components/ErrorCard/ErrorCard"
import { defaultDeviceName } from "~/lib/device-name"
import {
  Button,
  Callout,
  Heading,
  Input,
  InputGroup,
  LinkButton,
  Spinner,
  Stack,
  Text,
} from "@greenharness/greenrack-ui"
import { chromeIntentUrl, classifyCertBrowser, withTouchPlatform, type CertBrowser } from "~/lib/cert-store"
import {
  clearRevealSession,
  loadRevealSession,
  revealSessionExpiry,
  saveRevealSession,
  type WizardStep,
} from "~/lib/cert-reveal-session"
import { UnsupportedBrowser } from "~/components/UnsupportedBrowser/UnsupportedBrowser"
import {
  DownloadStep,
  InstallStep,
  RevealStep,
  StepHeading,
  TestStep,
  type RevealResponse,
} from "~/components/CertWizard/CertWizardSteps"

type CertRevealError = "invalid" | "expired" | "consumed" | "unknown"

export function meta({ data }: Route.MetaArgs) {
  return [{ title: data?.appName ? `Your certificate — ${data.appName}` : "Your certificate" }]
}

/**
 * The serial the test step must see, canonical. Null (the test fails closed)
 * when the row has none, or one with no digits: it canonicalizes to "0",
 * which no X.509 certificate carries, so it could never be matched honestly.
 */
function expectedSerialOf(serialNumber: string | null): string | null {
  if (!serialNumber) return null
  const canonical = canonicalSerial(serialNumber)
  return canonical === "0" ? null : canonical
}

/**
 * What the page needs beyond the reveal state: the browser classification (so
 * a wrong browser is stopped in the server HTML, before any scratch card
 * exists), where to test the certificate, and which certificate to expect.
 */
function validData(
  row: { email: string; serialNumber: string | null; renewedFromSerial: string | null },
  revealToken: string,
  userAgent: string | null,
) {
  return {
    email: row.email,
    canName: row.serialNumber !== null,
    appName: config.appName,
    browser: classifyCertBrowser(userAgent),
    homeUrl: config.homeUrl,
    pageUrl: `${config.inviteBaseUrl}/cert/${revealToken}`,
    // The test step passes only when the browser presents THIS certificate.
    // A row minted before serials were recorded fails closed.
    expectedSerial: expectedSerialOf(row.serialNumber),
    renewal: row.renewedFromSerial !== null,
  }
}

// The page differs by browser: a shared cache must not serve one browser's
// guard (or its absence) to another.
export function headers() {
  return { Vary: "User-Agent" }
}

export async function loader({ params, request }: Route.LoaderArgs) {
  const revealToken = params.revealToken
  const userAgent = request.headers.get("user-agent")
  if (!revealToken) {
    return { valid: false as const, error: "invalid" as CertRevealError, appName: config.appName }
  }

  const result = await runEffect(
    resolveReveal(revealToken).pipe(
      Effect.catchAll((e) =>
        Effect.logError("[cert-reveal] loader error", { error: String(e) }).pipe(
          Effect.as({ state: "unknown" as const }),
        ),
      ),
    ),
  )
  if (result.state === "ok") {
    // Deliberately NO password here: loader data rides every GET — SSR HTML,
    // the streamed hydration payload, mail-scanner prefetches, proxies. The
    // secret is handed out only by the reveal POST below, in the same
    // transaction that burns it.
    return { valid: true as const, revealed: false as const, ...validData(result.row, revealToken, userAgent) }
  }
  if (result.state === "revealed") {
    return { valid: true as const, revealed: true as const, ...validData(result.row, revealToken, userAgent) }
  }
  const error: CertRevealError = result.state
  return { valid: false as const, error, appName: config.appName }
}

export async function action({ request, params }: Route.ActionArgs) {
  const revealToken = params.revealToken
  if (!revealToken) return { revealed: false as const }
  if (!isOriginAllowed(request.headers.get("Origin"))) return { revealed: false as const }

  const formData = await request.formData()
  const intent = formData.get("intent")

  // Claim-time naming: the link is minted name-less; the device names itself
  // here. Token-authed like everything else on this page.
  if (intent === "name") {
    const label = String(formData.get("label") ?? "")
    const result = await runEffect(
      nameDeviceFromReveal(revealToken, label, request.headers.get("user-agent")).pipe(
        Effect.catchAll((e) =>
          Effect.logError("[cert-reveal] name error", { error: String(e) }).pipe(
            Effect.as({ named: false as const, reason: "unknown" as const }),
          ),
        ),
      ),
    )
    return result.named ? { named: true as const, label: result.label } : { named: false as const }
  }

  if (intent !== "reveal") return { revealed: false as const }

  const result = await runEffect(
    consumeReveal(revealToken, request.headers.get("user-agent")).pipe(
      Effect.catchAll((e) =>
        Effect.logError("[cert-reveal] action error", { error: String(e) }).pipe(
          Effect.as({ consumed: false as const, password: null }),
        ),
      ),
    ),
  )
  return { revealed: result.consumed, password: result.password }
}

/**
 * "Name this device" — the claim-time half of the QR flow. The link is minted
 * without a name so the QR and email journeys stay identical; whoever holds
 * the link (the device being set up) names it here. Saved via its own
 * token-authed intent; renames later live on /devices as before.
 */
function DeviceNameCard() {
  const { t } = useTranslation()
  const fetcher = useFetcher<{ named?: boolean; label?: string }>()
  // The device opening this page IS the device being added — its own
  // user-agent is the best default name. Always editable.
  const [value, setValue] = useState(
    () => (typeof navigator !== "undefined" ? defaultDeviceName(navigator.userAgent) : null) ?? "",
  )
  const saved = fetcher.data?.named === true
  const savedLabel = fetcher.data?.label
  const submitting = fetcher.state !== "idle"

  if (saved) {
    return (
      <Text as="p" variant="bodySm" color="success">
        {t("certReveal.name.saved", { label: savedLabel })}
      </Text>
    )
  }
  return (
    <fetcher.Form
      method="post"
      onSubmit={(event) => {
        // Enter in the field bypasses the disabled Save button.
        if (value.trim() === "") event.preventDefault()
      }}
    >
      <html.input type="hidden" name="intent" value="name" />
      <Stack gap="xs">
        <Text as="p" variant="bodySm" color="muted">
          {t("certReveal.name.hint")}
        </Text>
        <InputGroup.Root>
          <Input
            name="label"
            required
            aria-label={t("certReveal.name.placeholder")}
            value={value}
            placeholder={t("certReveal.name.placeholder")}
            onChange={(e) => setValue(e.target.value)}
            disabled={submitting}
          />
          <InputGroup.Addon
            disabled={submitting || value.trim() === ""}
            minWidth="fieldMinWSm"
            onClick={() => {
              fetcher.submit({ intent: "name", label: value }, { method: "post" })
            }}
          >
            {submitting ? t("certReveal.name.saving") : t("certReveal.name.save")}
          </InputGroup.Addon>
        </InputGroup.Root>
      </Stack>
    </fetcher.Form>
  )
}

type ValidData = Extract<Route.ComponentProps["loaderData"], { valid: true }>

const ERROR_KEYS: Record<CertRevealError, string> = {
  invalid: "certReveal.error.invalid",
  expired: "certReveal.error.expired",
  consumed: "certReveal.error.consumed",
  unknown: "certReveal.error.unknown",
}

function RevealError({ error, token }: { error: CertRevealError; token: string }) {
  const { t } = useTranslation()
  // A burned or lapsed link: whatever this tab kept of it is of no use now.
  useEffect(() => {
    if (error === "consumed" || error === "expired") clearRevealSession(token)
  }, [error, token])
  const consumed = error === "consumed"
  return (
    <ErrorCard
      icon={consumed ? "check-done" : "x-circle"}
      tone={consumed ? "info" : "error"}
      title={t("certReveal.error.title")}
      message={t(ERROR_KEYS[error])}
    />
  )
}

/** The already-revealed page: a new tab, or a tab that no longer holds the password. */
function RevealedCard({
  email,
  canName,
  downloadHref,
  focus,
}: {
  email: string
  canName: boolean
  downloadHref: string
  /** The person just cleared the password: this page is what replaced it. */
  focus: boolean
}) {
  const { t } = useTranslation()
  return (
    <Stack gap="lg">
      <StepHeading focus={focus}>{t("certReveal.revealed.title")}</StepHeading>
      <Text as="p" color="muted">
        <Trans i18nKey="certReveal.revealed.note" values={{ email }} components={{ strong: <html.strong /> }} />
      </Text>
      {canName && <DeviceNameCard />}
      <LinkButton href={downloadHref} variant="primary" fullWidth>
        {t("certReveal.download")}
      </LinkButton>
    </Stack>
  )
}

/**
 * Stops a browser that cannot install the certificate BEFORE anything is
 * revealed: the password is single-use, and a warning above a scratch card
 * does not stop the scratch. Only an iOS browser the page could not place
 * may continue, after a confirm that says what is at stake.
 */
function BrowserGuard({ browser, pageUrl, onBypass }: { browser: CertBrowser; pageUrl: string; onBypass: () => void }) {
  const { t } = useTranslation()
  // "card" → "confirm" → back: focus follows each swap, since the button that
  // held it is gone. The first render keeps focus where the browser put it.
  const [view, setView] = useState<"card" | "returned" | "confirm">("card")
  const os = browser.guard === "switch-to-safari" ? "ios" : "android"

  if (view === "confirm") {
    return (
      <Stack gap="md">
        <StepHeading key="confirm" focus>
          {t("certReveal.guard.confirm.title")}
        </StepHeading>
        <Callout variant="warning" align="start">
          <Text as="p">{t("certReveal.guard.confirm.body")}</Text>
        </Callout>
        <Button variant="primary" fullWidth onClick={onBypass}>
          {t("certReveal.guard.confirm.continue")}
        </Button>
        <Button variant="secondary" fullWidth onClick={() => setView("returned")}>
          {t("certReveal.guard.confirm.cancel")}
        </Button>
      </Stack>
    )
  }
  return (
    <Stack gap="md">
      <StepHeading key="card" focus={view === "returned"}>
        {t("certReveal.title")}
      </StepHeading>
      <UnsupportedBrowser
        onIos={os === "ios"}
        copy="certReveal"
        inviteUrl={pageUrl}
        chromeUrl={os === "ios" ? null : chromeIntentUrl(pageUrl)}
        steps={os === "ios" ? [t("certReveal.guard.ios.step1"), t("certReveal.guard.ios.step2")] : undefined}
        onContinue={browser.bypassable ? () => setView("confirm") : undefined}
        continueLabel={t("certReveal.guard.bypass")}
      />
    </Stack>
  )
}

function LoadingCard() {
  const { t } = useTranslation()
  return (
    <Stack gap="lg" align="center">
      <Heading level={1}>{t("certReveal.title")}</Heading>
      <Spinner size="lg" label={t("certReveal.loading")} />
    </Stack>
  )
}

/**
 * Reveal → download → install → test. Owns the step, the reveal fetcher and
 * the password; the password is also kept for the tab session (see
 * cert-reveal-session) so a reload after the Settings detour resumes here.
 * Mounted only after hydration, so reading sessionStorage is safe.
 */
function CertFlow({
  data,
  token,
  browser,
  entry,
}: {
  data: ValidData
  token: string
  browser: CertBrowser
  /** "bypassed": the person came through the guard's confirm, so focus moves to the first step. */
  entry: "direct" | "bypassed"
}) {
  const revalidator = useRevalidator()
  const [saved] = useState(() => loadRevealSession(token))
  const [stored, setStored] = useState(saved?.password ?? null)
  const [step, setStep] = useState<WizardStep>(saved?.step ?? 1)
  const [moved, setMoved] = useState(entry === "bypassed")
  // Fixed once, at the reveal or from the resumed entry: a step change never extends it.
  const expiresAt = useRef(saved?.expiresAt ?? null)
  const [attempt, setAttempt] = useState(0)
  const [cleared, setCleared] = useState(false)
  const [done, setDone] = useState(false)
  const fetcher = useFetcher<RevealResponse>({ key: `reveal:${token}:${attempt}` })
  const password = fetcher.data?.password ?? stored
  const downloadHref = `/cert/${token}/download`

  // The one writer of the tab session, so writes land in render order: a
  // clear can never be overtaken by a save still pending from an earlier render.
  useEffect(() => {
    if (password === null || done) {
      clearRevealSession(token)
      return
    }
    expiresAt.current ??= revealSessionExpiry()
    saveRevealSession(token, { password, step, expiresAt: expiresAt.current })
  }, [token, password, step, done])

  const onMatched = useCallback(() => setDone(true), [])

  const goTo = (next: WizardStep) => {
    setMoved(true)
    setStep(next)
  }
  const clearPassword = () => {
    setStored(null)
    expiresAt.current = null
    setCleared(true)
    setAttempt((a) => a + 1)
  }

  if (password === null && data.revealed) {
    return <RevealedCard email={data.email} canName={data.canName} downloadHref={downloadHref} focus={cleared} />
  }
  if (password === null || step === 1) {
    return (
      <RevealStep
        key={attempt}
        email={data.email}
        password={password}
        failed={fetcher.data?.revealed === false}
        focus={moved || attempt > 0}
        nameCard={data.canName ? <DeviceNameCard /> : null}
        onScratchStart={() => {
          if (fetcher.state === "idle" && fetcher.data == null) fetcher.submit({ intent: "reveal" }, { method: "post" })
        }}
        onRetry={() => {
          // A fresh fetcher, and a fresh look at the token: unconsumed, the
          // person scratches again; burned, the revealed card takes over.
          setAttempt((a) => a + 1)
          void revalidator.revalidate()
        }}
        onContinue={() => goTo(2)}
      />
    )
  }
  if (step === 2) {
    return (
      <DownloadStep
        platform={browser.platform}
        password={password}
        downloadHref={downloadHref}
        focus={moved}
        resumed={!moved && saved?.step === 2}
        onClear={clearPassword}
        onContinue={() => goTo(3)}
      />
    )
  }
  if (step === 3) {
    return (
      <InstallStep
        platform={browser.platform}
        store={browser.store}
        password={password}
        focus={moved}
        onClear={clearPassword}
        onContinue={() => goTo(4)}
      />
    )
  }
  return (
    <TestStep
      homeUrl={data.homeUrl}
      expectedSerial={data.expectedSerial}
      platform={browser.platform}
      password={password}
      downloadHref={downloadHref}
      appName={data.appName}
      renewal={data.renewal}
      focus={moved}
      onClear={clearPassword}
      onMatched={onMatched}
    />
  )
}

const subscribeNever = () => () => {}

/** null in the server render and during hydration; the device's touch points after. */
function useTouchPoints(): number | null {
  return useSyncExternalStore(
    subscribeNever,
    () => navigator.maxTouchPoints ?? 0,
    () => null,
  )
}

function CertWizard({ data, token }: { data: ValidData; token: string }) {
  const touchPoints = useTouchPoints()
  const browser = touchPoints === null ? data.browser : withTouchPlatform(data.browser, touchPoints)
  const [entry, setEntry] = useState<"direct" | "bypassed">("direct")

  let body: ReactNode
  if (browser.guard !== null && entry === "direct") {
    // In the server HTML already: a wrong browser never gets a scratch card.
    body = <BrowserGuard browser={browser} pageUrl={data.pageUrl} onBypass={() => setEntry("bypassed")} />
  } else if (touchPoints === null) {
    body = <LoadingCard />
  } else {
    body = <CertFlow data={data} token={token} browser={browser} entry={entry} />
  }
  return <CenteredCardPage>{body}</CenteredCardPage>
}

export default function CertRevealPage({ loaderData }: Route.ComponentProps) {
  const params = useParams()
  const token = params.revealToken ?? ""
  if (!loaderData.valid) return <RevealError error={loaderData.error} token={token} />
  return <CertWizard data={loaderData} token={token} />
}
