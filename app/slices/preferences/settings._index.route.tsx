import { useEffect, useRef, useState } from "react"
import { html } from "react-strict-dom"
import { useTranslation } from "react-i18next"
import { Form, redirect, useFetcher, useSearchParams } from "react-router"
import { Effect } from "effect"
import type { Route } from "./+types/settings._index.route"
import { requireAuth } from "~/shared/auth.server"
import { runEffect } from "~/runtime.server"
import { PreferencesRepo } from "~/shared/services/PreferencesRepo.server"
import { resolveLocale } from "~/shared/i18n.server"
import { resolveThemePreference } from "~/shared/theme.server"
import { parseSettingsMutation, handleSettingsMutation } from "~/slices/certificates/device-mutations"
import { Alert, Field, Select, Spinner, Stack } from "@greenharness/greenrack-ui"
import { CardSection } from "~/shared/components/CardSection/CardSection"
import { LanguageSelect } from "~/shared/components/LanguageSelect/LanguageSelect"
import { formatDateTime, prefToSelect, selectToPref, TIMEZONE_OPTIONS, TIME_FORMAT_OPTIONS } from "~/shared/datetime"

export function meta() {
  return [{ title: "General - Duro settings" }]
}

// A fixed, representative instant for the format preview — deterministic so it
// renders identically on the server and client (a live clock would mismatch on
// hydration). Afternoon so 12h vs 24h is unambiguous.
const PREVIEW_SAMPLE = new Date("2026-01-15T14:30:00Z")

export async function loader({ request }: Route.LoaderArgs) {
  const auth = await requireAuth(request)
  const { locale, timezone, timeFormat, linkTargetMode } = await runEffect(
    Effect.gen(function* () {
      const prefs = yield* PreferencesRepo
      const locale = yield* prefs.getLocale(auth.user!)
      const display = yield* prefs.getDisplayPrefs(auth.user!)
      const linkTargetMode = yield* prefs.getLinkTargetMode(auth.user!)
      return { locale, timezone: display.timezone, timeFormat: display.timeFormat, linkTargetMode }
    }),
  )
  return {
    locale,
    timezone,
    timeFormat,
    linkTargetMode,
    currentLocale: resolveLocale(request),
    theme: resolveThemePreference(request),
  }
}

export async function action({ request }: Route.ActionArgs) {
  const auth = await requireAuth(request)
  const formData = await request.formData()
  const parsed = parseSettingsMutation(formData as unknown as FormData, auth)
  if ("error" in parsed) return parsed

  const result = await runEffect(handleSettingsMutation(parsed).pipe(Effect.orDie))
  // saveLocale and saveTheme return a redirect marker (they must set their
  // cookie and reload so the new language/theme is what the server paints).
  // The reload discards any client-side toast, so carry the acknowledgement
  // across it in the URL — see the ?saved handling in the component.
  if (result && typeof result === "object" && "_redirect" in result) {
    const to = (result as { _redirect: string })._redirect
    return redirect(`${to}?saved=1`, {
      headers: { "Set-Cookie": (result as { _cookie: string })._cookie },
    })
  }
  return result
}

export default function GeneralSettings({ loaderData }: Route.ComponentProps) {
  const { t } = useTranslation()
  const localeFormRef = useRef<HTMLFormElement>(null)
  const displayFetcher = useFetcher<typeof action>()
  const themeFetcher = useFetcher<typeof action>()
  const newTabFetcher = useFetcher<typeof action>()
  const [searchParams] = useSearchParams()

  const [tz, setTz] = useState(prefToSelect(loaderData.timezone))
  const [tf, setTf] = useState(prefToSelect(loaderData.timeFormat))

  // One acknowledgement for the whole page, rendered from state rather than
  // fired imperatively. It has to cover two different routes to the same
  // outcome: display prefs settle in place on a fetcher, while language and
  // theme reload the document (their cookie decides what the server renders),
  // and a toast queued before that navigation never survives it — the action
  // redirects with ?saved=1 so the acknowledgement outlives the reload.
  const displayError =
    (displayFetcher.data && "error" in displayFetcher.data ? String(displayFetcher.data.error) : null) ??
    (newTabFetcher.data && "error" in newTabFetcher.data ? String(newTabFetcher.data.error) : null)
  const justSaved =
    searchParams.has("saved") ||
    Boolean(displayFetcher.data && "displayPrefsSaved" in displayFetcher.data) ||
    Boolean(newTabFetcher.data && "linkTargetSaved" in newTabFetcher.data)

  // Submitting straight from the select's change handler posts the PREVIOUS
  // locale: the DS select updates its own form value through React state, which
  // has not reached the DOM yet when the handler runs. Record the choice, let
  // React commit, then submit.
  const [pendingLocale, setPendingLocale] = useState<string | null>(null)
  useEffect(() => {
    if (pendingLocale) localeFormRef.current?.requestSubmit()
  }, [pendingLocale])

  const saveDisplay = (nextTz: string, nextTf: string) => {
    displayFetcher.submit({ intent: "saveDisplayPrefs", timezone: nextTz, timeFormat: nextTf }, { method: "post" })
  }

  // Autosave gives the user nothing to hold on to while the request is in
  // flight — on a slow link the select just sits there. Show the wait in the
  // same slot the acknowledgement lands in, so the row does not jump when one
  // becomes the other. `pendingLocale` covers the language form: it submits
  // with `reloadDocument`, so there is no fetcher state to watch, and it stays
  // set until the document load replaces this component.
  const saving =
    displayFetcher.state !== "idle" ||
    themeFetcher.state !== "idle" ||
    newTabFetcher.state !== "idle" ||
    pendingLocale !== null

  return (
    <Stack gap="lg">
      {displayError && <Alert variant="error">{displayError}</Alert>}
      {!displayError && saving && (
        <Alert variant="info" icon={<Spinner size="sm" />}>
          {t("settings.saving")}
        </Alert>
      )}
      {!displayError && !saving && justSaved && <Alert variant="success">{t("settings.saved")}</Alert>}

      <CardSection title={t("settings.languageLabel")}>
        {/* `reloadDocument` makes this a plain browser form POST rather than a
            client-routed one. Locale lives in a cookie that decides what the
            SERVER renders, so the new language only takes effect on a real
            document load: a client navigation re-runs loaders but leaves the
            already-initialised i18next instance — and the selects' latched
            labels — on the old language. */}
        <Form method="post" reloadDocument ref={localeFormRef}>
          <html.input type="hidden" name="intent" value="saveLocale" />
          <Stack gap="lg">
            <Field.Root>
              <LanguageSelect
                defaultValue={loaderData.locale}
                onValueChange={(v) => {
                  if (!v || v === loaderData.locale) return
                  setPendingLocale(v)
                }}
              />
              <Field.Description>{t("settings.languageHint")}</Field.Description>
            </Field.Root>
          </Stack>
        </Form>
      </CardSection>

      <CardSection title={t("settings.theme.heading")}>
        <Stack gap="lg">
          <Field.Root>
            <Field.Label>{t("settings.theme.label")}</Field.Label>
            <Select.Root
              name="theme"
              defaultValue={loaderData.theme}
              onValueChange={(v) => {
                if (!v || v === loaderData.theme) return
                themeFetcher.submit({ intent: "saveTheme", theme: v }, { method: "post" })
              }}
              initialLabels={{
                dark: t("settings.theme.dark"),
                light: t("settings.theme.light"),
                system: t("settings.theme.system"),
              }}
            >
              <Select.Trigger>
                <Select.Value placeholder={t("settings.theme.label")} />
                <Select.Icon />
              </Select.Trigger>
              <Select.Popup>
                <Select.Item value="system">
                  <Select.ItemText>{t("settings.theme.system")}</Select.ItemText>
                </Select.Item>
                <Select.Item value="dark">
                  <Select.ItemText>{t("settings.theme.dark")}</Select.ItemText>
                </Select.Item>
                <Select.Item value="light">
                  <Select.ItemText>{t("settings.theme.light")}</Select.ItemText>
                </Select.Item>
              </Select.Popup>
            </Select.Root>
            <Field.Description>{t("settings.theme.hint")}</Field.Description>
          </Field.Root>
        </Stack>
      </CardSection>

      <CardSection title={t("settings.links.heading")}>
        <Stack gap="lg">
          <Field.Root>
            <Field.Label>{t("settings.links.label")}</Field.Label>
            <Select.Root
              name="linkTargetMode"
              defaultValue={loaderData.linkTargetMode}
              onValueChange={(v) => {
                if (!v || v === loaderData.linkTargetMode) return
                newTabFetcher.submit({ intent: "saveLinkTargetMode", mode: v }, { method: "post" })
              }}
              initialLabels={{
                auto: t("settings.links.auto"),
                same_tab: t("settings.links.sameTab"),
                new_tab: t("settings.links.newTab"),
              }}
            >
              <Select.Trigger>
                <Select.Value placeholder={t("settings.links.label")} />
                <Select.Icon />
              </Select.Trigger>
              <Select.Popup>
                <Select.Item value="auto">
                  <Select.ItemText>{t("settings.links.auto")}</Select.ItemText>
                </Select.Item>
                <Select.Item value="same_tab">
                  <Select.ItemText>{t("settings.links.sameTab")}</Select.ItemText>
                </Select.Item>
                <Select.Item value="new_tab">
                  <Select.ItemText>{t("settings.links.newTab")}</Select.ItemText>
                </Select.Item>
              </Select.Popup>
            </Select.Root>
            <Field.Description>{t("settings.links.hint")}</Field.Description>
          </Field.Root>
        </Stack>
      </CardSection>

      <CardSection title={t("settings.display.heading")}>
        <Stack gap="lg">
          <Field.Root>
            <Field.Label>{t("settings.display.timezoneLabel")}</Field.Label>
            <Select.Root
              value={tz}
              onValueChange={(v) => {
                const next = v ?? "auto"
                if (next === tz) return
                setTz(next)
                saveDisplay(next, tf)
              }}
            >
              <Select.Trigger>
                <Select.Value placeholder={t("settings.display.timezoneLabel")} />
                <Select.Icon />
              </Select.Trigger>
              <Select.Popup>
                {TIMEZONE_OPTIONS.map((o) => (
                  <Select.Item key={o.value} value={o.value}>
                    <Select.ItemText>
                      {o.value === "auto" ? t("settings.display.timezoneAuto") : o.label}
                    </Select.ItemText>
                  </Select.Item>
                ))}
              </Select.Popup>
            </Select.Root>
          </Field.Root>

          <Field.Root>
            <Field.Label>{t("settings.display.timeFormatLabel")}</Field.Label>
            <Select.Root
              value={tf}
              onValueChange={(v) => {
                const next = v ?? "auto"
                if (next === tf) return
                setTf(next)
                saveDisplay(tz, next)
              }}
            >
              <Select.Trigger>
                <Select.Value placeholder={t("settings.display.timeFormatLabel")} />
                <Select.Icon />
              </Select.Trigger>
              <Select.Popup>
                {TIME_FORMAT_OPTIONS.map((o) => (
                  <Select.Item key={o.value} value={o.value}>
                    <Select.ItemText>{t(`settings.display.timeFormat.${o.value}`)}</Select.ItemText>
                  </Select.Item>
                ))}
              </Select.Popup>
            </Select.Root>
            <Field.Description>
              {t("settings.display.preview")}:{" "}
              {formatDateTime(PREVIEW_SAMPLE, {
                timezone: selectToPref(tz),
                timeFormat: selectToPref(tf),
                locale: loaderData.currentLocale,
              })}
            </Field.Description>
          </Field.Root>
        </Stack>
      </CardSection>
    </Stack>
  )
}
