import { Effect, Data, Schedule } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { AccessInvitationRepo } from "~/lib/governance/AccessInvitationRepo.server"
import { GrantRepo } from "~/lib/governance/GrantRepo.server"
import { AuditService } from "~/lib/governance/AuditService.server"
import { DiscordNotifier } from "~/lib/services/DiscordNotifier.server"
import { PrincipalRepo } from "~/lib/governance/PrincipalRepo.server"
import { EmailService } from "~/lib/services/EmailService.server"
import { config } from "~/lib/config.server"
import { activateGrant } from "~/lib/workflows/grant-activation.server"

/** "Immich, Plex +1": the first two names, then how many more. */
const summarizeApplicationNames = (names: ReadonlyArray<string>) =>
  names.length <= 2 ? names.join(", ") : `${names.slice(0, 2).join(", ")} +${names.length - 2}`

/**
 * Email the invited principal that an access invitation awaits them — otherwise
 * they only discover it by chance on /requests. Resolves the invitee's email
 * and the app names (one query); a missing email is a silent no-op. Callers
 * should treat this as best-effort (catch failures) so it can't block
 * invitation creation.
 */
export const notifyInviteeOfInvitation = (input: {
  invitedPrincipalId: string
  applicationIds: ReadonlyArray<string>
}) =>
  Effect.gen(function* () {
    const principalRepo = yield* PrincipalRepo
    const invitee = yield* principalRepo.findById(input.invitedPrincipalId)
    if (!invitee?.email) return
    const sql = yield* SqlClient.SqlClient
    const distinctIds = [...new Set(input.applicationIds)]
    const rows =
      distinctIds.length === 0
        ? []
        : yield* sql<{
            id: string
            displayName: string | null
          }>`SELECT id, display_name FROM applications WHERE id IN ${sql.in(distinctIds)}`
    const nameById = new Map(rows.map((r) => [r.id, r.displayName ?? r.id]))
    const summary = summarizeApplicationNames(distinctIds.map((id) => nameById.get(id) ?? id))
    const email = yield* EmailService
    yield* email.sendNotificationEmail(
      invitee.email,
      `You've been invited to access ${summary}`,
      `You've been invited to access ${summary}`,
      "An administrator has invited you. Open your requests to accept or decline.",
      { text: "Review your invitation", url: `${config.homeUrl}/requests` },
    )
  }).pipe(Effect.withSpan("notifyInviteeOfInvitation"))

/**
 * Access-invitation lifecycle: an admin invites an existing principal to a
 * role/entitlement on an app; the invitee accepts (which mints + activates the
 * grant) or declines. Accepting is the one path that materialises access, so it
 * is guarded for idempotency and ownership the same way approvals are.
 */
export class AccessInvitationError extends Data.TaggedError("AccessInvitationError")<{
  readonly code: "not_found" | "not_yours" | "not_pending" | "expired" | "no_target" | "db"
  readonly message?: string
}> {}

export interface AcceptOutcome {
  readonly grantIds: ReadonlyArray<string>
  readonly applicationIds: ReadonlyArray<string>
  /** Grants minted but whose provisioning jobs could not be enqueued, even after one retry. */
  readonly failedGrantIds: ReadonlyArray<string>
}

export interface AcceptInput {
  invitationId: string
  /** Governance principal id of the caller — must match the invited principal. */
  principalId: string
}

/** One immediate-ish retry (a short jittered backoff) of an enqueue that failed. */
const retryOnce = Schedule.exponential("100 millis").pipe(Schedule.jittered, Schedule.intersect(Schedule.recurs(1)))

/**
 * Accept an invitation: mint one grant per item (all or nothing), mark it
 * accepted, then enqueue provisioning per grant. Only the invited principal may
 * accept, and only while the invitation is still pending and unexpired.
 * Row-locked + status-guarded so a double-submit cannot mint grants twice. A
 * grant the principal already holds is skipped. An enqueue that fails twice is
 * reported in `failedGrantIds`, audited and announced; the accept still succeeds.
 */
export const acceptInvitation = (input: { invitationId: string; principalId: string }) =>
  Effect.gen(function* () {
    const invRepo = yield* AccessInvitationRepo
    const grantRepo = yield* GrantRepo
    const audit = yield* AuditService
    const sql = yield* SqlClient.SqlClient
    const dbError = () => new AccessInvitationError({ code: "db" })

    // Cheap validation OUTSIDE the grant transaction. In particular, expiring a
    // past-due invitation must be committed even though we then reject the
    // accept — doing it inside the transaction below would roll the expiry back
    // when the effect fails.
    const pre = yield* invRepo.findById(input.invitationId).pipe(Effect.mapError(dbError))
    if (!pre) return yield* new AccessInvitationError({ code: "not_found" })
    if (pre.invitedPrincipalId !== input.principalId) return yield* new AccessInvitationError({ code: "not_yours" })
    if (pre.status !== "pending") return yield* new AccessInvitationError({ code: "not_pending" })
    if (pre.expiresAt && new Date(pre.expiresAt).getTime() <= Date.now()) {
      yield* invRepo.expire(input.invitationId).pipe(Effect.mapError(dbError))
      return yield* new AccessInvitationError({ code: "expired" })
    }

    const outcome = yield* sql.withTransaction(
      Effect.gen(function* () {
        // Lock the row so two concurrent accepts serialize, then re-check status
        // under the lock — the conditional accept below is the real guard.
        yield* sql`SELECT id FROM access_invitations WHERE id = ${input.invitationId} FOR UPDATE`.pipe(
          Effect.mapError(dbError),
        )
        const inv = yield* invRepo.findById(input.invitationId).pipe(Effect.mapError(dbError))

        if (!inv) return yield* new AccessInvitationError({ code: "not_found" })
        if (inv.status !== "pending") return yield* new AccessInvitationError({ code: "not_pending" })

        const items = yield* invRepo.listItems(input.invitationId).pipe(Effect.mapError(dbError))
        if (items.length === 0) return yield* new AccessInvitationError({ code: "no_target" })

        const held = yield* grantRepo.findActiveForPrincipal(inv.invitedPrincipalId).pipe(Effect.mapError(dbError))
        const alreadyHeld = (item: (typeof items)[number]) =>
          held.some(
            (g) =>
              g.roleId === item.roleId && g.entitlementId === item.entitlementId && g.resourceId === item.resourceId,
          )

        const grantIds: string[] = []
        for (const item of items) {
          if (alreadyHeld(item)) continue
          const grant = item.roleId
            ? yield* grantRepo
                .grantRole({
                  principalId: inv.invitedPrincipalId,
                  roleId: item.roleId,
                  resourceId: item.resourceId ?? undefined,
                  grantedBy: inv.invitedBy,
                  reason: "access invitation accepted",
                })
                .pipe(Effect.mapError(dbError))
            : yield* grantRepo
                .grantEntitlement({
                  principalId: inv.invitedPrincipalId,
                  entitlementId: item.entitlementId as string,
                  resourceId: item.resourceId ?? undefined,
                  grantedBy: inv.invitedBy,
                  reason: "access invitation accepted",
                })
                .pipe(Effect.mapError(dbError))
          yield* invRepo.setItemGrant(item.id, grant.id).pipe(Effect.mapError(dbError))
          grantIds.push(grant.id)
        }

        // Conditional accept — 0 rows means a concurrent action already resolved
        // it; treat as not_pending (the transaction rolls the grants back).
        const affected = yield* invRepo.accept(input.invitationId).pipe(Effect.mapError(dbError))
        if (affected === 0) return yield* new AccessInvitationError({ code: "not_pending" })

        const applicationIds = [...new Set(items.map((item) => item.applicationId))]
        yield* audit
          .emit({
            eventType: "access_invitation.accepted",
            actorId: input.principalId,
            targetType: "access_invitation",
            targetId: input.invitationId,
            applicationId: items[0].applicationId,
            metadata: { grantIds, applicationIds },
          })
          .pipe(
            Effect.catchAll((e) =>
              Effect.logWarning("access_invitation.accepted audit emit failed", { error: String(e) }),
            ),
          )

        return { grantIds, applicationIds }
      }),
    )

    // Provision outside the transaction (enqueues + forks the jobs). The only
    // failure here is the enqueue itself, which leaves no job row for the
    // worker's stale-retry loop to find, so retry once, then report it.
    const failedGrantIds: string[] = []
    for (const grantId of outcome.grantIds) {
      const activated = yield* activateGrant(grantId).pipe(Effect.retry(retryOnce), Effect.either)
      if (activated._tag === "Left") {
        failedGrantIds.push(grantId)
        yield* audit
          .emit({
            eventType: "access_invitation.grant_activation_failed",
            actorId: input.principalId,
            targetType: "access_invitation",
            targetId: input.invitationId,
            applicationId: outcome.applicationIds[0],
            metadata: { grantId, error: String(activated.left) },
          })
          .pipe(
            Effect.catchAll((e) =>
              Effect.logWarning("access_invitation.grant_activation_failed audit emit failed", { error: String(e) }),
            ),
          )
      }
    }

    const discord = yield* DiscordNotifier
    yield* discord.notify(
      `Access invitation accepted for application(s) ${outcome.applicationIds.join(", ")}` +
        (failedGrantIds.length > 0
          ? ` — provisioning could not be enqueued for ${failedGrantIds.length} grant(s)`
          : ""),
    )

    return { ...outcome, failedGrantIds } satisfies AcceptOutcome
  }).pipe(Effect.withSpan("acceptInvitation", { attributes: { invitationId: input.invitationId } }))

/** Distinct applications an invitation covers, for its audit record. */
const itemApplicationIds = (invitationId: string) =>
  Effect.gen(function* () {
    const invRepo = yield* AccessInvitationRepo
    const items = yield* invRepo
      .listItems(invitationId)
      .pipe(Effect.mapError(() => new AccessInvitationError({ code: "db" })))
    return [...new Set(items.map((item) => item.applicationId))]
  })

/** Decline an invitation. Only the invited principal may decline; pending-only. */
export const declineInvitation = (input: { invitationId: string; principalId: string }) =>
  Effect.gen(function* () {
    const invRepo = yield* AccessInvitationRepo
    const audit = yield* AuditService

    const inv = yield* invRepo
      .findById(input.invitationId)
      .pipe(Effect.mapError(() => new AccessInvitationError({ code: "db" })))
    if (!inv) return yield* new AccessInvitationError({ code: "not_found" })
    if (inv.invitedPrincipalId !== input.principalId) return yield* new AccessInvitationError({ code: "not_yours" })

    const affected = yield* invRepo
      .decline(input.invitationId)
      .pipe(Effect.mapError(() => new AccessInvitationError({ code: "db" })))
    if (affected === 0) return yield* new AccessInvitationError({ code: "not_pending" })

    const applicationIds = yield* itemApplicationIds(input.invitationId)
    yield* audit
      .emit({
        eventType: "access_invitation.declined",
        actorId: input.principalId,
        targetType: "access_invitation",
        targetId: input.invitationId,
        applicationId: inv.applicationId,
        metadata: { applicationIds },
      })
      .pipe(
        Effect.catchAll((e) => Effect.logWarning("access_invitation.declined audit emit failed", { error: String(e) })),
      )
  }).pipe(Effect.withSpan("declineInvitation", { attributes: { invitationId: input.invitationId } }))

/**
 * Admin retracts a still-pending invitation. Records it as declined (the status
 * enum has no dedicated "cancelled" state) with the admin as actor.
 */
export const cancelInvitation = (input: { invitationId: string; adminPrincipalId: string }) =>
  Effect.gen(function* () {
    const invRepo = yield* AccessInvitationRepo
    const audit = yield* AuditService

    const inv = yield* invRepo
      .findById(input.invitationId)
      .pipe(Effect.mapError(() => new AccessInvitationError({ code: "db" })))
    if (!inv) return yield* new AccessInvitationError({ code: "not_found" })

    const affected = yield* invRepo
      .decline(input.invitationId)
      .pipe(Effect.mapError(() => new AccessInvitationError({ code: "db" })))
    if (affected === 0) return yield* new AccessInvitationError({ code: "not_pending" })

    const applicationIds = yield* itemApplicationIds(input.invitationId)
    yield* audit
      .emit({
        eventType: "access_invitation.cancelled",
        actorId: input.adminPrincipalId,
        targetType: "access_invitation",
        targetId: input.invitationId,
        applicationId: inv.applicationId,
        metadata: { applicationIds },
      })
      .pipe(
        Effect.catchAll((e) =>
          Effect.logWarning("access_invitation.cancelled audit emit failed", { error: String(e) }),
        ),
      )
  }).pipe(Effect.withSpan("cancelInvitation", { attributes: { invitationId: input.invitationId } }))
