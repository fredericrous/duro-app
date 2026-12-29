import type { UserCertificate } from "~/shared/services/CertificateRepo.server"

const ONE_DAY_MS = 24 * 60 * 60 * 1000

/**
 * How close a certificate is to expiry. Derived from the wall clock at call
 * time rather than memoised, so a threshold crossed while the page is open
 * takes effect on the next render instead of needing a remount.
 */
export function expiryStatus(expiresAt: string): "ok" | "soon" | "imminent" | "expired" {
  const days = daysUntil(expiresAt)
  if (days <= 0) return "expired"
  if (days <= 7) return "imminent"
  if (days <= 30) return "soon"
  return "ok"
}

export function daysUntil(expiresAt: string): number {
  return Math.ceil((new Date(expiresAt).getTime() - Date.now()) / ONE_DAY_MS)
}

export function certStatus(cert: UserCertificate): "active" | "expired" | "revoked" | "pending" | "failed" {
  // The sweeper skips an expired row, so a pending mark on one never resolves.
  if (cert.revokeState === "pending") return new Date(cert.expiresAt) < new Date() ? "expired" : "pending"
  if (cert.revokeState === "failed") return "failed"
  if (cert.revokedAt) return "revoked"
  if (new Date(cert.expiresAt) < new Date()) return "expired"
  return "active"
}

/**
 * Someone asked for this certificate to be revoked and the CA has not yet
 * confirmed it: the sweep is retrying (`pending`, `failed`) or gave up and the
 * row offers a retry (`failed`, abandoned). Such a certificate is not renewed:
 * the server refuses it and /devices offers no Renew button.
 */
export function isRevocationInFlight(cert: Pick<UserCertificate, "revokeState">): boolean {
  return cert.revokeState === "pending" || cert.revokeState === "failed"
}

/**
 * Whether a person's revoke request can re-arm this certificate's revocation:
 * it failed and the cert has not expired. `certStatus` says `failed` for an
 * expired row too, but the sweeper skips expired rows, so a retry there
 * would do nothing. `>=` is the complement of `certStatus`'s `<` expiry test.
 */
export function canRetryRevocation(cert: Pick<UserCertificate, "revokeState" | "expiresAt">, now: Date): boolean {
  return cert.revokeState === "failed" && new Date(cert.expiresAt) >= now
}

export function statusVariant(status: string): "success" | "error" | "warning" | "default" | "info" {
  switch (status) {
    case "active":
      return "success"
    case "expired":
      return "default"
    case "revoked":
      return "error"
    case "pending":
      return "warning"
    case "failed":
      return "error"
    default:
      return "default"
  }
}
