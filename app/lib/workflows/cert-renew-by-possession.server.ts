/**
 * Renewal by possession: a still-valid client certificate asks for its own
 * successor, the owner approves on a duro page, the same certificate collects
 * it once, and the successor confirms, which revokes the predecessor.
 * Possession alone never yields a certificate.
 *
 * Plan: docs/plans/2026-12-23-renew-client-certificate-by-presenting.md.
 */
import { Clock, Data, Effect, Ref } from "effect"
import * as crypto from "node:crypto"
import { canonicalSerial, parseXfccCert } from "~/lib/client-cert.server"
import { isRevocationInFlight } from "~/lib/cert-status"
import { config } from "~/lib/config.server"
import { AuditService } from "~/lib/governance/AuditService.server"
import { PrincipalRepo } from "~/lib/governance/PrincipalRepo.server"
import { ClientCaTrust } from "~/lib/services/ClientCaTrust.server"
import { CertManager, CertPemIssuer, type IssuedPem } from "~/lib/services/CertManager.server"
import { CertificateRepo, type UserCertificate } from "~/lib/services/CertificateRepo.server"
import { CertRenewalRequestRepo, type RenewalRequest } from "~/lib/services/CertRenewalRequestRepo.server"
import { DiscordNotifier } from "~/lib/services/DiscordNotifier.server"
import { revokeSerialForUser } from "~/lib/workflows/cert-revocation.server"

const DAY_MS = 24 * 60 * 60 * 1000
/** How long a request waits for approval, and then for collection. */
export const REQUEST_LIFETIME_MS = 10 * 60 * 1000
/** One renewal per device per day, as the settings page's renew button (mutations/settings.ts). */
export const RENEW_COOLDOWN_MS = DAY_MS

const USER_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ"

/** What every call brings: the gateway's key and the certificate it forwarded. */
export interface PresentedCredentials {
  readonly gatewayKey: string | null
  readonly xfcc: string | null
}

/** A failed check. The caller is told nothing about which one. */
export interface Unauthorized {
  readonly _tag: "Unauthorized"
}

export type RequestOutcome =
  | Unauthorized
  | {
      readonly _tag: "Created"
      readonly requestId: string
      readonly collectSecret: string
      readonly approveUrl: string
      readonly userCode: string
      readonly expiresAt: Date
    }
  | { readonly _tag: "NotDue"; readonly dueDate: Date }
  | { readonly _tag: "Cooldown"; readonly nextAvailable: Date }
  | { readonly _tag: "RequestPending"; readonly expiresAt: Date }

export type CollectOutcome =
  | Unauthorized
  | {
      readonly _tag: "Issued"
      readonly serial: string
      readonly notAfter: Date
      readonly certificate: string
      readonly privateKey: string
      readonly caChain: ReadonlyArray<string>
      readonly nextDueDate: Date
    }
  | { readonly _tag: "Pending" }
  | { readonly _tag: "Gone"; readonly reason: "denied" | "expired" | "collected" }
  | { readonly _tag: "Cooldown"; readonly nextAvailable: Date }
  | { readonly _tag: "IssueFailed" }

export type ConfirmOutcome =
  | Unauthorized
  | { readonly _tag: "Revoked" }
  | { readonly _tag: "RevocationPending" }
  | { readonly _tag: "Expired" }

export type DecisionOutcome =
  | { readonly _tag: "Decided" }
  /** Unknown, or another user's: the caller cannot tell which. */
  | { readonly _tag: "NotFound" }
  | { readonly _tag: "NotPending"; readonly state: RenewalRequest["state"] }

const unauthorized: Unauthorized = { _tag: "Unauthorized" }

/** The certificate stopped passing the guard between two reads. */
class GuardFailed extends Data.TaggedError("GuardFailed")<{ readonly reason: string }> {}

const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest()

/** Digests, so that `timingSafeEqual` gets equal lengths whatever was sent. */
const sameSecret = (presented: string, expected: string) => crypto.timingSafeEqual(sha256(presented), sha256(expected))

/**
 * The principal id of a certificate's owner, for the audit actor. Undefined
 * when there is none under that name: the event still names the username.
 */
const principalIdOf = (username: string) =>
  Effect.flatMap(PrincipalRepo, (principals) => principals.findByExternalId(username)).pipe(
    Effect.map((principal) => principal?.id),
    Effect.catchAll((e) =>
      Effect.logWarning("cert renewal: principal lookup failed", { error: String(e) }).pipe(Effect.as(undefined)),
    ),
  )

/** An audit failure is logged, never raised: the refusal or issue stands either way. */
const audit = (event: {
  readonly eventType: string
  /** Username of the person or certificate holder who acted, when known. */
  readonly actor?: string
  readonly targetId?: string
  readonly metadata: Record<string, unknown>
}) =>
  Effect.gen(function* () {
    const service = yield* AuditService
    yield* service.emit({
      eventType: event.eventType,
      actorId: event.actor ? yield* principalIdOf(event.actor) : undefined,
      targetType: "user_certificate",
      targetId: event.targetId,
      metadata: { ...event.metadata, actor: event.actor },
    })
  }).pipe(
    Effect.catchAll((e) =>
      Effect.logWarning("cert renewal: audit emit failed", { eventType: event.eventType, error: String(e) }),
    ),
  )

const refuse = (reason: string, step: "request" | "collect" | "confirm", serial?: string) =>
  audit({ eventType: "cert.renewal_refused", targetId: serial, metadata: { reason, step, path: "api-renewal" } })

/** Why this row cannot authorize anything at `now`, or null when it can. */
function rowRefusal(row: UserCertificate, now: number): string | null {
  if (row.revokedAt !== null) return "revoked"
  if (isRevocationInFlight(row)) return "revoking"
  if (new Date(row.expiresAt).getTime() <= now) return "expired"
  return null
}

interface Authorized {
  readonly cert: UserCertificate & { readonly userId: string }
  readonly validFrom: number
  readonly validTo: number
}

const withinValidity = (presented: Authorized, now: number) => now >= presented.validFrom && now < presented.validTo

/**
 * The guard the three routes share: the gateway key, a `pki-client`
 * certificate, a row with an owner, both inside their validity, and neither
 * revoked nor being revoked.
 */
const authorize = (credentials: PresentedCredentials, step: "request" | "collect" | "confirm") =>
  Effect.gen(function* () {
    const reject = (reason: string, serial?: string) => refuse(reason, step, serial).pipe(Effect.as(null))

    const expectedKey = config.gatewayKey
    if (!expectedKey || !credentials.gatewayKey || !sameSecret(credentials.gatewayKey, expectedKey)) {
      return yield* reject("gateway_key")
    }
    const parsed = parseXfccCert(credentials.xfcc)
    if (!parsed) return yield* reject("no_certificate")

    const trust = yield* ClientCaTrust
    if ((yield* trust.clientCaVerdict(parsed.pem)) !== "issued") return yield* reject("issuer")

    const certRepo = yield* CertificateRepo
    const row = yield* certRepo.findBySerialCanonical(canonicalSerial(parsed.serial))
    if (!row || row.userId === null) return yield* reject("unknown_certificate")

    const x509 = new crypto.X509Certificate(parsed.pem)
    const presented: Authorized = {
      cert: { ...row, userId: row.userId },
      validFrom: Date.parse(x509.validFrom),
      validTo: Date.parse(x509.validTo),
    }
    const now = yield* Clock.currentTimeMillis
    if (!withinValidity(presented, now)) return yield* reject("certificate_validity", row.serialNumber)
    const refusal = rowRefusal(row, now)
    if (refusal) return yield* reject(refusal, row.serialNumber)
    return presented
  })

/** When the cooldown ends, or null when it has passed. */
const cooldownEnd = (cert: UserCertificate, now: number) =>
  Effect.gen(function* () {
    const certRepo = yield* CertificateRepo
    const successor = yield* certRepo.findLatestRenewalOf(cert.serialNumber)
    const newestIssuedAt = Math.max(
      new Date(cert.issuedAt).getTime(),
      successor ? new Date(successor.issuedAt).getTime() : 0,
    )
    return now - newestIssuedAt < RENEW_COOLDOWN_MS ? new Date(newestIssuedAt + RENEW_COOLDOWN_MS) : null
  })

const newUserCode = () =>
  Array.from({ length: 6 }, () => USER_CODE_ALPHABET[crypto.randomInt(USER_CODE_ALPHABET.length)]).join("")

const formatUserCode = (code: string) => `${code.slice(0, 3)}-${code.slice(3)}`

/** `POST /api/cert/renew`: open a request for the presented certificate. */
export const requestRenewal = (credentials: PresentedCredentials, requesterIp: string | null) =>
  Effect.gen(function* () {
    const presented = yield* authorize(credentials, "request")
    if (!presented) return unauthorized
    const { cert } = presented
    const now = yield* Clock.currentTimeMillis

    const dueAt = new Date(cert.expiresAt).getTime() - config.certRenewDueDays * DAY_MS
    if (now < dueAt) {
      yield* refuse("not_due", "request", cert.serialNumber)
      return { _tag: "NotDue", dueDate: new Date(dueAt) } satisfies RequestOutcome
    }
    const nextAvailable = yield* cooldownEnd(cert, now)
    if (nextAvailable) {
      yield* refuse("cooldown", "request", cert.serialNumber)
      return { _tag: "Cooldown", nextAvailable } satisfies RequestOutcome
    }

    const requests = yield* CertRenewalRequestRepo
    const requestId = crypto.randomBytes(16).toString("hex")
    const collectSecret = crypto.randomBytes(32).toString("base64url")
    const userCode = newUserCode()
    const expiresAt = new Date(now + REQUEST_LIFETIME_MS)
    const created = yield* requests.create({
      id: requestId,
      predecessorSerial: cert.serialNumber,
      userId: cert.userId,
      requesterIp,
      userCode,
      collectSecretHash: sha256(collectSecret).toString("hex"),
      createdAt: new Date(now),
      expiresAt,
    })
    if (created._tag === "AlreadyLive") {
      yield* refuse("request_pending", "request", cert.serialNumber)
      return { _tag: "RequestPending", expiresAt: created.expiresAt } satisfies RequestOutcome
    }

    yield* audit({
      eventType: "cert.renewal_requested",
      actor: cert.userId,
      targetId: cert.serialNumber,
      metadata: { requestId, requesterIp, path: "api-renewal" },
    })
    const discord = yield* DiscordNotifier
    yield* discord.notify(
      `Certificate renewal requested by ${cert.username} (serial ${cert.serialNumber}, ` +
        `IP ${requesterIp ?? "unknown"}), code ${formatUserCode(userCode)}`,
    )
    return {
      _tag: "Created",
      requestId,
      collectSecret,
      approveUrl: `${config.homeUrl}/cert/approve/${requestId}`,
      userCode: formatUserCode(userCode),
      expiresAt,
    } satisfies RequestOutcome
  })

/** What a request that cannot be collected now answers; null when it can. */
function uncollectable(request: RenewalRequest, now: number): CollectOutcome | null {
  if (request.state === "denied" || request.state === "collected" || request.state === "expired") {
    return { _tag: "Gone", reason: request.state }
  }
  if (request.expiresAt.getTime() <= now) return { _tag: "Gone", reason: "expired" }
  return request.state === "pending" ? { _tag: "Pending" } : null
}

/**
 * Revoke a successor whose key is not going to be handed out. Its row may not
 * exist (the store failed), so this asks the CA directly; the row, when there
 * is one, is marked so that the sweeper retries a CA failure.
 */
const discardSuccessor = (serialNumber: string) =>
  Effect.gen(function* () {
    const certManager = yield* CertManager
    const certRepo = yield* CertificateRepo
    yield* certRepo.markRevokePending(serialNumber).pipe(Effect.ignoreLogged)
    yield* certManager.revokeCert(serialNumber).pipe(
      // This runs in an onError finalizer, which is uninterruptible: without this,
      // the timeout could not cut a hung Vault call and the collect would wait on it.
      Effect.interruptible,
      Effect.timeout("15 seconds"),
      Effect.zipRight(certRepo.markRevokeCompleted(serialNumber)),
      Effect.catchAll((e) =>
        // The key never leaves this process, so an unrevoked serial grants nothing.
        Effect.logError("cert renewal: could not revoke a discarded successor", {
          serial: serialNumber,
          error: String(e),
        }),
      ),
    )
  })

/** Issue, store and mark collected, under the request and predecessor locks. */
const issueSuccessor = (requestId: string, presented: Authorized, issued: Ref.Ref<IssuedPem | null>) =>
  Effect.gen(function* () {
    const requests = yield* CertRenewalRequestRepo
    const certRepo = yield* CertificateRepo
    const issuer = yield* CertPemIssuer

    const request = yield* requests.lockById(requestId)
    if (!request) return unauthorized
    const refusal = uncollectable(request, yield* Clock.currentTimeMillis)
    if (refusal) return refusal

    const readPredecessor = Effect.gen(function* () {
      yield* requests.lockCertificate(presented.cert.serialNumber)
      const row = yield* certRepo.findBySerial(presented.cert.serialNumber)
      const now = yield* Clock.currentTimeMillis
      const reason = !row || row.userId !== request.userId ? "unknown_certificate" : rowRefusal(row, now)
      if (!row || reason || !withinValidity(presented, now)) {
        return yield* new GuardFailed({ reason: reason ?? "certificate_validity" })
      }
      return row
    })

    const predecessor = yield* readPredecessor
    const nextAvailable = yield* cooldownEnd(predecessor, yield* Clock.currentTimeMillis)
    if (nextAvailable) return { _tag: "Cooldown", nextAvailable } satisfies CollectOutcome

    const successor = yield* issuer.issuePem(predecessor.email)
    yield* Ref.set(issued, successor)
    // Issuance takes time: the predecessor must still pass before the key leaves.
    yield* readPredecessor

    yield* certRepo.store({
      userId: request.userId,
      username: predecessor.username,
      email: predecessor.email,
      label: predecessor.label,
      serialNumber: successor.serialNumber,
      issuedAt: new Date(yield* Clock.currentTimeMillis),
      expiresAt: successor.notAfter,
      renewedFromSerial: predecessor.serialNumber,
    })
    // The row is locked and read as approved above.
    if (!(yield* requests.markCollected(requestId, successor.serialNumber))) {
      return yield* Effect.dieMessage(`renewal request ${requestId} left 'approved' while locked`)
    }
    return {
      _tag: "Issued",
      serial: successor.serialNumber,
      notAfter: successor.notAfter,
      certificate: successor.certificate,
      privateKey: successor.privateKey,
      caChain: successor.caChain,
      nextDueDate: new Date(successor.notAfter.getTime() - config.certRenewDueDays * DAY_MS),
    } satisfies CollectOutcome
  })

/** `GET /api/cert/renew/:id`: hand an approved successor out, once. */
export const collectRenewal = (credentials: PresentedCredentials, requestId: string, collectSecret: string | null) =>
  Effect.gen(function* () {
    const presented = yield* authorize(credentials, "collect")
    if (!presented) return unauthorized
    const { cert } = presented
    const requests = yield* CertRenewalRequestRepo

    const request = yield* requests.findById(requestId)
    if (
      !request ||
      request.predecessorSerial !== cert.serialNumber ||
      !collectSecret ||
      !sameSecret(sha256(collectSecret).toString("hex"), request.collectSecretHash)
    ) {
      yield* refuse("request_mismatch", "collect", cert.serialNumber)
      return unauthorized
    }
    const early = uncollectable(request, yield* Clock.currentTimeMillis)
    if (early) {
      if (early._tag === "Gone") yield* refuse(early.reason, "collect", cert.serialNumber)
      return early
    }

    const issued = yield* Ref.make<IssuedPem | null>(null)
    const outcome: CollectOutcome = yield* requests.exclusively(issueSuccessor(requestId, presented, issued)).pipe(
      // Outside the transaction, which has rolled back: failures, defects and
      // interrupts alike leave no successor in use.
      Effect.onError(() =>
        Effect.flatMap(Ref.get(issued), (successor) =>
          successor ? discardSuccessor(successor.serialNumber) : Effect.void,
        ),
      ),
      Effect.catchTag("GuardFailed", (e) =>
        refuse(e.reason, "collect", cert.serialNumber).pipe(Effect.as(unauthorized)),
      ),
      Effect.catchAll((e) =>
        Effect.logError("cert renewal: issuing the successor failed", {
          serial: cert.serialNumber,
          error: e.message,
        }).pipe(
          Effect.zipRight(refuse("issue_failed", "collect", cert.serialNumber)),
          Effect.as<CollectOutcome>({ _tag: "IssueFailed" }),
        ),
      ),
    )

    if (outcome._tag === "Issued") {
      yield* audit({
        eventType: "cert.issued",
        actor: cert.userId,
        targetId: outcome.serial,
        metadata: {
          email: cert.email,
          username: cert.username,
          renewedFrom: cert.serialNumber,
          path: "api-renewal",
        },
      })
    } else if (outcome._tag === "Cooldown" || outcome._tag === "Gone") {
      yield* refuse(outcome._tag === "Gone" ? outcome.reason : "cooldown", "collect", cert.serialNumber)
    }
    return outcome
  })

/** `POST /api/cert/renew/confirm`: the successor, presented, retires its predecessor. */
export const confirmRenewal = (credentials: PresentedCredentials) =>
  Effect.gen(function* () {
    const presented = yield* authorize(credentials, "confirm")
    if (!presented) return unauthorized
    const { cert } = presented
    const requests = yield* CertRenewalRequestRepo
    const certRepo = yield* CertificateRepo

    const request = yield* requests.findCollectedBySuccessor(cert.serialNumber)
    if (!request) {
      yield* refuse("not_a_successor", "confirm", cert.serialNumber)
      return unauthorized
    }

    // Both rows are read again under lock, so that a successor revoked in the
    // meantime does not retire anything.
    const predecessor = yield* requests.exclusively(
      Effect.gen(function* () {
        yield* requests.lockCertificate(cert.serialNumber)
        yield* requests.lockCertificate(request.predecessorSerial)
        const now = yield* Clock.currentTimeMillis
        const successorRow = yield* certRepo.findBySerial(cert.serialNumber)
        const row = yield* certRepo.findBySerial(request.predecessorSerial)
        if (!successorRow || rowRefusal(successorRow, now) || !row || row.userId !== successorRow.userId) return null
        if (row.revokedAt !== null) return { row, next: "revoked" as const }
        // A revocation already in flight, or one the sweeper gave up on, keeps
        // its retry state: re-marking would reset its attempts with no audit.
        if (row.revokeState === "pending" || row.revokeState === "failed") return { row, next: "pending" as const }
        // Marks nothing on an expired row, which needs no revocation.
        const marked = yield* certRepo.markRevokePending(row.serialNumber)
        return { row, next: marked > 0 ? ("revoke" as const) : ("expired" as const) }
      }),
    )
    if (!predecessor) {
      yield* refuse("predecessor_mismatch", "confirm", cert.serialNumber)
      return unauthorized
    }
    if (predecessor.next === "revoked") return { _tag: "Revoked" } satisfies ConfirmOutcome
    if (predecessor.next === "pending") return { _tag: "RevocationPending" } satisfies ConfirmOutcome
    if (predecessor.next === "expired") return { _tag: "Expired" } satisfies ConfirmOutcome

    const revoked = yield* revokeSerialForUser(predecessor.row.serialNumber, {
      auditUsername: predecessor.row.username,
      actorId: yield* principalIdOf(predecessor.row.username),
      path: "api-renewal",
    })
    return (revoked._tag === "Revoked" ? { _tag: "Revoked" } : { _tag: "RevocationPending" }) satisfies ConfirmOutcome
  })

/** What the owner's approval page shows of a request. */
export interface RenewalApproval {
  readonly state: RenewalRequest["state"]
  readonly createdAt: Date
  readonly userCode: string
  readonly requesterIp: string | null
  readonly deviceLabel: string | null
  readonly serialNumber: string
  readonly certificateExpiresAt: Date
  readonly minutesLeft: number
  readonly daysUntilCertificateExpiry: number
}

/** The request as its owner sees it, or null when unknown or another user's. */
export const findRenewalForOwner = (requestId: string, userId: string) =>
  Effect.gen(function* () {
    const requests = yield* CertRenewalRequestRepo
    const certRepo = yield* CertificateRepo
    const request = yield* requests.findById(requestId)
    if (!request || request.userId !== userId) return null
    const cert = yield* certRepo.findBySerial(request.predecessorSerial)
    if (!cert) return null

    const now = yield* Clock.currentTimeMillis
    const live = request.state === "pending" || request.state === "approved"
    const certificateExpiresAt = new Date(cert.expiresAt)
    return {
      state: live && request.expiresAt.getTime() <= now ? "expired" : request.state,
      createdAt: request.createdAt,
      userCode: formatUserCode(request.userCode),
      requesterIp: request.requesterIp,
      deviceLabel: cert.label,
      serialNumber: request.predecessorSerial,
      certificateExpiresAt,
      minutesLeft: Math.max(0, Math.ceil((request.expiresAt.getTime() - now) / 60_000)),
      daysUntilCertificateExpiry: Math.max(0, Math.floor((certificateExpiresAt.getTime() - now) / DAY_MS)),
    } satisfies RenewalApproval
  })

const decide = (requestId: string, userId: string, state: "approved" | "denied") =>
  Effect.gen(function* () {
    const requests = yield* CertRenewalRequestRepo
    const now = yield* Clock.currentTimeMillis
    const current = yield* requests.findById(requestId)
    if (!current || current.userId !== userId) return { _tag: "NotFound" } satisfies DecisionOutcome

    const decided = yield* requests.decide({
      id: requestId,
      userId,
      state,
      now: new Date(now),
      expiresAt: state === "approved" ? new Date(now + REQUEST_LIFETIME_MS) : current.expiresAt,
    })
    if (!decided) {
      const latest = (yield* requests.findById(requestId)) ?? current
      const expired = latest.state === "pending" && latest.expiresAt.getTime() <= now
      return { _tag: "NotPending", state: expired ? "expired" : latest.state } satisfies DecisionOutcome
    }
    yield* audit({
      eventType: state === "approved" ? "cert.renewal_approved" : "cert.renewal_denied",
      actor: userId,
      targetId: current.predecessorSerial,
      metadata: { requestId, path: "api-renewal" },
    })
    return { _tag: "Decided" } satisfies DecisionOutcome
  })

/**
 * The owner approves a pending request. The caller (the approval page) must
 * have proven a fresh second-factor login of `userId` first.
 */
export const approveRequest = (requestId: string, userId: string) => decide(requestId, userId, "approved")

/** The owner denies a pending request; same precondition as `approveRequest`. */
export const denyRequest = (requestId: string, userId: string) => decide(requestId, userId, "denied")
