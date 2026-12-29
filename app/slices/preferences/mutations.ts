import { Effect } from "effect"
import { errorMessage } from "~/shared/error-message"
import { PreferencesRepo, type PreferencesError } from "~/shared/services/PreferencesRepo.server"
import { isLinkTargetMode, type LinkTargetMode } from "~/shared/link-target"
import { supportedLngs } from "~/shared/i18n"
import { localeCookieHeader } from "~/shared/i18n.server"
import { isThemePreference, themeCookieHeader } from "~/shared/theme.server"
import { AUTO, TIMEZONE_OPTIONS, TIME_FORMAT_OPTIONS, selectToPref } from "~/shared/datetime"
import type { AuthInfo } from "~/shared/auth.server"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type PreferenceMutation =
  | { intent: "saveLocale"; locale: string; auth: AuthInfo }
  | { intent: "saveDisplayPrefs"; timezone: string | null; timeFormat: string | null; auth: AuthInfo }
  | { intent: "saveTheme"; theme: string; auth: AuthInfo }
  | { intent: "saveLinkTargetMode"; mode: LinkTargetMode; auth: AuthInfo }

export type PreferenceResult = { displayPrefsSaved: true } | { linkTargetSaved: true } | { error: string }

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

function handleSaveDisplayPrefs(timezone: string | null, timeFormat: string | null, auth: AuthInfo) {
  return Effect.gen(function* () {
    const prefs = yield* PreferencesRepo
    yield* prefs.setDisplayPrefs(auth.user!, { timezone, timeFormat })
    return { displayPrefsSaved: true as const } as PreferenceResult
  }).pipe(
    Effect.catchAll((e) =>
      Effect.succeed({ error: errorMessage(e, "Failed to save display preferences") } as PreferenceResult),
    ),
  )
}

function handleSaveLinkTargetMode(mode: LinkTargetMode, auth: AuthInfo) {
  return Effect.gen(function* () {
    // Re-validated here as well as in the parser: defence in depth, the same
    // shape saveTheme uses.
    if (!isLinkTargetMode(mode)) {
      return { error: "Invalid link-target preference" } as PreferenceResult
    }
    const prefs = yield* PreferencesRepo
    yield* prefs.setLinkTargetMode(auth.user!, mode)
    // No cookie / no _redirect marker (unlike saveLocale and saveTheme): only
    // the dashboard layout loader reads this, and it revalidates after the
    // fetcher post — nothing above it in the tree paints with the value.
    return { linkTargetSaved: true as const } as PreferenceResult
  }).pipe(
    Effect.catchAll((e) =>
      Effect.succeed({ error: errorMessage(e, "Failed to save the link-target preference") } as PreferenceResult),
    ),
  )
}

function handleSaveTheme(theme: string, auth: AuthInfo) {
  return Effect.gen(function* () {
    if (!isThemePreference(theme)) {
      return { error: "Invalid theme" } as PreferenceResult
    }
    const prefs = yield* PreferencesRepo
    yield* prefs.setTheme(auth.user!, theme)
    // Redirect marker (like saveLocale): the route sets the theme cookie so the
    // next render — and every future SSR paint — is already in the new theme.
    return { _redirect: "/settings", _cookie: themeCookieHeader(theme) } as unknown as PreferenceResult
  })
}

function handleSaveLocale(locale: string, auth: AuthInfo) {
  return Effect.gen(function* () {
    if (!(supportedLngs as readonly string[]).includes(locale)) {
      return { error: "Invalid language" } as PreferenceResult
    }
    const prefs = yield* PreferencesRepo
    yield* prefs.setLocale(auth.user!, locale)
    // Return a redirect marker — the route handler converts this to an actual redirect
    return { _redirect: "/settings", _cookie: localeCookieHeader(locale) } as any
  })
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

export function handlePreferenceMutation(
  mutation: PreferenceMutation,
): Effect.Effect<any, PreferencesError, PreferencesRepo> {
  switch (mutation.intent) {
    case "saveLocale":
      return handleSaveLocale(mutation.locale, mutation.auth)
    case "saveDisplayPrefs":
      return handleSaveDisplayPrefs(mutation.timezone, mutation.timeFormat, mutation.auth)
    case "saveLinkTargetMode":
      return handleSaveLinkTargetMode(mutation.mode, mutation.auth)
    case "saveTheme":
      return handleSaveTheme(mutation.theme, mutation.auth)
  }
}

// ---------------------------------------------------------------------------
// FormData parser
// ---------------------------------------------------------------------------

export function parsePreferenceMutation(formData: FormData, auth: AuthInfo): PreferenceMutation | { error: string } {
  const intent = formData.get("intent") as string | null

  if (intent === "saveLinkTargetMode") {
    // Only the three known modes. Anything else — including 0033's old
    // "true"/"false" encoding from a stale bundle — is rejected loudly rather
    // than silently persisting a wrong value.
    const mode = formData.get("mode")
    if (!isLinkTargetMode(mode)) return { error: "Invalid link-target preference" }
    return { intent, mode, auth }
  }
  if (intent === "saveTheme") {
    const theme = formData.get("theme") as string
    if (!isThemePreference(theme)) return { error: "Invalid theme" }
    return { intent, theme, auth }
  }
  if (intent === "saveDisplayPrefs") {
    const tzRaw = (formData.get("timezone") as string) || AUTO
    const tfRaw = (formData.get("timeFormat") as string) || AUTO
    if (!TIMEZONE_OPTIONS.some((o) => o.value === tzRaw) || !TIME_FORMAT_OPTIONS.some((o) => o.value === tfRaw)) {
      return { error: "Invalid display preferences" }
    }
    return { intent, timezone: selectToPref(tzRaw), timeFormat: selectToPref(tfRaw), auth }
  }

  // saveLocale is the only intent posted by a real <form> (with an explicit
  // hidden intent field), so nothing depends on an unconditional fallthrough.
  // Being explicit matters during a rolling deploy: an old bundle posting a
  // retired intent used to land here and fail with "Missing locale", which
  // says nothing about what actually went wrong.
  if (intent === "saveLocale" || intent === null) {
    const locale = formData.get("locale") as string
    if (!locale) return { error: "Missing locale" }
    return { intent: "saveLocale", locale, auth }
  }

  return { error: "Unsupported action" }
}
