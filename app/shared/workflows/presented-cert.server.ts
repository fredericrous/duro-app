import { Cause, Duration, Effect, Fiber, Option, Ref } from "effect"
import { isRevocationInFlight } from "~/shared/cert-status"
import { canonicalSerial, parseXfccCert } from "~/shared/client-cert.server"
import { ClientCaTrust } from "~/shared/services/ClientCaTrust.server"
import { CertificateRepo } from "~/shared/services/CertificateRepo.server"
import { CertRevealRepo } from "~/shared/services/CertRevealRepo.server"

/**
 * Is the client certificate this request's device presented one of the
 * signed-in user's own certificates that duro has revoked?
 *
 * `home.daddyshome.fr` (listener duro-https) has no CRL, by design: it is the
 * way back in once the gateway enforces revocation everywhere else. So a
 * revoked certificate still reaches duro there, and duro can point its owner
 * to the devices page instead of leaving them on a page that half works.
 *
 * Read-only, and never fails, defects included (every page waits for it, so a
 * throw here would be a 500): what it cannot tell is `Unavailable` or
 * `Unproven`, which callers treat by what is at stake. The checks run cheapest first, so the common request (a valid cert) costs one parse
 * and one indexed query; the CA check (`ClientCaTrust`, which may refresh
 * from Vault) runs only for a revoked hit.
 *
 * Plan: docs/plans/2026-11-26-revoked-cert-notice.md.
 */
export interface PresentedRevokedCert {
  readonly serial: string
  readonly revokedAt: string
  readonly label: string | null
}

/** The plain shape loader data carries (no Option across the wire). */
export interface PresentedRevokedNotice {
  readonly revokedAt: string
  readonly label: string | null
  /** What else the account holds: a renewal of the presented certificate,
   *  another active one, or nothing (also when the lookup could not tell). */
  readonly replacedBy: "renewal" | "other" | null
}

/** Budget for the check on a page load: every request waits for it. */
export const PRESENTED_CERT_TIMEOUT = Duration.millis(300)

/**
 * What duro knows about the certificate a request's device presented.
 * Absent and "not revoked" are different from "could not tell": the notice
 * and the page confinement fail soft on Unavailable (a slow query must not
 * lock everyone out), the email-only rule fails closed on it (a lost device
 * must not get a link on screen because a lookup timed out).
 */
export type PresentedCertStatus =
  /** One of the user's own certificates, revoked, and proven pki-client's. */
  | { readonly _tag: "Revoked"; readonly cert: PresentedRevokedCert }
  /** No certificate, another user's, unknown, unrevoked, or not pki-client's. */
  | { readonly _tag: "NotRevoked" }
  /** A revoked row of this user's matched, but the client CA check did not
   *  answer in time: treated as revoked (the safe side). */
  | { readonly _tag: "Unproven" }
  /** The lookup itself failed or ran out of time: nothing is known. */
  | { readonly _tag: "Unavailable" }

const notRevoked: PresentedCertStatus = { _tag: "NotRevoked" }
const unproven: PresentedCertStatus = { _tag: "Unproven" }
const unavailable: PresentedCertStatus = { _tag: "Unavailable" }
const revoked = (cert: PresentedRevokedCert): PresentedCertStatus => ({ _tag: "Revoked", cert })

/** Restricted: duro treats the device as presenting a revoked certificate. */
export const isRestricted = (status: PresentedCertStatus): boolean =>
  status._tag === "Revoked" || status._tag === "Unproven"

/** Links by email only: restricted, or not even known (fail closed). */
export const emailOnly = (status: PresentedCertStatus): boolean => status._tag !== "NotRevoked"

export const presentedCertStatus = (
  xfcc: string | null | undefined,
  username: string | null | undefined,
  options: { readonly timeout?: Duration.DurationInput } = {},
): Effect.Effect<PresentedCertStatus, never, CertificateRepo | ClientCaTrust> =>
  Effect.gen(function* () {
    const parsed = parseXfccCert(xfcc)
    if (!username || !parsed) return notRevoked
    const serial = canonicalSerial(parsed.serial)
    const timeout = options.timeout ?? PRESENTED_CERT_TIMEOUT

    const step = yield* Ref.make<"certificate lookup" | "client CA check">("certificate lookup")
    const check = Effect.gen(function* () {
      const certRepo = yield* CertificateRepo
      const cert = yield* certRepo.findBySerialCanonical(serial)
      // Never reveal another user's certificate, nor an unrevoked one.
      if (!cert || cert.username !== username || cert.revokedAt === null) {
        return notRevoked
      }
      // A serial is unique only within one issuer, and this listener also
      // trusts the break-glass root: prove pki-client signed it, last.
      // In a daemon fiber, so a request that times out does not cancel the CA
      // refresh: interrupting the join leaves the fiber running, and it fills
      // the cache for the next check (Effect.disconnect would still interrupt
      // it, only without waiting). ClientCaTrustLive bounds the fetch to 5 s.
      yield* Ref.set(step, "client CA check")
      const trust = yield* ClientCaTrust
      const caCheck = yield* Effect.forkDaemon(trust.clientCaVerdict(parsed.pem))
      const verdict = yield* Fiber.join(caCheck)
      // No CA to ask is not "another CA signed it": a cold cache with Vault
      // down must not let a lost device through (fails closed, like a timeout).
      if (verdict === "unknown") return unproven
      if (verdict === "not-issued") return notRevoked
      return revoked({ serial, revokedAt: cert.revokedAt, label: cert.label })
    }).pipe(
      // Every cause, defects included: a bad row or a dying dependency must
      // cost the notice, never the page. A defect (in the lookup or the CA
      // check) is a bug, not an outage: it logs at Error so it is not read as
      // a database that was briefly down.
      Effect.catchAllCause((cause) =>
        (Cause.isDie(cause)
          ? Effect.logError("presented-cert: check died (a defect); its status is unknown", {
              cause: Cause.pretty(cause),
            })
          : Effect.logWarning("presented-cert: certificate lookup failed; its status is unknown", {
              cause: Cause.pretty(cause),
            })
        ).pipe(Effect.as(unavailable)),
      ),
    )

    const outcome = yield* check.pipe(Effect.timeoutOption(timeout))
    if (Option.isNone(outcome)) {
      const where = yield* Ref.get(step)
      yield* Effect.logWarning(`presented-cert: ${where} timed out after ${Duration.format(Duration.decode(timeout))}`)
      return where === "client CA check" ? unproven : unavailable
    }
    const status = outcome.value
    if (status._tag === "Revoked") {
      yield* Effect.logInfo("presented-cert: the device presented a revoked certificate of its user", {
        serial: status.cert.serial,
      })
    }
    return status
  })

/** The revoked certificate this device presented, if proven: for the notice. */
export const presentedRevokedCert = (xfcc: string | null | undefined, username: string | null | undefined) =>
  presentedCertStatus(xfcc, username).pipe(
    Effect.map((status) =>
      status._tag === "Revoked" ? Option.some(status.cert) : Option.none<PresentedRevokedCert>(),
    ),
  )

/**
 * Which active certificate of the user could stand in for the revoked one.
 * A certificate behind a claim link nobody opened is installed nowhere, and
 * one being revoked is on its way out: neither counts. One with no claim link
 * on record does count: renewal by possession makes none, though a link that
 * failed to be stored looks the same. This words the notice only,
 * so any way of not knowing is `null` and never costs the notice or the page.
 */
const replacementFor = (
  revokedSerial: string,
  username: string,
): Effect.Effect<PresentedRevokedNotice["replacedBy"], never, CertificateRepo | CertRevealRepo> =>
  Effect.gen(function* () {
    const certRepo = yield* CertificateRepo
    const revealRepo = yield* CertRevealRepo
    const valid = yield* certRepo.listValid(username)
    const unopened = new Set((yield* revealRepo.listUnopenedSerials(username)).map(canonicalSerial))
    const candidates = valid.filter(
      (cert) => !isRevocationInFlight(cert) && !unopened.has(canonicalSerial(cert.serialNumber)),
    )
    const renewed = candidates.some(
      (cert) => cert.renewedFromSerial !== null && canonicalSerial(cert.renewedFromSerial) === revokedSerial,
    )
    if (renewed) return "renewal"
    return candidates.length > 0 ? "other" : null
  }).pipe(
    Effect.timeoutOption(PRESENTED_CERT_TIMEOUT),
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Effect.logWarning(
            `presented-cert: replacement lookup timed out after ${Duration.format(PRESENTED_CERT_TIMEOUT)}`,
          ).pipe(Effect.as(null)),
        onSome: (replacedBy) => Effect.succeed(replacedBy),
      }),
    ),
    Effect.catchAllCause((cause) =>
      (Cause.isDie(cause)
        ? Effect.logError("presented-cert: replacement lookup died (a defect)", { cause: Cause.pretty(cause) })
        : Effect.logWarning("presented-cert: replacement lookup failed", { cause: Cause.pretty(cause) })
      ).pipe(Effect.as(null)),
    ),
  )

/** `presentedRevokedCert` in the plain shape loader data carries. */
export const presentedRevokedNotice = (xfcc: string | null | undefined, username: string | null | undefined) =>
  Effect.gen(function* () {
    const hit = yield* presentedRevokedCert(xfcc, username)
    // A hit implies a user; the check narrows the type.
    if (Option.isNone(hit) || !username) return null
    const { serial, revokedAt, label } = hit.value
    const notice: PresentedRevokedNotice = { revokedAt, label, replacedBy: yield* replacementFor(serial, username) }
    return notice
  })
