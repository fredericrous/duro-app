import { Effect, Option } from "effect"
import { errorMessage } from "~/lib/error-message"
import { CertificateRepo } from "~/lib/services/CertificateRepo.server"
import { InviteRepo } from "~/lib/services/InviteRepo.server"
import { revokeUser, resendCert } from "~/lib/workflows/invite.server"
import { requirePrincipal } from "~/lib/governance/current-principal.server"
import { auditRevocationRearm, revokeSerialForUser, type RevokeOutcome } from "~/lib/workflows/cert-revocation.server"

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
  | { certRevoked: true; serialNumber: string }
  | { certsRevoked: true; count: number; failed: number }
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
        const certRepo = yield* CertificateRepo
        const existing = yield* certRepo.findBySerial(mutation.serialNumber)
        const affected = yield* certRepo.markRevokePending(mutation.serialNumber)
        if (affected === 0) {
          return { error: "Certificate not found or already revoked" }
        }
        yield* auditRevocationRearm(existing, { actorId, path: "admin" })
        const outcome = yield* revokeAdminSerial(mutation.serialNumber, existing?.username, actorId)
        if (outcome._tag === "RevokeFailed") {
          return { error: `Revocation failed (${outcome.error}); it will be retried` }
        }
        return { certRevoked: true as const, serialNumber: mutation.serialNumber }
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
        const certRepo = yield* CertificateRepo
        const attempted = yield* Effect.forEach(
          mutation.serialNumbers,
          (serial) =>
            // The markRevokePending gate stays paired with its revoke: a serial
            // is only revoked (and counted) if the pending mark claimed it.
            Effect.gen(function* () {
              // Read before the mark: a row that was `failed` is a re-arm.
              const existing = yield* certRepo.findBySerial(serial)
              const affected = yield* certRepo.markRevokePending(serial)
              if (affected === 0) return "skipped" as const
              yield* auditRevocationRearm(existing, { actorId, path: "admin" })
              // Continue on failure (was Effect.tapError, which aborted the whole
              // batch on the first bad serial and reported total failure).
              const outcome = yield* revokeAdminSerial(serial, existing?.username, actorId)
              return outcome._tag
            }),
          { concurrency: 4 },
        )
        const count = attempted.filter((tag) => tag === "Revoked").length
        const failed = attempted.filter((tag) => tag === "RevokeFailed").length
        return { certsRevoked: true as const, count, failed }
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
