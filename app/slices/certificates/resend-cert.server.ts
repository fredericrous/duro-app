import { Effect } from "effect"
import * as crypto from "node:crypto"
import { EmailService } from "~/shared/services/EmailService.server"
import { PreferencesRepo } from "~/shared/services/PreferencesRepo.server"
import { CertificateRepo } from "~/shared/services/CertificateRepo.server"
import { CertRevealRepo } from "~/shared/services/CertRevealRepo.server"
import { AuditService } from "~/shared/governance/AuditService.server"
import { CertManager } from "./CertManager.server"

// --- Re-send Cert for Existing User ---

/** How long an emailed cert-reveal link stays valid. */
const REVEAL_TTL_MS = 24 * 60 * 60 * 1000

export interface ResendCertOptions {
  /** Device name carried onto the new cert. */
  label?: string | null
  /**
   * Serial of the cert this issuance replaces. Recorded on both the cert row
   * and the reveal token; the old cert is revoked when the reveal is consumed,
   * never before — the user must have the replacement in hand first, or a
   * renewal would lock them out of an mTLS-gated app.
   */
  renewedFromSerial?: string | null
  /**
   * How the reveal link reaches the device. "email" (default) keeps the
   * historical flow. "link" skips the email entirely and hands the link back
   * to the caller — the /devices page renders it as a QR so the new device
   * scans its way straight to /cert/:token. Same token, same TTL, same
   * single-use semantics either way.
   */
  delivery?: "email" | "link"
}

export const resendCert = (email: string, username: string, opts: ResendCertOptions = {}) =>
  Effect.gen(function* () {
    const cert = yield* CertManager
    const emailService = yield* EmailService
    const prefs = yield* PreferencesRepo
    const certRepo = yield* CertificateRepo
    const revealRepo = yield* CertRevealRepo
    const audit = yield* AuditService

    const tempId = crypto.randomUUID()
    const locale = yield* prefs.getLocale(username)

    // Issue fresh cert. The P12 password is stored in Vault keyed by tempId and
    // is NOT deleted here — it must survive until the recipient reveals it via
    // the emailed scratch-card link, the only surface that hands it out.
    const certResult = yield* cert.issueCertAndP12(email, tempId)

    yield* audit
      .emit({
        eventType: "cert.issued",
        targetType: "user_certificate",
        targetId: certResult.serialNumber,
        metadata: { email, username, renewedFrom: opts.renewedFromSerial ?? null },
      })
      .pipe(Effect.catchAll((e) => Effect.logWarning("cert.issued audit emit failed", { error: String(e) })))

    // Track the certificate
    yield* certRepo
      .store({
        inviteId: null,
        userId: username,
        username,
        email,
        label: opts.label ?? null,
        serialNumber: certResult.serialNumber,
        issuedAt: new Date(),
        expiresAt: certResult.notAfter,
        renewedFromSerial: opts.renewedFromSerial ?? null,
      })
      .pipe(Effect.catchAll((e) => Effect.logWarning("resendCert: failed to store cert record", { error: String(e) })))

    // Mint a single-use, short-lived reveal link for the renewal email. The
    // renewal email carries the P12 file but not the password — the recipient
    // scratches it open at /cert/:token (mirrors onboarding's /invite reveal).
    const reveal = yield* revealRepo.create({
      renewalId: tempId,
      email,
      username,
      expiresAt: new Date(Date.now() + REVEAL_TTL_MS),
      renewedFromSerial: opts.renewedFromSerial ?? null,
      serialNumber: certResult.serialNumber,
    })

    const expiresAt = new Date(Date.now() + REVEAL_TTL_MS).toISOString()

    if ((opts.delivery ?? "email") === "link") {
      // QR flow: the caller shows the link to the authenticated owner —
      // no email leaves the building.
      return {
        success: true as const,
        message: "Certificate ready",
        renewalId: tempId,
        reveal: { token: reveal.token, expiresAt },
      }
    }

    // Send the link-only renewal email (no P12 attachment — the cert is
    // downloaded from the reveal page, behind the same token).
    yield* emailService.sendCertRenewalEmail(email, locale, reveal.token)

    return { success: true as const, message: `Certificate sent to ${email}`, renewalId: tempId }
  }).pipe(Effect.withSpan("resendCert", { attributes: { email, username } }))
