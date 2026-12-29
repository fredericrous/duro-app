const isDevServer = process.env.NODE_ENV === "development" && process.env.VITEST !== "true"

/** A positive integer, or `fallback` when unset or anything else. */
export function positiveIntOr(raw: string | undefined, fallback: number): number {
  return raw !== undefined && /^[1-9][0-9]*$/.test(raw) ? Number(raw) : fallback
}

export const config = {
  appName: process.env.APP_NAME ?? (isDevServer ? "Duro" : "Daddyshome"),
  allowedOriginSuffix: process.env.ALLOWED_ORIGIN_SUFFIX ?? (isDevServer ? "localhost" : "daddyshome.fr"),
  homeUrl: process.env.HOME_URL ?? "https://home.daddyshome.fr",
  /** A certificate may be renewed by possession this many days before it expires. */
  certRenewDueDays: positiveIntOr(process.env.CERT_RENEW_DUE_DAYS, 14),
  /** Shared with the gateway, which injects it on the renew API paths. Unset refuses every request. */
  gatewayKey: process.env.DURO_GATEWAY_KEY || null,
  inviteBaseUrl: process.env.INVITE_BASE_URL ?? "https://join.daddyshome.fr",
  adminGroupName: process.env.ADMIN_GROUP_NAME ?? "lldap_admin",
  /** Where admin notifications (e.g. device-recovery requests) are sent. */
  adminEmail: process.env.ADMIN_EMAIL ?? null,
  /** Self-service device recovery (admin-approval) is off unless explicitly enabled. */
  recoveryEnabled: process.env.RECOVERY_ENABLED === "true",
  /** Discord incoming webhook for admin notifications (recovery requests, …). */
  discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL ?? null,
  isSystemUser: (username: string) => username === "admin" || username.endsWith("-service"),
  appDescription: process.env.APP_DESCRIPTION ?? "a private platform for media, productivity, and more",
  categoryOrder: (process.env.CATEGORY_ORDER ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  operatorApiUrl: process.env.OPERATOR_API_URL ?? "",
  /**
   * In-cluster base URL of the Forgejo git forge API (self-service SSH keys).
   * Empty when not configured — the settings UI hides the Git access tab and
   * the /settings/git loader redirects, so no Forgejo code path runs.
   */
  forgejoUrl: process.env.FORGEJO_URL ?? "",
  /** User-facing Forgejo URL for "sign in once" CTAs and outbound links. */
  forgejoPublicUrl: process.env.FORGEJO_PUBLIC_URL ?? "",
  /**
   * Base URL of the identity provider's user portal (e.g. Authelia).
   * Empty when not configured — the settings UI hides the Account & security
   * card in that case so users don't see broken external links.
   */
  autheliaUrl: process.env.AUTHELIA_URL ?? "",
} as const

/**
 * Check whether a request's Origin matches the allowed suffix.
 *
 * Only ever called on state-changing actions (POST), never on loaders, so a
 * missing Origin is treated as DENY: modern browsers always send Origin on a
 * same-origin state-changing request, and accepting its absence would let a
 * caller skip the CSRF check entirely by simply omitting the header.
 */
export function isOriginAllowed(origin: string | null): boolean {
  if (!origin) return false
  try {
    return new URL(origin).hostname.endsWith(config.allowedOriginSuffix)
  } catch {
    return false
  }
}
