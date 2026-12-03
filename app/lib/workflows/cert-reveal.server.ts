import { Cause, Duration, Effect, Fiber, Option } from "effect"
import { canonicalSerial, parseXfccCert } from "~/lib/client-cert.server"
import { ClientCaTrust } from "~/lib/services/ClientCaTrust.server"
import { CertRevealRepo } from "~/lib/services/CertRevealRepo.server"
import { CertManager } from "~/lib/services/CertManager.server"
import { CertificateRepo } from "~/lib/services/CertificateRepo.server"
import { hashToken } from "~/lib/crypto.server"
import { revokeSupersededCert } from "~/lib/workflows/cert-revocation.server"
import { defaultDeviceName } from "~/lib/device-name"

/**
 * Persist what KIND of device is claiming the cert, derived from the claim
 * request's User-Agent — the browser opening this page IS the new device, so
 * the server-observed header is more trustworthy than any client-sent field.
 * Stored in its own column, separate from the user-editable label: renaming
 * "iPhone" to "perso" must not erase the fact that it is an iPhone.
 * Best-effort and set-if-null; older reveal rows without a serial are skipped.
 */
const recordClaimedPlatform = (row: { serialNumber: string | null }, userAgent: string | null | undefined) =>
  Effect.gen(function* () {
    if (!row.serialNumber || !userAgent) return
    const platform = defaultDeviceName(userAgent)
    if (!platform) return
    const certRepo = yield* CertificateRepo
    yield* certRepo.setClaimedPlatform(row.serialNumber, platform)
  }).pipe(
    // Metadata, never worth the secret: consumeReveal calls this AFTER the
    // one-time password is burned, so a failure here (every cause, defects
    // included) used to turn into a null-password response and lose it.
    Effect.catchAllCause((cause) =>
      Effect.logWarning("cert-reveal: could not record the claiming platform", { cause: Cause.pretty(cause) }),
    ),
  )

/** Budget for the identity check: the claim page waits for it. */
export const PRESENTED_MATCH_TIMEOUT = Duration.millis(300)

/**
 * Does the device presenting this request's client certificate hold the
 * certificate a reveal delivers? `true` only for the expected serial, signed by
 * the pki-client CA and not revoked; `false` for any other certificate; `null`
 * when it cannot be told (no certificate, a malformed or empty expectation, the
 * CA check unavailable, a timeout, a lookup failure).
 *
 * Why it exists: the home listener has no CRL on purpose (see
 * presented-cert.server.ts), so a revoked or superseded certificate still
 * answers /health. A bare "the probe succeeded" therefore says nothing about
 * whether the REPLACEMENT is installed; a renewing device still holds the old
 * one. Read-only, never fails, and never logs or returns the presented serial
 * or the XFCC.
 */
export const presentedMatchesCert = (xfcc: string | null | undefined, expected: string | null | undefined) =>
  Effect.gen(function* () {
    const parsed = parseXfccCert(xfcc)
    if (!parsed || !expected) return null
    const want = canonicalSerial(expected)
    if (canonicalSerial(parsed.serial) !== want) return false
    const certRepo = yield* CertificateRepo
    const row = yield* certRepo.findBySerialCanonical(want)
    // A missing row is not proof of revocation (storing it is best-effort).
    if (row && row.revokedAt !== null) return false
    // A serial is unique only within one issuer, and this listener also
    // trusts the break-glass root: prove pki-client signed it. A daemon fiber,
    // so a request that times out leaves the CA refresh running (see
    // presentedCertStatus).
    const trust = yield* ClientCaTrust
    const verdict = yield* Fiber.join(yield* Effect.forkDaemon(trust.clientCaVerdict(parsed.pem)))
    if (verdict === "unknown") return null
    return verdict === "issued"
  }).pipe(
    Effect.catchAllCause((cause) =>
      Effect.logWarning("cert-reveal: identity check failed; the match is unknown", {
        cause: Cause.pretty(cause),
      }).pipe(Effect.as(null)),
    ),
    Effect.timeoutOption(PRESENTED_MATCH_TIMEOUT),
    Effect.map((outcome) => (Option.isSome(outcome) ? outcome.value : null)),
  )

/**
 * Resolve the reveal token to its current state. Shared by the loader, action
 * and download route. The loader/download only READ; the password is burned
 * (one-time) only on the explicit reveal POST, so a link-scanner's prefetch GET
 * cannot consume it. The cert (.p12) stays downloadable for the token's 24h
 * lifetime — it's the password that is single-use.
 */
export const resolveReveal = (revealToken: string) =>
  Effect.gen(function* () {
    const revealRepo = yield* CertRevealRepo
    const cert = yield* CertManager
    const row = yield* revealRepo.findByTokenHash(hashToken(revealToken))
    if (!row) return { state: "invalid" as const }
    if (new Date(row.expiresAt) < new Date()) return { state: "expired" as const, row }
    const password = yield* cert.getP12Password(row.renewalId)
    const p12 = yield* cert.getP12(row.renewalId)
    if (!password && !p12) return { state: "consumed" as const, row }
    // Password already burned but the cert is still downloadable.
    if (!password) return { state: "revealed" as const, row }
    return { state: "ok" as const, row, password }
  })

/**
 * Burn the one-time password and, for a renewal, retire the cert it replaces.
 *
 * Revoke-on-reveal is the moment the new certificate demonstrably reached its
 * owner, which is the earliest point the old one can go without risking an
 * mTLS lockout. It is deliberately the last step and cannot fail the reveal:
 * losing a revocation is recoverable, losing the password is not (it exists
 * nowhere else once consumed).
 *
 * Returns the password itself when (and only when) this call burned it: the
 * explicit reveal POST is the single request that ever carries the secret.
 * The loader never does — a GET (prefetchable, cacheable, SSR-serialized)
 * must stay secret-free, so disclosure and burn are one atomic transaction.
 */
export const consumeReveal = (revealToken: string, userAgent?: string | null) =>
  Effect.gen(function* () {
    const revealRepo = yield* CertRevealRepo
    const cert = yield* CertManager
    const result = yield* resolveReveal(revealToken)
    if (result.state !== "ok") return { consumed: false as const, password: null }
    yield* revealRepo.markRevealed(result.row.id)
    yield* cert.consumeP12Password(result.row.renewalId)
    yield* recordClaimedPlatform(result.row, userAgent)
    if (result.row.renewedFromSerial) {
      yield* revokeSupersededCert(result.row.renewedFromSerial, result.row.username)
    }
    return { consumed: true as const, password: result.password }
  })

/**
 * Claim-time device naming: the QR/email link is minted NAME-LESS, and the
 * device names itself on the claim page. Allowed while the token is alive
 * (ok) and after the password was revealed (revealed) — the person holding
 * the link IS the device owner mid-setup; naming after the scratch is the
 * natural order. Never allowed on invalid/expired tokens, and only for
 * reveal rows that carry a serial (older rows predate the column).
 *
 * The label passes the same trim/cap rules as the /devices rename.
 */
export const nameDeviceFromReveal = (revealToken: string, rawLabel: string, userAgent?: string | null) =>
  Effect.gen(function* () {
    const certRepo = yield* CertificateRepo
    const result = yield* resolveReveal(revealToken)
    if (result.state !== "ok" && result.state !== "revealed") {
      return { named: false as const, reason: result.state }
    }
    if (!result.row.serialNumber) {
      return { named: false as const, reason: "unnameable" as const }
    }
    const label = rawLabel.trim().slice(0, 64)
    if (label === "") return { named: false as const, reason: "empty" as const }
    const affected = yield* certRepo.setLabel(result.row.serialNumber, result.row.username, label)
    if (affected === 0) return { named: false as const, reason: "missing" as const }
    yield* recordClaimedPlatform(result.row, userAgent)
    return { named: true as const, label }
  })

/**
 * Has the certificate this reveal delivers already been revoked? Revoking the
 * device you were in the middle of setting up (the refund path below) leaves
 * its reveal row alive; without this check the page would keep offering a
 * link that downloads a dead certificate. A missing cert row is NOT proof of
 * revocation — storing it is best-effort — so that case stays resumable.
 */
const isRevoked = (serialNumber: string | null) =>
  Effect.gen(function* () {
    if (!serialNumber) return false
    const certRepo = yield* CertificateRepo
    const cert = yield* certRepo.findBySerial(serialNumber)
    return cert !== null && cert.revokedAt !== null
  })

/**
 * A device setup left mid-flight: the newest unexpired reveal whose one-time
 * password is still unburned. That is exactly the state worth resuming — the
 * link is fully actionable. Once the password has been scratched the cert is
 * only recoverable by revoking it and starting over, so this deliberately
 * reports nothing rather than offering a link that cannot finish the job.
 *
 * Returns metadata only. The raw token is NOT recoverable (the table stores
 * its hash) and must never ride a loader anyway.
 */
export const findPendingClaim = (username: string) =>
  Effect.gen(function* () {
    const revealRepo = yield* CertRevealRepo
    const cert = yield* CertManager
    const row = yield* revealRepo.findLatestLive(username)
    if (!row) return null
    if (yield* isRevoked(row.serialNumber)) return null
    const password = yield* cert.getP12Password(row.renewalId)
    if (!password) return null
    // Normalised: the pg driver hands back a Date for timestamptz even though
    // the row type says string, and this value crosses into loader data.
    return { expiresAt: new Date(row.expiresAt).toISOString() }
  })

/**
 * Hand the waiting setup back to the user as a fresh link. Mints a NEW reveal
 * token against the SAME renewal: no certificate is issued and the daily
 * budget is untouched, because nothing new was created — this is the same
 * credential, addressed again.
 *
 * The new token inherits the original expiry rather than restarting the 24h
 * clock: re-showing a link must not extend the window the credential was
 * granted for.
 */
export const reissueClaimLink = (username: string) =>
  Effect.gen(function* () {
    const revealRepo = yield* CertRevealRepo
    const cert = yield* CertManager
    const row = yield* revealRepo.findLatestLive(username)
    if (!row) return null
    if (yield* isRevoked(row.serialNumber)) return null
    const password = yield* cert.getP12Password(row.renewalId)
    if (!password) return null
    const { token } = yield* revealRepo.create({
      renewalId: row.renewalId,
      email: row.email,
      username: row.username,
      expiresAt: new Date(row.expiresAt),
      renewedFromSerial: row.renewedFromSerial,
      serialNumber: row.serialNumber,
    })
    return { token, expiresAt: new Date(row.expiresAt).toISOString() }
  })
