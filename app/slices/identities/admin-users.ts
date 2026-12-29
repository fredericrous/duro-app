import { Effect, Option } from "effect"
import { errorMessage } from "~/shared/error-message"
import { CertificateRepo } from "~/shared/services/CertificateRepo.server"
import { InviteRepo } from "~/shared/services/InviteRepo.server"
import { revokeUser, resendCert } from "~/slices/invitations/invite.server"
import { requirePrincipal } from "~/shared/governance/current-principal.server"
import {
  auditRevocationRearm,
  revokeSerialForUser,
  type RevokeOutcome,
} from "~/slices/certificates/cert-revocation.server"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AdminUsersMutation =
  | { intent: "revokeUser"; username: string; email: string; reason?: string }
  | { intent: "resendCert"; username: string; email: string }
  | { intent: "revokeCert"; serialNumber: string }
  | { intent: "revokeAllCerts"; username: string }
  | { intent: "reinviteRevoked"; revocationId: string }
  | { intent: "revokeCertsBatch"; serialNumbers: string[] }
  | { intent: "revokeAllCertsBatch"; usernames: string[] }

export type AdminUsersResult =
  | { success: true; message: string; reinviteEmail?: string }
  | { error: string }
  /** The CA refused this time; the row is marked for the sweeper, which retries it. */
  | { error: string; retrying: true }
  /** The row is expired: nothing retries it, so there is nothing to revoke. */
  | { error: string; reason: "expired" | "abandoned" }
  | { certRevoked: true; serialNumber: string }
  /** `expired` and `skipped` are the batch's: the revoke-all answers carry neither. */
  | { certsRevoked: true; count: number; failed: number; expired?: number; skipped?: number }
  | Response

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

const revokeAdminSerial = (serial: string, username: string | undefined, actorId: string) =>
  revokeSerialForUser(serial, { auditUsername: username, actorId, path: "admin" })

const tallyOutcomes = (outcomes: ReadonlyArray<RevokeOutcome>) => {
  const count = outcomes.filter((outcome) => outcome._tag === "Revoked").length
  return { count, failed: outcomes.length - count }
}

const forbidden = () => new Response("Forbidden", { status: 403 })

type RevokeUserMutation = Extract<AdminUsersMutation, { intent: "revokeUser" }>

/** Revokes the user with the admin's principal as the audit actor. */
const revokeUserAs = (mutation: RevokeUserMutation, principalId: string, actorSub: string) =>
  revokeUser(mutation.username, mutation.email, { principalId, revokedBy: actorSub }, mutation.reason).pipe(
    Effect.as({ success: true as const, message: `User ${mutation.username} revoked` }),
  )

/**
 * One admin revoke of one serial: mark it pending, audit a re-arm when the
 * row was `failed`, then revoke it in the CA. The pending mark gates the
 * revoke and is the one judge of expiry, by the database's clock: a serial
 * it does not claim is `"expired"` when the row still stands unrevoked, and
 * `"skipped"` when it is unknown or already revoked. Neither is revoked nor
 * audited as a re-arm; a batch counts both.
 */
const markAndRevokeAdminSerial = (serial: string, actorId: string) =>
  Effect.gen(function* () {
    const certRepo = yield* CertificateRepo
    // Read before the mark: a row that was `failed` is a re-arm.
    const existing = yield* certRepo.findBySerial(serial)
    const affected = yield* certRepo.markRevokePending(serial)
    if (affected === 0) {
      if (!existing || existing.revokedAt) return "skipped" as const
      // The admin mark has no ownership guard, so it refuses an unrevoked row
      // only when `expires_at <= NOW()`. Re-read to tell that from a revoke
      // that landed in between: the answer then matches the row, so a stale
      // panel's Retry on an expired row says "expired".
      const current = yield* certRepo.findBySerial(serial)
      return current && !current.revokedAt ? ("expired" as const) : ("skipped" as const)
    }
    yield* auditRevocationRearm(existing, { actorId, path: "admin" })
    return yield* revokeAdminSerial(serial, existing?.username, actorId)
  })

/** The answer to one admin revoke of one serial, as the panel shows it. */
const revokeCertResult = (outcome: RevokeOutcome | "skipped" | "expired", serialNumber: string): AdminUsersResult => {
  if (outcome === "expired") return { error: "Certificate has expired", reason: "expired" as const }
  if (outcome === "skipped") return { error: "Certificate not found or already revoked" }
  switch (outcome._tag) {
    case "Revoked":
      return { certRevoked: true as const, serialNumber }
    case "RevokeFailed":
      // An abandoned failure (a permanent CA refusal) is not retried by the
      // sweeper: say so rather than promise a retry.
      return outcome.abandoned
        ? { error: `Revocation failed (${outcome.error}); it will not be retried`, reason: "abandoned" as const }
        : { error: `Revocation failed (${outcome.error}); it will be retried`, retrying: true as const }
    default: {
      // A new outcome tag must be answered here, not reported as a success.
      const unhandled: never = outcome
      return unhandled
    }
  }
}

/**
 * `actorSub` is the admin's OIDC subject. Audit events record the principal
 * id (audit_events.actor_id references principals.id), so the revoking intents
 * resolve it before changing anything and answer 403 when there is none.
 */
export function handleAdminUsersMutation(mutation: AdminUsersMutation, actorSub: string) {
  return Effect.gen(function* () {
    const resolveActorId = () =>
      requirePrincipal(actorSub).pipe(
        Effect.map((principal) => principal.id),
        Effect.catchTag("PrincipalNotFound", () => Effect.succeed(null)),
      )
    switch (mutation.intent) {
      case "revokeUser":
        return yield* Option.fromNullable(yield* resolveActorId()).pipe(
          Option.match({
            onNone: () => Effect.succeed(forbidden()),
            onSome: (principalId) => revokeUserAs(mutation, principalId, actorSub),
          }),
        )

      case "resendCert": {
        const result = yield* resendCert(mutation.email, mutation.username)
        return result as AdminUsersResult
      }

      case "revokeCert": {
        const actorId = yield* resolveActorId()
        if (actorId === null) return forbidden()
        const outcome = yield* markAndRevokeAdminSerial(mutation.serialNumber, actorId)
        return revokeCertResult(outcome, mutation.serialNumber)
      }

      case "revokeAllCerts": {
        const actorId = yield* resolveActorId()
        if (actorId === null) return forbidden()
        const certRepo = yield* CertificateRepo
        const serials = yield* certRepo.revokeAllForUser(mutation.username)
        const outcomes = yield* Effect.forEach(
          serials,
          (serial) => revokeAdminSerial(serial, mutation.username, actorId),
          { concurrency: 4 },
        )
        return { certsRevoked: true as const, ...tallyOutcomes(outcomes) }
      }

      case "reinviteRevoked": {
        const repo = yield* InviteRepo
        const revocations = yield* repo.findRevocations()
        const revocation = revocations.find((r) => r.id === mutation.revocationId) ?? null
        if (!revocation) return { error: "Revocation not found" }
        yield* repo.deleteRevocation(mutation.revocationId)
        return {
          success: true as const,
          message: `Revocation cleared for ${revocation.email}. You can now re-invite them.`,
          reinviteEmail: revocation.email,
        }
      }

      case "revokeCertsBatch": {
        const actorId = yield* resolveActorId()
        if (actorId === null) return forbidden()
        // A failed serial does not abort the batch: each yields its own outcome.
        // holds-until: a serial named twice in one batch is claimed exclusively (it can be revoked twice today).
        const attempted = yield* Effect.forEach(
          mutation.serialNumbers,
          (serial) =>
            markAndRevokeAdminSerial(serial, actorId).pipe(
              Effect.map((outcome) => (typeof outcome === "string" ? outcome : outcome._tag)),
            ),
          { concurrency: 4 },
        )
        const count = attempted.filter((tag) => tag === "Revoked").length
        const failed = attempted.filter((tag) => tag === "RevokeFailed").length
        const expired = attempted.filter((tag) => tag === "expired").length
        const skipped = attempted.filter((tag) => tag === "skipped").length
        return { certsRevoked: true as const, count, failed, expired, skipped }
      }

      case "revokeAllCertsBatch": {
        const actorId = yield* resolveActorId()
        if (actorId === null) return forbidden()
        const certRepo = yield* CertificateRepo
        const tallies = yield* Effect.forEach(mutation.usernames, (username) =>
          Effect.gen(function* () {
            const serials = yield* certRepo.revokeAllForUser(username)
            const outcomes = yield* Effect.forEach(serials, (serial) => revokeAdminSerial(serial, username, actorId), {
              concurrency: 4,
            })
            return tallyOutcomes(outcomes)
          }),
        )
        return {
          certsRevoked: true as const,
          count: tallies.reduce((sum, tally) => sum + tally.count, 0),
          failed: tallies.reduce((sum, tally) => sum + tally.failed, 0),
        }
      }
    }
  }).pipe(
    Effect.catchAll((e) => {
      const message = errorMessage(e, "Operation failed")
      return Effect.succeed({ error: message } as AdminUsersResult)
    }),
  )
}

// ---------------------------------------------------------------------------
// FormData parser
// ---------------------------------------------------------------------------

export function parseAdminUsersMutation(formData: FormData): AdminUsersMutation | { error: string } {
  const intent = formData.get("intent") as string
  switch (intent) {
    case "revokeUser": {
      const username = formData.get("username") as string
      const email = formData.get("email") as string
      const reason = (formData.get("reason") as string) || undefined
      if (!username || !email) return { error: "Missing username or email" }
      return { intent, username, email, reason }
    }
    case "resendCert": {
      const username = formData.get("username") as string
      const email = formData.get("email") as string
      if (!username || !email) return { error: "Missing username or email" }
      return { intent, username, email }
    }
    case "revokeCert": {
      const serialNumber = formData.get("serialNumber") as string
      if (!serialNumber) return { error: "Missing serial number" }
      return { intent, serialNumber }
    }
    case "revokeAllCerts": {
      const username = formData.get("username") as string
      if (!username) return { error: "Missing username" }
      return { intent, username }
    }
    case "reinviteRevoked": {
      const revocationId = formData.get("revocationId") as string
      if (!revocationId) return { error: "Missing revocation ID" }
      return { intent, revocationId }
    }
    case "revokeCertsBatch": {
      const serialNumbers = formData.getAll("serialNumbers") as string[]
      if (serialNumbers.length === 0) return { error: "Missing serial numbers" }
      return { intent, serialNumbers }
    }
    case "revokeAllCertsBatch": {
      const usernames = formData.getAll("usernames") as string[]
      if (usernames.length === 0) return { error: "Missing usernames" }
      return { intent, usernames }
    }
    default:
      return { error: "Unknown action" }
  }
}
