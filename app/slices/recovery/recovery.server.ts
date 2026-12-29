import { Data, Effect } from "effect"
import { UserManager } from "~/shared/services/UserManager.server"
import { RecoveryRepo } from "./RecoveryRepo.server"
import { CertificateRepo } from "~/shared/services/CertificateRepo.server"
import { EmailService } from "~/shared/services/EmailService.server"
import { DiscordNotifier } from "~/shared/services/DiscordNotifier.server"
import { AuditService } from "~/shared/governance/AuditService.server"
import { resendCert } from "~/slices/invitations/invite.server"
import { revokeSerialForUser } from "~/slices/certificates/cert-revocation.server"
import { config } from "~/shared/config.server"

// ---------------------------------------------------------------------------
// Admin-approval device recovery.
//
// A user who lost all their devices has no working mTLS cert, so /settings is
// unreachable. They submit their email at the public /recover page; an admin
// reviews and approves (→ resendCert, which emails the reveal link to the
// account's own inbox) or denies. No password is verified and no secret is
// shown on the public path — the admin (a human who knows the user) is the
// verification gate, and the cert is delivered only to the account email.
// ---------------------------------------------------------------------------

const HOUR_MS = 60 * 60 * 1000
const MAX_PER_EMAIL_PER_HOUR = 3
const MAX_PER_IP_PER_HOUR = 10
const MAX_NOTE = 280

export class RecoveryError extends Data.TaggedError("RecoveryError")<{
  readonly code: "not_found" | "issue_failed" | "db"
  readonly message?: string
}> {}

export interface RecoveryRequestInput {
  email: string
  note?: string | null
  requestIp?: string | null
}

/**
 * Record a pending recovery request. Anti-enumeration: succeeds silently on
 * EVERY branch (invalid email, rate-limited, unknown account, duplicate, DB
 * race) so the caller can always show one identical message. Only a real,
 * first, in-budget request for a known account creates a row + notifies admins.
 */
export const requestRecovery = (input: RecoveryRequestInput) =>
  Effect.gen(function* () {
    const email = input.email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return
    const note = input.note ? input.note.trim().slice(0, MAX_NOTE) || null : null
    const ip = input.requestIp ?? null

    const repo = yield* RecoveryRepo

    // Rate-limit per email + per IP. Over budget → silent no-op.
    const since = new Date(Date.now() - HOUR_MS).toISOString()
    if ((yield* repo.countRecentByEmail(email, since)) >= MAX_PER_EMAIL_PER_HOUR) return
    if (ip && (yield* repo.countRecentByIp(ip, since)) >= MAX_PER_IP_PER_HOUR) return

    // Resolve to a real account; unknown email → silent no-op (anti-enumeration).
    const users = yield* UserManager
    const all = yield* users.getUsers.pipe(Effect.orElseSucceed(() => []))
    const user = all.find((u) => u.email.toLowerCase() === email)
    if (!user) return

    // Dedup — at most one open request per email (the unique index is the
    // race-safe backstop; a losing race surfaces as a create error → no-op).
    if (yield* repo.findPendingByEmail(email)) return
    const created = yield* repo.create({ email, username: user.id, note, requestIp: ip }).pipe(Effect.either)
    if (created._tag === "Left") return

    const audit = yield* AuditService
    yield* audit
      .emit({
        eventType: "recovery.requested",
        targetType: "user",
        targetId: user.id,
        metadata: { email, requestId: created.right.id, note },
        ipAddress: ip ?? undefined,
      })
      .pipe(Effect.catchAll((e) => Effect.logWarning("recovery.requested audit emit failed", { error: String(e) })))

    // Best-effort admin notifications; the admin panel is the authoritative
    // list. Discord is the reliable channel (homelab email tends to land in
    // Gmail spam); email is kept as a fallback. Neither can fail the request.
    const discord = yield* DiscordNotifier
    yield* discord.notify(
      `🔐 Device recovery requested for \`${email}\`${note ? ` — “${note}”` : ""}\n` +
        `Review: ${config.homeUrl}/admin/recovery`,
    )

    if (config.adminEmail) {
      const emailSvc = yield* EmailService
      yield* emailSvc
        .sendRecoveryNotificationEmail(config.adminEmail, email, note)
        .pipe(Effect.catchAll((e) => Effect.logWarning("recovery: admin notification failed", { error: String(e) })))
    }
  }).pipe(Effect.withSpan("requestRecovery"))

/** The reviewing admin: the principal id is the audit actor, the username is what the request records. */
export interface RecoveryReviewer {
  readonly principalId: string
  readonly username: string
}

/**
 * Approve a pending request: optionally revoke the user's other devices, then
 * issue a fresh cert (emailed reveal link) + audit.
 *
 * When `revokeOthers` is set (the default for a true loss), every existing cert
 * for the user is revoked FIRST so the freshly-issued one below survives — this
 * closes the hole where a lost/stolen device's cert stays valid until expiry.
 * Each serial is revoked in Vault here; one that fails stays `failed` and the
 * duro-worker revocation sweeper retries it.
 */
export const approveRecovery = (requestId: string, reviewer: RecoveryReviewer, revokeOthers: boolean) =>
  Effect.gen(function* () {
    const repo = yield* RecoveryRepo
    const req = yield* repo.findById(requestId).pipe(Effect.mapError(() => new RecoveryError({ code: "db" })))
    if (!req || req.status !== "pending") return yield* new RecoveryError({ code: "not_found" })

    // Atomically claim the request (pending → approved) BEFORE issuing anything.
    // resendCert mints a Vault cert and emails a reveal link — irreversible
    // side effects — so two admins double-approving (or a double-submit) must
    // not both reach it. markReviewed is a conditional UPDATE ... WHERE
    // status = 'pending'; only the winner gets count 1. The loser stops here
    // with no cert issued and no second reveal email. renewal_id is attached
    // after issuance (below).
    const claimed = yield* repo
      .markReviewed(requestId, "approved", reviewer.username)
      .pipe(Effect.mapError(() => new RecoveryError({ code: "db" })))
    if (claimed === 0) return yield* new RecoveryError({ code: "not_found" })

    // If issuance fails after the claim, reopen the request so an admin can
    // retry — otherwise it would be stuck "approved" with no cert.
    const issue = Effect.gen(function* () {
      let revokedCount = 0
      if (revokeOthers) {
        const certRepo = yield* CertificateRepo
        const revoked = yield* certRepo
          .revokeAllForUser(req.username)
          .pipe(
            Effect.mapError(
              (e) =>
                new RecoveryError({ code: "issue_failed", message: e instanceof Error ? e.message : "revoke failed" }),
            ),
          )
        yield* Effect.forEach(
          revoked,
          (serial) =>
            revokeSerialForUser(serial, {
              auditUsername: req.username,
              actorId: reviewer.principalId,
              path: "recovery",
            }),
          { concurrency: 4 },
        )
        revokedCount = revoked.length
      }

      const result = yield* resendCert(req.email, req.username).pipe(
        Effect.mapError(
          (e) =>
            new RecoveryError({ code: "issue_failed", message: e instanceof Error ? e.message : "resendCert failed" }),
        ),
      )

      yield* repo
        .attachRenewal(requestId, result.renewalId)
        .pipe(Effect.mapError(() => new RecoveryError({ code: "db" })))
      return revokedCount
    })

    const revokedCount = yield* issue.pipe(
      Effect.tapError(() =>
        repo
          .reopen(requestId)
          .pipe(
            Effect.catchAll((e) => Effect.logWarning("recovery: reopening the request failed", { error: String(e) })),
          ),
      ),
    )

    const audit = yield* AuditService
    yield* audit
      .emit({
        eventType: "recovery.approved",
        actorId: reviewer.principalId,
        targetType: "user",
        targetId: req.username,
        metadata: { email: req.email, requestId, revokedOthers: revokeOthers, revokedCount },
      })
      .pipe(Effect.catchAll((e) => Effect.logWarning("recovery.approved audit emit failed", { error: String(e) })))

    return { email: req.email, revokedCount }
  }).pipe(Effect.withSpan("approveRecovery", { attributes: { requestId } }))

/** Deny a pending request + audit. */
export const denyRecovery = (requestId: string, reviewer: RecoveryReviewer) =>
  Effect.gen(function* () {
    const repo = yield* RecoveryRepo
    const affected = yield* repo
      .markReviewed(requestId, "denied", reviewer.username)
      .pipe(Effect.mapError(() => new RecoveryError({ code: "db" })))
    if (affected === 0) return yield* new RecoveryError({ code: "not_found" })

    const audit = yield* AuditService
    yield* audit
      .emit({
        eventType: "recovery.denied",
        actorId: reviewer.principalId,
        targetType: "recovery_request",
        targetId: requestId,
      })
      .pipe(Effect.catchAll((e) => Effect.logWarning("recovery.denied audit emit failed", { error: String(e) })))
  }).pipe(Effect.withSpan("denyRecovery", { attributes: { requestId } }))
