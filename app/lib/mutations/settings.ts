import { Clock, Effect } from "effect"
import { errorMessage } from "~/lib/error-message"
import { PreferencesRepo, type PreferencesError } from "~/lib/services/PreferencesRepo.server"
import { CertificateRepo } from "~/lib/services/CertificateRepo.server"
import { CertRevealRepo } from "~/lib/services/CertRevealRepo.server"
import { EmailService } from "~/lib/services/EmailService.server"
import { hashToken } from "~/lib/crypto.server"
import { config } from "~/lib/config.server"
import { isLinkTargetMode, type LinkTargetMode } from "~/lib/link-target"
import { resendCert } from "~/lib/workflows/invite.server"
import { requirePrincipal } from "~/lib/governance/current-principal.server"
import { auditRevocationRearm, revokeSerialForUser } from "~/lib/workflows/cert-revocation.server"
import { reissueClaimLink } from "~/lib/workflows/cert-reveal.server"
import { isRevocationInFlight } from "~/lib/cert-status"
import { deviceBudget } from "~/lib/workflows/device-budget.server"
import { supportedLngs } from "~/lib/i18n"
import { localeCookieHeader } from "~/lib/i18n.server"
import { isThemePreference, themeCookieHeader } from "~/lib/theme.server"
import { AUTO, TIMEZONE_OPTIONS, TIME_FORMAT_OPTIONS, selectToPref } from "~/lib/datetime"
import type { PrincipalRepo } from "~/lib/governance/PrincipalRepo.server"
import type { AuditService } from "~/lib/governance/AuditService.server"
import type { CertManager } from "~/lib/services/CertManager.server"
import type { AuthInfo } from "~/lib/auth.server"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SettingsMutation =
  | { intent: "issueCert"; delivery: "email" | "link"; auth: AuthInfo }
  | { intent: "emailRevealLink"; revealToken: string; auth: AuthInfo }
  | { intent: "showClaimLink"; delivery: "email" | "link"; auth: AuthInfo }
  | { intent: "renewCert"; serialNumber: string; delivery: "email" | "link"; auth: AuthInfo }
  | { intent: "revokeCert"; serialNumber: string; auth: AuthInfo }
  | { intent: "renameCert"; serialNumber: string; label: string | null; auth: AuthInfo }
  | { intent: "saveLocale"; locale: string; auth: AuthInfo }
  | { intent: "saveDisplayPrefs"; timezone: string | null; timeFormat: string | null; auth: AuthInfo }
  | { intent: "saveTheme"; theme: string; auth: AuthInfo }
  | { intent: "saveLinkTargetMode"; mode: LinkTargetMode; auth: AuthInfo }

export type SettingsResult =
  | { certSent: true }
  | { certLinkReady: true; revealToken: string; expiresAt: string; claimUrl: string }
  // `reason` names a refusal the page words itself: an expired row, or a
  // permanent CA refusal that only the person's Retry re-arms.
  | { certError: string; reason?: "expired" | "abandoned" }
  // The CA refused and the row is pending: the sweeper retries it, so the
  // device page says so instead of showing the CA's raw error.
  | { retrying: true }
  | { rateLimited: true; nextAvailable: string }
  | { certRevoked: true }
  | { certRenamed: true }
  | { displayPrefsSaved: true }
  | { linkTargetSaved: true }
  | { error: string }
  | Response

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

function handleIssueCert(auth: AuthInfo, delivery: "email" | "link") {
  return Effect.gen(function* () {
    if (!auth.email) {
      return { certError: "No email associated with your account." } as SettingsResult
    }

    // The budget is the certificates themselves — see ~/lib/device-budget.
    const budget = yield* deviceBudget(auth.user!)
    if (budget.used >= budget.limit && budget.nextAvailable) {
      return { rateLimited: true as const, nextAvailable: budget.nextAvailable }
    }

    // No label here: the device names itself on the claim page (/cert/:token),
    // so the QR and email flows stay identical after this point.
    const result = yield* resendCert(auth.email, auth.user!, { delivery })

    if (result.reveal) {
      return {
        certLinkReady: true as const,
        revealToken: result.reveal.token,
        expiresAt: result.reveal.expiresAt,
        // Built server-side from the same base the renewal email uses: the
        // claim link must ride the public (join) edge — the page origin is
        // the mTLS-gated home host, which a cert-less new device cannot even
        // TLS-handshake with.
        claimUrl: `${config.inviteBaseUrl}/cert/${result.reveal.token}`,
      }
    }
    return { certSent: true as const }
  }).pipe(
    Effect.catchAll((e) => {
      const message = errorMessage(e, "Failed to send certificate")
      return Effect.succeed({ certError: message } as SettingsResult)
    }),
  )
}

/**
 * Email an ALREADY-ISSUED claim link (the QR dialog's "email me this link
 * instead"). Same token, same TTL — no second certificate, no budget spend.
 * Ownership-checked: the reveal row must belong to the caller and be alive.
 */
function handleEmailRevealLink(revealToken: string, auth: AuthInfo) {
  return Effect.gen(function* () {
    const revealRepo = yield* CertRevealRepo
    const emailService = yield* EmailService
    const prefs = yield* PreferencesRepo
    const row = yield* revealRepo.findByTokenHash(hashToken(revealToken))
    if (!row || row.username !== auth.user || new Date(row.expiresAt) < new Date()) {
      return { certError: "Link not found" } as SettingsResult
    }
    const locale = yield* prefs.getLocale(auth.user!)
    yield* emailService.sendCertRenewalEmail(row.email, locale, revealToken)
    return { certSent: true as const } as SettingsResult
  }).pipe(
    Effect.catchAll((e) => Effect.succeed({ certError: errorMessage(e, "Failed to send the link") } as SettingsResult)),
  )
}

/** One renewal per device per day. */
const RENEW_COOLDOWN_MS = 24 * 60 * 60 * 1000

/** Renew refused: true for a pending and a failed revocation alike. */
export const RENEW_WHILE_REVOKING =
  "A revocation was requested for this certificate, so it can’t be renewed. Add a new device instead."

/**
 * Renew one device's certificate.
 *
 * Unlike issueCert this does not spend the per-user 24h budget: that limit
 * exists to cap unbounded issuance of NEW devices, and applying it here would
 * mean a user with several devices could only rescue one expiring cert per day.
 * A renewal is rate-limited per device instead, bounded from both ends — the
 * cert being replaced must have settled for 24h, AND must not already have a
 * replacement younger than that. The first condition is what actually bounds a
 * renewal chain: each renewal produces a fresh cert with no successor, so a
 * successor-only check would let the chain be extended indefinitely.
 *
 * The old cert is not touched here. It is revoked when the new cert's reveal
 * link is opened (see consumeReveal), so a renewal the user never completes
 * cannot lock them out.
 */
function handleRenewCert(serialNumber: string, auth: AuthInfo, delivery: "email" | "link" = "email") {
  return Effect.gen(function* () {
    if (!auth.email) {
      return { certError: "No email associated with your account." } as SettingsResult
    }

    const certRepo = yield* CertificateRepo
    const existing = yield* certRepo.findBySerial(serialNumber)
    // One answer for missing, not-yours, and already-revoked: never confirm the
    // existence of someone else's serial.
    if (!existing || existing.username !== auth.user || existing.revokedAt) {
      return { certError: "Certificate not found" } as SettingsResult
    }
    // A revocation under way (pending, or failed and retried) forbids a
    // replacement. Ownership is proven, so saying why is no oracle; checked
    // before the cooldown so a fresh cert gets this answer, not a wait.
    // Read-then-act: a revoke marked between this read and the issue below
    // still yields a replacement. That holds while a renewal is a person's
    // click; an automated renewal would need the check inside the issue.
    if (isRevocationInFlight(existing)) {
      return { certError: RENEW_WHILE_REVOKING } as SettingsResult
    }

    const successor = yield* certRepo.findLatestRenewalOf(serialNumber)
    const newestIssuedAt = Math.max(
      new Date(existing.issuedAt).getTime(),
      successor ? new Date(successor.issuedAt).getTime() : 0,
    )
    if (Date.now() - newestIssuedAt < RENEW_COOLDOWN_MS) {
      return {
        rateLimited: true as const,
        nextAvailable: new Date(newestIssuedAt + RENEW_COOLDOWN_MS).toISOString(),
      }
    }

    // The device name follows the certificate, so the row keeps its identity in
    // the list across a renewal rather than reappearing as "Unnamed device".
    const replacement = yield* resendCert(auth.email, auth.user!, {
      label: existing.label,
      renewedFromSerial: serialNumber,
      delivery,
    })

    // The /devices page shows the link as a QR, like a new device does.
    if (replacement.reveal) {
      return {
        certLinkReady: true as const,
        revealToken: replacement.reveal.token,
        expiresAt: replacement.reveal.expiresAt,
        claimUrl: `${config.inviteBaseUrl}/cert/${replacement.reveal.token}`,
      } as SettingsResult
    }
    return { certSent: true as const }
  }).pipe(
    Effect.catchAll((e) => {
      const message = errorMessage(e, "Failed to send certificate")
      return Effect.succeed({ certError: message } as SettingsResult)
    }),
  )
}

/**
 * Hand back a device setup the user walked away from — the QR was closed, the
 * phone wasn't ready, the tab was lost. Mints a fresh link against the SAME
 * certificate: nothing is issued and the daily budget is untouched, so being
 * interrupted mid-setup no longer costs a day.
 */
/**
 * A claim link is minted for an email re-send at most once a minute: earlier
 * links stay live, so each re-send would add one. A repeat inside the minute is
 * answered as a wait, never as "sent": the latest link may have been shown on
 * screen, not mailed (the reveal row does not record how it was delivered).
 */
const EMAIL_RESEND_INTERVAL_MS = 60_000

function handleShowClaimLink(auth: AuthInfo, delivery: "email" | "link") {
  return Effect.gen(function* () {
    // Before minting anything: no address means nothing to send, and the
    // waiting link must not be replaced for nothing.
    const email = delivery === "email" ? auth.email : null
    if (delivery === "email") {
      if (!email) return { certError: "No email associated with your account." } as SettingsResult
      const latest = yield* (yield* CertRevealRepo).findLatestLive(auth.user!)
      const now = yield* Clock.currentTimeMillis
      if (latest && now - new Date(latest.createdAt).getTime() < EMAIL_RESEND_INTERVAL_MS) {
        return { certError: "Please wait a minute before sending the link again." } as SettingsResult
      }
    }
    const pending = yield* reissueClaimLink(auth.user!)
    if (!pending) {
      return { certError: "No device setup is waiting." } as SettingsResult
    }
    if (email) {
      // The fresh link goes to the mailbox only: it never rides the response.
      const emailService = yield* EmailService
      const prefs = yield* PreferencesRepo
      const locale = yield* prefs.getLocale(auth.user!)
      yield* emailService.sendCertRenewalEmail(email, locale, pending.token)
      return { certSent: true as const } as SettingsResult
    }
    return {
      certLinkReady: true as const,
      revealToken: pending.token,
      expiresAt: pending.expiresAt,
      claimUrl: `${config.inviteBaseUrl}/cert/${pending.token}`,
    } as SettingsResult
  }).pipe(
    Effect.catchAll((e) => {
      const message = errorMessage(e, "Failed to show the device link")
      return Effect.succeed({ certError: message } as SettingsResult)
    }),
  )
}

function handleRevokeCert(serialNumber: string, auth: AuthInfo) {
  return Effect.gen(function* () {
    // audit_events.actor_id references principals.id: resolve the acting
    // principal before anything is marked or sent to Vault.
    const principal = auth.sub
      ? yield* requirePrincipal(auth.sub).pipe(Effect.catchTag("PrincipalNotFound", () => Effect.succeed(null)))
      : null
    if (!principal) {
      return new Response("Forbidden", { status: 403 }) as SettingsResult
    }
    const certRepo = yield* CertificateRepo
    // Read before the mark: a row that was `failed` is a re-arm. The mark's
    // ownership guard decides whether it is this user's at all.
    const existing = yield* certRepo.findBySerial(serialNumber)
    // An expired row is not marked (nothing retries it). The owner is
    // told why; anyone else gets the answer for an unknown serial.
    const now = new Date(yield* Clock.currentTimeMillis)
    if (existing && !existing.revokedAt && new Date(existing.expiresAt) < now) {
      if (existing.username === auth.user) {
        return { certError: "Certificate has expired", reason: "expired" as const }
      }
      return yield* Effect.fail(new Error("Certificate not found"))
    }
    const affected = yield* certRepo.markRevokePending(serialNumber, auth.user!)
    if (affected === 0) {
      return yield* Effect.fail(new Error("Certificate not found"))
    }
    yield* auditRevocationRearm(existing, { actorId: principal.id, path: "self" })
    const outcome = yield* revokeSerialForUser(serialNumber, {
      auditUsername: auth.user!,
      actorId: principal.id,
      path: "self",
    })
    switch (outcome._tag) {
      case "RevokeFailed":
        // Only a failure the sweeper will retry may promise a retry; an
        // abandoned one (a permanent CA refusal) waits for the person's Retry.
        return outcome.abandoned
          ? ({ certError: outcome.error, reason: "abandoned" } as const)
          : ({ retrying: true } as const)
      case "Revoked":
        // No budget bookkeeping to undo: the revoked cert simply stops counting
        // toward the rolling window, which frees its slot immediately.
        return { certRevoked: true } as const
      default: {
        // A new outcome tag must be answered here, not reported as a success.
        const unhandled: never = outcome
        return unhandled
      }
    }
  }).pipe(
    Effect.catchAll((e) => {
      const message = errorMessage(e, "Failed to revoke certificate")
      return Effect.succeed({ certError: message } as SettingsResult)
    }),
  )
}

function handleRenameCert(serialNumber: string, label: string | null, auth: AuthInfo) {
  return Effect.gen(function* () {
    const certRepo = yield* CertificateRepo
    const affected = yield* certRepo.setLabel(serialNumber, auth.user!, label)
    if (affected === 0) {
      return { certError: "Certificate not found" } as SettingsResult
    }
    return { certRenamed: true as const } as SettingsResult
  }).pipe(
    Effect.catchAll((e) =>
      Effect.succeed({ certError: e instanceof Error ? e.message : "Failed to rename device" } as SettingsResult),
    ),
  )
}

function handleSaveDisplayPrefs(timezone: string | null, timeFormat: string | null, auth: AuthInfo) {
  return Effect.gen(function* () {
    const prefs = yield* PreferencesRepo
    yield* prefs.setDisplayPrefs(auth.user!, { timezone, timeFormat })
    return { displayPrefsSaved: true as const } as SettingsResult
  }).pipe(
    Effect.catchAll((e) =>
      Effect.succeed({ error: errorMessage(e, "Failed to save display preferences") } as SettingsResult),
    ),
  )
}

function handleSaveLinkTargetMode(mode: LinkTargetMode, auth: AuthInfo) {
  return Effect.gen(function* () {
    // Re-validated here as well as in the parser: defence in depth, the same
    // shape saveTheme uses.
    if (!isLinkTargetMode(mode)) {
      return { error: "Invalid link-target preference" } as SettingsResult
    }
    const prefs = yield* PreferencesRepo
    yield* prefs.setLinkTargetMode(auth.user!, mode)
    // No cookie / no _redirect marker (unlike saveLocale and saveTheme): only
    // the dashboard layout loader reads this, and it revalidates after the
    // fetcher post — nothing above it in the tree paints with the value.
    return { linkTargetSaved: true as const } as SettingsResult
  }).pipe(
    Effect.catchAll((e) =>
      Effect.succeed({ error: errorMessage(e, "Failed to save the link-target preference") } as SettingsResult),
    ),
  )
}

function handleSaveTheme(theme: string, auth: AuthInfo) {
  return Effect.gen(function* () {
    if (!isThemePreference(theme)) {
      return { error: "Invalid theme" } as SettingsResult
    }
    const prefs = yield* PreferencesRepo
    yield* prefs.setTheme(auth.user!, theme)
    // Redirect marker (like saveLocale): the route sets the theme cookie so the
    // next render — and every future SSR paint — is already in the new theme.
    return { _redirect: "/settings", _cookie: themeCookieHeader(theme) } as unknown as SettingsResult
  })
}

function handleSaveLocale(locale: string, auth: AuthInfo) {
  return Effect.gen(function* () {
    if (!(supportedLngs as readonly string[]).includes(locale)) {
      return { error: "Invalid language" } as SettingsResult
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

type SettingsServices =
  | CertManager
  | EmailService
  | PreferencesRepo
  | CertificateRepo
  | CertRevealRepo
  | AuditService
  | PrincipalRepo

export function handleSettingsMutation(
  mutation: SettingsMutation,
): Effect.Effect<any, PreferencesError, SettingsServices> {
  switch (mutation.intent) {
    case "issueCert":
      return handleIssueCert(mutation.auth, mutation.delivery)
    case "emailRevealLink":
      return handleEmailRevealLink(mutation.revealToken, mutation.auth)
    case "showClaimLink":
      return handleShowClaimLink(mutation.auth, mutation.delivery)
    case "renewCert":
      return handleRenewCert(mutation.serialNumber, mutation.auth, mutation.delivery)
    case "revokeCert":
      return handleRevokeCert(mutation.serialNumber, mutation.auth)
    case "renameCert":
      return handleRenameCert(mutation.serialNumber, mutation.label, mutation.auth)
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

/** Trim, cap at 64 chars, and collapse empty to null. */
function parseLabel(raw: FormDataEntryValue | null): string | null {
  if (typeof raw !== "string") return null
  const trimmed = raw.trim().slice(0, 64)
  return trimmed.length > 0 ? trimmed : null
}

/**
 * A device presenting its user's revoked certificate may be the lost one,
 * still holding a live session: a link shown on its screen would let it
 * re-enroll itself and undo the revocation. So while it is restricted, every
 * new-device link goes to the mailbox only (the person's decision, 2026-11-26,
 * plan 2026-11-26-revoked-cert-notice). Applied by the /devices action.
 */
export function emailOnlyWhileRevoked(mutation: SettingsMutation): SettingsMutation {
  if (mutation.intent === "issueCert" || mutation.intent === "showClaimLink" || mutation.intent === "renewCert") {
    return { ...mutation, delivery: "email" }
  }
  return mutation
}

/** Email unless the page asks for the link. */
const emailUnlessLink = (formData: FormData) =>
  formData.get("delivery") === "link" ? ("link" as const) : ("email" as const)

/** The preference intents; null when `intent` is not one of them. */
function parsePreferenceMutation(
  intent: string | null,
  formData: FormData,
  auth: AuthInfo,
): SettingsMutation | { error: string } | null {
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
  return null
}

/** The per-device intents; null when `intent` is not one of them. */
function parseCertMutation(
  intent: string | null,
  formData: FormData,
  auth: AuthInfo,
): SettingsMutation | { error: string } | null {
  if (intent === "renewCert") {
    // No label from the form — a renewal inherits the device name of the cert
    // it replaces, which the handler reads server-side.
    const serialNumber = formData.get("serialNumber") as string
    if (!serialNumber) return { error: "Missing serial number" }
    return { intent, serialNumber, delivery: emailUnlessLink(formData), auth }
  }
  if (intent === "revokeCert") {
    const serialNumber = formData.get("serialNumber") as string
    if (!serialNumber) return { error: "Missing serial number" }
    return { intent, serialNumber, auth }
  }
  if (intent === "renameCert") {
    const serialNumber = formData.get("serialNumber") as string
    if (!serialNumber) return { error: "Missing serial number" }
    return { intent, serialNumber, label: parseLabel(formData.get("label")), auth }
  }
  return null
}

export function parseSettingsMutation(formData: FormData, auth: AuthInfo): SettingsMutation | { error: string } {
  const intent = formData.get("intent") as string | null

  if (intent === "issueCert") {
    return { intent, delivery: emailUnlessLink(formData), auth }
  }
  if (intent === "showClaimLink") {
    const delivery = formData.get("delivery") === "email" ? ("email" as const) : ("link" as const)
    return { intent, delivery, auth }
  }
  if (intent === "emailRevealLink") {
    const revealToken = formData.get("revealToken") as string
    if (!revealToken) return { error: "Missing reveal token" }
    return { intent, revealToken, auth }
  }
  const cert = parseCertMutation(intent, formData, auth)
  if (cert !== null) return cert

  const preference = parsePreferenceMutation(intent, formData, auth)
  if (preference !== null) return preference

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
