import { Data, Effect } from "effect"
import { CertManager, CertManagerError } from "~/lib/services/CertManager.server"
import { CertificateRepo, MAX_REVOKE_ATTEMPTS, type RevokeState } from "~/lib/services/CertificateRepo.server"
import { AuditService } from "~/lib/governance/AuditService.server"

/** Which route led to a revocation; recorded in the `cert.revoked` audit metadata. */
export type RevokePath = "admin" | "self" | "recovery" | "reveal" | "user-revoke" | "sweeper" | "api-renewal"

export interface RevokeSerialOptions {
  /** Owner of the cert, when known; recorded in the audit metadata. */
  readonly auditUsername?: string
  /**
   * Who acted; recorded as the audit actor. `audit_events.actor_id` references
   * `principals(id)`, so a caller that has no principal id leaves it out.
   */
  readonly actorId?: string
  readonly path: RevokePath
}

export type RevokeOutcome = Data.TaggedEnum<{
  Revoked: Record<never, never>
  /**
   * `abandoned`: the failure left the row at the attempt cap (a permanent CA
   * refusal, or the last allowed attempt), so the sweeper will not retry it;
   * only a person's Retry re-arms it. Otherwise the sweeper retries it.
   */
  RevokeFailed: { readonly error: string; readonly abandoned: boolean }
}>

const { Revoked, RevokeFailed } = Data.taggedEnum<RevokeOutcome>()

/**
 * Revoke one cert serial in the CA and record the result on its row. Never
 * fails: within a batch a single failure must not abort the rest, so the
 * result is a tagged outcome the caller can count or report. A success marks
 * the row completed and, only when that call is the one that completed it,
 * emits a `cert.revoked` audit event (audit failure is logged, not raised). A
 * failure records the attempt for the sweeper's backoff; a permanent CA
 * refusal sets the attempt count to its cap at once.
 *
 * Called by the admin handlers (`revokeAdminSerial` in admin-users.ts), the
 * revokeInvite and revokeUser workflows (invite.server.ts), recovery approval
 * (recovery.server.ts), `revokeSupersededCert` below, the settings self-revoke,
 * the renewal confirm (cert-renew-by-possession.server.ts) and the duro-worker
 * revocation sweep.
 */
export const revokeSerialForUser = (serial: string, opts: RevokeSerialOptions) =>
  Effect.gen(function* () {
    const cert = yield* CertManager
    const certRepo = yield* CertificateRepo
    const audit = yield* AuditService

    const recordFailure = (error: unknown) =>
      Effect.gen(function* () {
        const message = String(error)
        const attempts =
          error instanceof CertManagerError && error.permanent
            ? yield* certRepo.markRevokeAbandoned(serial, message)
            : yield* certRepo.markRevokeFailed(serial, message)
        const abandoned = attempts >= MAX_REVOKE_ATTEMPTS
        if (abandoned) {
          yield* Effect.logError("revocation abandoned", { serial, attempts, error: message })
        }
        return abandoned
      }).pipe(
        // The row's state is unknown when the mark fails: answer as a retry,
        // which is what the row would be if the mark had landed.
        Effect.catchAll((markError) =>
          Effect.logWarning("cert revocation: marking failed failed", { serial, error: String(markError) }).pipe(
            Effect.as(false),
          ),
        ),
      )

    const emitAudit = audit
      .emit({
        eventType: "cert.revoked",
        actorId: opts.actorId,
        targetType: "user_certificate",
        targetId: serial,
        metadata: { username: opts.auditUsername, path: opts.path },
      })
      .pipe(Effect.catchAll((e) => Effect.logWarning("cert.revoked audit emit failed", { error: String(e) })))

    return yield* cert.revokeCert(serial).pipe(
      Effect.flatMap(() => certRepo.markRevokeCompleted(serial)),
      Effect.flatMap((completedNow) => (completedNow ? emitAudit : Effect.void)),
      Effect.as<RevokeOutcome>(Revoked()),
      Effect.catchAll((e) =>
        recordFailure(e).pipe(Effect.map((abandoned): RevokeOutcome => RevokeFailed({ error: String(e), abandoned }))),
      ),
    )
  })

/**
 * Audit a person's revoke request that re-armed a failed revocation. The
 * pending mark resets `revoke_attempts`, so a row the sweeper abandoned at
 * `MAX_REVOKE_ATTEMPTS` is retried again; this records who did it, whatever
 * the CA answers next. `prior` is the row read before the mark: a row that
 * was not `failed` is a first request, not a re-arm, and emits nothing.
 * `cert.revoked` stays the completion event. An audit failure is logged,
 * never raised, as `cert.revoked`'s is.
 *
 * Best-effort under concurrency: the read and the mark are two statements,
 * so two admins retrying the same row at once may both audit a re-arm. A
 * duplicate audit row is accepted; the revocation itself is unaffected.
 * The reveal link (`revokeSupersededCert`) and the whole-user paths
 * (`revokeAllForUser`) also reset the count but do not call this: their
 * own action is the request, and the reveal link has no principal id.
 */
export const auditRevocationRearm = (
  prior: { readonly serialNumber: string; readonly username: string; readonly revokeState: RevokeState | null } | null,
  opts: { readonly actorId: string; readonly path: RevokePath },
) =>
  prior?.revokeState !== "failed"
    ? Effect.void
    : Effect.flatMap(AuditService, (audit) =>
        audit.emit({
          eventType: "cert.revocation_rearmed",
          actorId: opts.actorId,
          targetType: "user_certificate",
          targetId: prior.serialNumber,
          metadata: { username: prior.username, path: opts.path },
        }),
      ).pipe(
        Effect.catchAll((e) =>
          Effect.logWarning("cert.revocation_rearmed audit emit failed", {
            serial: prior.serialNumber,
            actorId: opts.actorId,
            error: String(e),
          }),
        ),
      )

/**
 * Retire the cert a renewal replaced, once the replacement has actually been
 * revealed to its owner. Best-effort by construction: the user must still get
 * their new certificate even if revoking the old one fails, so every error is
 * swallowed here. A failure leaves revoke_state='failed' on the row: the
 * duro-worker sweeper retries it in the background, and the device list
 * surfaces it with a retry button for an immediate retry.
 *
 * Ownership is re-checked by reading the row rather than trusting an UPDATE's
 * affected-row count, which is driver-dependent here (see setLabel's note).
 */
export const revokeSupersededCert = (serial: string, username: string) =>
  Effect.gen(function* () {
    const certRepo = yield* CertificateRepo
    const existing = yield* certRepo.findBySerial(serial)
    // Already gone, never existed, or not this user's to revoke.
    if (!existing || existing.revokedAt || existing.username !== username) return
    yield* certRepo.markRevokePending(serial, username)
    yield* revokeSerialForUser(serial, { auditUsername: username, actorId: username, path: "reveal" })
  }).pipe(
    Effect.catchAll((e) =>
      Effect.logWarning("[cert-renewal] failed to revoke superseded cert", { serial, error: String(e) }),
    ),
  )
