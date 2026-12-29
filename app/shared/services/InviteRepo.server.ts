import { Context, Effect, Data, Layer, ParseResult, Schema } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import * as SqlError from "@effect/sql/SqlError"
import * as crypto from "node:crypto"
import { hashToken } from "~/shared/crypto.server"
import { MigrationsRan } from "~/shared/db/client.server"
import { Coerced } from "~/shared/governance/types"

const now = () => new Date().toISOString()
const addDays = (days: number) => {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return d.toISOString()
}
// ---------------------------------------------------------------------------
// Invite lifecycle
// ---------------------------------------------------------------------------

// Storage detail: revocation is encoded in the used_by column with sentinel
// values (pre-dates this ADT; changing it needs a data migration). They are
// parsed into `status` at the repo boundary and MUST NOT leak past this file.
const USED_BY_REVOKED = "__revoked__"
const USED_BY_REVOKING = "__revoking__"

/**
 * Lifecycle discriminant derived from the row's tracking columns, so callers
 * branch on one field instead of reconstructing states from flag conjunctions
 * (and illegal combinations are confined to this single derivation).
 *
 * Precedence: Revoking/Revoked win over Failed (a failed invite that was
 * cleaned up is revoked), Failed wins over the pending funnel. Expiry is
 * deliberately NOT a status — it is a function of the current time; compare
 * `expiresAt` at the point of use.
 */
export type InviteStatus =
  | {
      readonly _tag: "Pending"
      readonly certIssued: boolean
      readonly emailSent: boolean
      readonly certVerified: boolean
    }
  | { readonly _tag: "Failed"; readonly failedAt: string; readonly lastError: string | null }
  | { readonly _tag: "Accepted"; readonly usedAt: string; readonly usedBy: string | null }
  | { readonly _tag: "Revoking"; readonly revertPrNumber: number | null }
  | { readonly _tag: "Revoked" }

interface InviteLifecycleFields {
  usedAt: string | null
  usedBy: string | null
  failedAt: string | null
  lastError: string | null
  certIssued: boolean
  emailSent: boolean
  certVerified: boolean
  revertPrNumber: number | null
}

/** Pure derivation of the lifecycle status; exported for test factories. */
export const inviteStatus = (r: InviteLifecycleFields): InviteStatus => {
  if (r.usedBy === USED_BY_REVOKING) return { _tag: "Revoking", revertPrNumber: r.revertPrNumber }
  if (r.usedBy === USED_BY_REVOKED) return { _tag: "Revoked" }
  if (r.failedAt !== null) return { _tag: "Failed", failedAt: r.failedAt, lastError: r.lastError }
  if (r.usedAt !== null) return { _tag: "Accepted", usedAt: r.usedAt, usedBy: r.usedBy }
  return { _tag: "Pending", certIssued: r.certIssued, emailSent: r.emailSent, certVerified: r.certVerified }
}

/** True once the invite token can no longer be redeemed (accepted, revoked, or mid-revocation). */
export const isConsumed = (s: InviteStatus): boolean =>
  s._tag === "Accepted" || s._tag === "Revoked" || s._tag === "Revoking"

export interface Invite {
  id: string
  token: string
  tokenHash: string
  email: string
  groups: string
  groupNames: string
  invitedBy: string
  createdAt: string
  expiresAt: string
  usedAt: string | null
  usedBy: string | null
  certIssued: boolean
  prCreated: boolean
  prNumber: number | null
  prMerged: boolean
  emailSent: boolean
  attempts: number
  lastAttemptAt: string | null
  reconcileAttempts: number
  lastReconcileAt: string | null
  lastError: string | null
  failedAt: string | null
  certUsername: string | null
  certVerified: boolean
  certVerifiedAt: string | null
  revertPrNumber: number | null
  revertPrMerged: boolean
  locale: string
  openToken: string | null
  firstOpenedAt: string | null
  lastOpenedAt: string | null
  openCount: number
  lastOpenUserAgent: string | null
  firstClickedAt: string | null
  lastClickedAt: string | null
  clickCount: number
  lastClickUserAgent: string | null
  messageId: string | null
  deliveryStatus: string | null
  deliveredAt: string | null
  bouncedAt: string | null
  lastDeliveryEventAt: string | null
  deliveryDetail: string | null
  /** Derived lifecycle discriminant — see InviteStatus. */
  status: InviteStatus
}

/** SMTP delivery outcome derived from Stalwart's outbound delivery events. */
export type DeliveryStatus = "delivered" | "deferred" | "bounced"
export const DeliveryStatusSchema = Schema.Literal("delivered", "deferred", "bounced")

export interface Revocation {
  id: string
  email: string
  username: string
  reason: string | null
  revokedAt: string
  revokedBy: string
}

export class InviteError extends Data.TaggedError("InviteError")<{
  readonly message: string
  readonly cause?: unknown
}> {}

export class InviteRepo extends Context.Tag("InviteRepo")<
  InviteRepo,
  {
    readonly create: (input: {
      email: string
      groups: number[]
      groupNames: string[]
      invitedBy: string
      locale?: string
    }) => Effect.Effect<{ id: string; token: string; openToken: string; expiresAt: string }, InviteError>
    readonly findByTokenHash: (tokenHash: string) => Effect.Effect<Invite | null, InviteError>
    readonly recordOpen: (openToken: string, userAgent: string | null) => Effect.Effect<void, InviteError>
    readonly recordClick: (tokenHash: string, userAgent: string | null) => Effect.Effect<void, InviteError>
    readonly setMessageId: (id: string, messageId: string) => Effect.Effect<void, InviteError>
    readonly findByMessageId: (messageId: string) => Effect.Effect<Invite | null, InviteError>
    readonly findLatestByEmail: (email: string) => Effect.Effect<Invite | null, InviteError>
    readonly recordDelivery: (
      id: string,
      input: { status: DeliveryStatus; detail: string | null; at: string },
    ) => Effect.Effect<void, InviteError>
    readonly consumeByToken: (rawToken: string) => Effect.Effect<Invite, InviteError>
    /**
     * Atomic claim by invite id — the cert-authenticated `/setup` flow has no
     * raw token (it is stored hashed and the invitee never had the URL), so it
     * resolves the invite from the presented certificate and claims by id.
     * Same guard as `consumeByToken`: only an unclaimed, unexpired invite wins.
     */
    readonly consumeById: (id: string) => Effect.Effect<Invite, InviteError>
    readonly markUsedBy: (id: string, username: string) => Effect.Effect<void, InviteError>
    /**
     * Undo `consumeByToken` for an attempt that failed before the account was
     * usable. `consumeByToken` claims the invite up front so two people cannot
     * redeem it at once; without this compensation a failed attempt burns the
     * invite forever and the recipient is met with "Already Joined" while
     * having no account at all.
     */
    readonly releaseById: (id: string) => Effect.Effect<void, InviteError>
    readonly findPending: () => Effect.Effect<Invite[], InviteError>
    readonly incrementAttempt: (tokenHash: string) => Effect.Effect<void, InviteError>
    /** Attempt counter keyed by id, for the cert-authenticated `/setup` flow. */
    readonly incrementAttemptById: (id: string) => Effect.Effect<void, InviteError>
    readonly markCertIssued: (id: string) => Effect.Effect<void, InviteError>
    readonly markPRCreated: (id: string, prNumber: number) => Effect.Effect<void, InviteError>
    readonly markPRMerged: (id: string) => Effect.Effect<void, InviteError>
    readonly markEmailSent: (id: string) => Effect.Effect<void, InviteError>
    readonly findAwaitingMerge: () => Effect.Effect<Invite[], InviteError>
    readonly revoke: (id: string) => Effect.Effect<void, InviteError>
    readonly deleteById: (id: string) => Effect.Effect<void, InviteError>
    readonly findById: (id: string) => Effect.Effect<Invite | null, InviteError>
    readonly recordReconcileError: (id: string, error: string) => Effect.Effect<void, InviteError>
    readonly markFailed: (id: string, error: string) => Effect.Effect<void, InviteError>
    readonly clearReconcileError: (id: string) => Effect.Effect<void, InviteError>
    readonly findFailed: () => Effect.Effect<Invite[], InviteError>
    readonly setCertUsername: (id: string, username: string) => Effect.Effect<void, InviteError>
    readonly markCertVerified: (id: string) => Effect.Effect<void, InviteError>
    readonly findAwaitingCertVerification: () => Effect.Effect<Invite[], InviteError>
    readonly markRevoking: (id: string) => Effect.Effect<void, InviteError>
    readonly markRevertPRCreated: (id: string, prNumber: number) => Effect.Effect<void, InviteError>
    readonly markRevertPRMerged: (id: string) => Effect.Effect<void, InviteError>
    readonly findAwaitingRevertMerge: () => Effect.Effect<Invite[], InviteError>
    readonly recordRevocation: (
      email: string,
      username: string,
      revokedBy: string,
      reason?: string,
    ) => Effect.Effect<void, InviteError>
    readonly findRevocations: () => Effect.Effect<Revocation[], InviteError>
    readonly deleteRevocation: (id: string) => Effect.Effect<void, InviteError>
    readonly findRevocationByEmail: (email: string) => Effect.Effect<Revocation | null, InviteError>
  }
>() {}

const InviteRow = Schema.Struct({
  id: Schema.String,
  token: Schema.String,
  tokenHash: Schema.String,
  email: Schema.String,
  groups: Schema.String,
  groupNames: Schema.String,
  invitedBy: Schema.String,
  createdAt: Coerced.DateString,
  expiresAt: Coerced.DateString,
  usedAt: Coerced.NullableDateString,
  usedBy: Coerced.NullableString,
  certIssued: Coerced.Boolean,
  prCreated: Coerced.Boolean,
  prNumber: Coerced.NullableNumber,
  prMerged: Coerced.Boolean,
  emailSent: Coerced.Boolean,
  attempts: Schema.optionalWith(Schema.Number, { default: () => 0 }),
  lastAttemptAt: Coerced.NullableDateString,
  reconcileAttempts: Schema.optionalWith(Schema.Number, { default: () => 0 }),
  lastReconcileAt: Coerced.NullableDateString,
  lastError: Coerced.NullableString,
  failedAt: Coerced.NullableDateString,
  certUsername: Coerced.NullableString,
  certVerified: Coerced.Boolean,
  certVerifiedAt: Coerced.NullableDateString,
  revertPrNumber: Coerced.NullableNumber,
  revertPrMerged: Coerced.Boolean,
  locale: Schema.optionalWith(Schema.String, { default: () => "en" }),
  openToken: Coerced.NullableString,
  firstOpenedAt: Coerced.NullableDateString,
  lastOpenedAt: Coerced.NullableDateString,
  openCount: Schema.optionalWith(Schema.Number, { default: () => 0 }),
  lastOpenUserAgent: Coerced.NullableString,
  firstClickedAt: Coerced.NullableDateString,
  lastClickedAt: Coerced.NullableDateString,
  clickCount: Schema.optionalWith(Schema.Number, { default: () => 0 }),
  lastClickUserAgent: Coerced.NullableString,
  messageId: Coerced.NullableString,
  deliveryStatus: Schema.NullOr(DeliveryStatusSchema),
  deliveredAt: Coerced.NullableDateString,
  bouncedAt: Coerced.NullableDateString,
  lastDeliveryEventAt: Coerced.NullableDateString,
  deliveryDetail: Coerced.NullableString,
})

const decodeInviteRow = Schema.decodeUnknown(InviteRow)

// Parse-don't-validate at the repo boundary: decode the row AND derive the
// lifecycle status in one place. A decode failure is a typed ParseError that
// withErr maps into InviteError — never a thrown defect.
const rowToInvite = (row: unknown): Effect.Effect<Invite, ParseResult.ParseError> =>
  decodeInviteRow(row).pipe(Effect.map((r) => ({ ...r, status: inviteStatus(r) })))

const RevocationRow = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  username: Schema.String,
  reason: Coerced.NullableString,
  revokedAt: Coerced.DateString,
  revokedBy: Schema.String,
})

const decodeRevocationRow = Schema.decodeUnknown(RevocationRow)

const rowToRevocation = (row: unknown): Effect.Effect<Revocation, ParseResult.ParseError> => decodeRevocationRow(row)

const withErr = <A>(effect: Effect.Effect<A, SqlError.SqlError | ParseResult.ParseError>, message: string) =>
  effect.pipe(Effect.mapError((e) => new InviteError({ message, cause: e })))

export const InviteRepoLive = Layer.effect(
  InviteRepo,
  Effect.gen(function* () {
    yield* MigrationsRan
    const sql = yield* SqlClient.SqlClient

    return {
      create: (input) =>
        Effect.gen(function* () {
          const ts = now()
          const expires = addDays(7)

          const existing = yield* withErr(
            sql`SELECT id FROM invites WHERE email = ${input.email} AND used_at IS NULL AND expires_at > ${ts}`,
            "Failed to check existing invite",
          )
          if (existing.length > 0) {
            return yield* new InviteError({
              message: `Pending invite already exists for ${input.email}`,
            })
          }

          const id = crypto.randomUUID()
          const token = crypto.randomBytes(32).toString("base64url")
          const tokenHash = hashToken(token)
          // Dedicated single-purpose token for the email open-tracking pixel.
          // Never the invite token — that grants account creation and must not
          // sit in a URL that mail proxies fetch and log.
          const openToken = crypto.randomBytes(32).toString("base64url")

          const locale = input.locale ?? "en"
          yield* withErr(
            sql`INSERT INTO invites (id, token, token_hash, email, groups, group_names, invited_by, created_at, expires_at, locale, open_token)
                VALUES (${id}, ${token}, ${tokenHash}, ${input.email}, ${JSON.stringify(input.groups)}, ${JSON.stringify(input.groupNames)}, ${input.invitedBy}, ${ts}, ${expires}, ${locale}, ${openToken})`,
            "Failed to create invite",
          )

          return { id, token, openToken, expiresAt: expires }
        }),

      findByTokenHash: (tokenHash) =>
        withErr(
          sql`SELECT * FROM invites WHERE token_hash = ${tokenHash}`.pipe(
            Effect.flatMap((rows) => (rows.length > 0 ? rowToInvite(rows[0]) : Effect.succeed(null))),
          ),
          "Failed to find invite",
        ),

      recordOpen: (openToken, userAgent) => {
        // Public endpoint: cap the UA so a tracking hit can't bloat the row.
        const ua = userAgent ? userAgent.slice(0, 512) : null
        // An unknown token simply matches 0 rows — never signals validity.
        return withErr(
          sql`UPDATE invites
              SET first_opened_at = COALESCE(first_opened_at, ${now()}),
                  last_opened_at = ${now()},
                  open_count = open_count + 1,
                  last_open_user_agent = ${ua}
              WHERE open_token = ${openToken}`.pipe(Effect.asVoid),
          "Failed to record invite open",
        )
      },

      recordClick: (tokenHash, userAgent) => {
        // Public endpoint: cap the UA so a tracking hit can't bloat the row.
        const ua = userAgent ? userAgent.slice(0, 512) : null
        // Keyed by token_hash — the raw token is already in the CTA URL by
        // design. An unknown hash matches 0 rows; never signals validity.
        return withErr(
          sql`UPDATE invites
              SET first_clicked_at = COALESCE(first_clicked_at, ${now()}),
                  last_clicked_at = ${now()},
                  click_count = click_count + 1,
                  last_click_user_agent = ${ua}
              WHERE token_hash = ${tokenHash}`.pipe(Effect.asVoid),
          "Failed to record invite click",
        )
      },

      setMessageId: (id, messageId) =>
        withErr(
          sql`UPDATE invites SET message_id = ${messageId} WHERE id = ${id}`.pipe(Effect.asVoid),
          "Failed to set message id",
        ),

      findByMessageId: (messageId) =>
        withErr(
          sql`SELECT * FROM invites WHERE message_id = ${messageId} ORDER BY created_at DESC LIMIT 1`.pipe(
            Effect.flatMap((rows) => (rows.length > 0 ? rowToInvite(rows[0]) : Effect.succeed(null))),
          ),
          "Failed to find invite by message id",
        ),

      findLatestByEmail: (email) =>
        withErr(
          sql`SELECT * FROM invites WHERE email = ${email} ORDER BY created_at DESC LIMIT 1`.pipe(
            Effect.flatMap((rows) => (rows.length > 0 ? rowToInvite(rows[0]) : Effect.succeed(null))),
          ),
          "Failed to find latest invite by email",
        ),

      recordDelivery: (id, input) => {
        const detail = input.detail ? input.detail.slice(0, 512) : null
        // Monotonic: terminal states (delivered/bounced) are not downgraded by a
        // later 'deferred'. A NULL or 'deferred' status accepts any update; a
        // terminal status only accepts the same status (idempotent re-event).
        return withErr(
          sql`UPDATE invites
              SET delivery_status = ${input.status},
                  delivered_at = CASE WHEN ${input.status} = 'delivered' THEN COALESCE(delivered_at, ${input.at}) ELSE delivered_at END,
                  bounced_at = CASE WHEN ${input.status} = 'bounced' THEN COALESCE(bounced_at, ${input.at}) ELSE bounced_at END,
                  last_delivery_event_at = ${input.at},
                  delivery_detail = ${detail}
              WHERE id = ${id}
                AND (delivery_status IS NULL OR delivery_status = 'deferred' OR delivery_status = ${input.status})`.pipe(
            Effect.asVoid,
          ),
          "Failed to record delivery",
        )
      },

      consumeByToken: (rawToken) =>
        Effect.gen(function* () {
          const ts = now()
          const tokenHash = hashToken(rawToken)
          const rows = yield* withErr(
            sql`UPDATE invites SET used_at = ${ts}
                WHERE token_hash = ${tokenHash} AND used_at IS NULL AND expires_at > ${ts}
                RETURNING *`,
            "Failed to consume invite",
          )

          if (rows.length === 0) {
            return yield* new InviteError({
              message: "Invite is invalid, expired, or already used",
            })
          }

          return yield* withErr(rowToInvite(rows[0]), "Failed to decode consumed invite")
        }),

      consumeById: (id) =>
        Effect.gen(function* () {
          const ts = now()
          const rows = yield* withErr(
            sql`UPDATE invites SET used_at = ${ts}
                WHERE id = ${id} AND used_at IS NULL AND expires_at > ${ts}
                RETURNING *`,
            "Failed to consume invite",
          )
          if (rows.length === 0) {
            return yield* new InviteError({ message: "Invite is invalid, expired, or already used" })
          }
          return yield* withErr(rowToInvite(rows[0]), "Failed to decode consumed invite")
        }),

      markUsedBy: (id, username) =>
        withErr(
          sql`UPDATE invites SET used_by = ${username} WHERE id = ${id}`.pipe(Effect.asVoid),
          "Failed to mark invite as used",
        ),

      releaseById: (id) =>
        withErr(
          // Only un-claim an invite that no one has finished redeeming, so a
          // late-arriving failure can never revive a genuinely used invite.
          sql`UPDATE invites SET used_at = NULL WHERE id = ${id} AND used_by IS NULL`.pipe(Effect.asVoid),
          "Failed to release invite",
        ),

      findPending: () =>
        withErr(
          sql`SELECT * FROM invites WHERE used_at IS NULL AND expires_at > ${now()} ORDER BY created_at DESC`.pipe(
            Effect.flatMap((rows) => Effect.forEach(rows, rowToInvite)),
          ),
          "Failed to find pending invites",
        ),

      incrementAttempt: (tokenHash) =>
        withErr(
          sql`UPDATE invites SET attempts = attempts + 1, last_attempt_at = ${now()} WHERE token_hash = ${tokenHash}`.pipe(
            Effect.asVoid,
          ),
          "Failed to increment attempt",
        ),

      incrementAttemptById: (id) =>
        withErr(
          sql`UPDATE invites SET attempts = attempts + 1, last_attempt_at = ${now()} WHERE id = ${id}`.pipe(
            Effect.asVoid,
          ),
          "Failed to increment attempt",
        ),

      markCertIssued: (id) =>
        withErr(
          sql`UPDATE invites SET cert_issued = ${true} WHERE id = ${id}`.pipe(Effect.asVoid),
          "Failed to mark cert issued",
        ),

      markPRCreated: (id, prNumber) =>
        withErr(
          sql`UPDATE invites SET pr_created = ${true}, pr_number = ${prNumber} WHERE id = ${id}`.pipe(Effect.asVoid),
          "Failed to mark PR created",
        ),

      markPRMerged: (id) =>
        withErr(
          sql`UPDATE invites SET pr_merged = ${true} WHERE id = ${id}`.pipe(Effect.asVoid),
          "Failed to mark PR merged",
        ),

      markEmailSent: (id) =>
        withErr(
          sql`UPDATE invites SET email_sent = ${true} WHERE id = ${id}`.pipe(Effect.asVoid),
          "Failed to mark email sent",
        ),

      findAwaitingMerge: () =>
        withErr(
          sql`SELECT * FROM invites
              WHERE pr_created = ${true} AND email_sent = ${false} AND pr_number IS NOT NULL AND used_at IS NULL AND failed_at IS NULL`.pipe(
            Effect.flatMap((rows) => Effect.forEach(rows, rowToInvite)),
          ),
          "Failed to find invites awaiting merge",
        ),

      revoke: (id) =>
        Effect.gen(function* () {
          const rows = yield* withErr(
            sql`UPDATE invites SET used_at = ${now()}, used_by = ${USED_BY_REVOKED}
                WHERE id = ${id} AND used_at IS NULL
                RETURNING id`,
            "Failed to revoke invite",
          )
          if (rows.length === 0) {
            return yield* new InviteError({
              message: "Invite not found or already used",
            })
          }
        }),

      deleteById: (id) =>
        withErr(sql`DELETE FROM invites WHERE id = ${id}`.pipe(Effect.asVoid), "Failed to delete invite"),

      findById: (id) =>
        withErr(
          sql`SELECT * FROM invites WHERE id = ${id}`.pipe(
            Effect.flatMap((rows) => (rows.length > 0 ? rowToInvite(rows[0]) : Effect.succeed(null))),
          ),
          "Failed to find invite",
        ),

      recordReconcileError: (id, error) =>
        withErr(
          sql`UPDATE invites SET reconcile_attempts = reconcile_attempts + 1, last_reconcile_at = ${now()}, last_error = ${error} WHERE id = ${id}`.pipe(
            Effect.asVoid,
          ),
          "Failed to record reconcile error",
        ),

      markFailed: (id, error) =>
        withErr(
          sql`UPDATE invites SET failed_at = ${now()}, last_error = ${error} WHERE id = ${id}`.pipe(Effect.asVoid),
          "Failed to mark invite as failed",
        ),

      clearReconcileError: (id) =>
        withErr(
          sql`UPDATE invites SET reconcile_attempts = 0, last_reconcile_at = NULL, last_error = NULL, failed_at = NULL WHERE id = ${id}`.pipe(
            Effect.asVoid,
          ),
          "Failed to clear reconcile error",
        ),

      findFailed: () =>
        withErr(
          sql`SELECT * FROM invites WHERE failed_at IS NOT NULL AND used_at IS NULL ORDER BY failed_at DESC`.pipe(
            Effect.flatMap((rows) => Effect.forEach(rows, rowToInvite)),
          ),
          "Failed to find failed invites",
        ),

      setCertUsername: (id, username) =>
        withErr(
          sql`UPDATE invites SET cert_username = ${username} WHERE id = ${id}`.pipe(Effect.asVoid),
          "Failed to set cert username",
        ),

      markCertVerified: (id) =>
        withErr(
          sql`UPDATE invites SET cert_verified = ${true}, cert_verified_at = ${now()} WHERE id = ${id}`.pipe(
            Effect.asVoid,
          ),
          "Failed to mark cert verified",
        ),

      findAwaitingCertVerification: () =>
        withErr(
          sql`SELECT * FROM invites WHERE email_sent = ${true} AND cert_verified = ${false} AND cert_username IS NOT NULL AND used_at IS NULL AND failed_at IS NULL`.pipe(
            Effect.flatMap((rows) => Effect.forEach(rows, rowToInvite)),
          ),
          "Failed to find invites awaiting cert verification",
        ),

      markRevoking: (id) =>
        withErr(
          sql`UPDATE invites SET used_at = ${now()}, used_by = ${USED_BY_REVOKING} WHERE id = ${id}`.pipe(
            Effect.asVoid,
          ),
          "Failed to mark invite as revoking",
        ),

      markRevertPRCreated: (id, prNumber) =>
        withErr(
          sql`UPDATE invites SET revert_pr_number = ${prNumber} WHERE id = ${id}`.pipe(Effect.asVoid),
          "Failed to mark revert PR created",
        ),

      markRevertPRMerged: (id) =>
        withErr(
          sql`UPDATE invites SET revert_pr_merged = ${true}, used_by = ${USED_BY_REVOKED} WHERE id = ${id}`.pipe(
            Effect.asVoid,
          ),
          "Failed to mark revert PR merged",
        ),

      findAwaitingRevertMerge: () =>
        withErr(
          sql`SELECT * FROM invites WHERE used_by = ${USED_BY_REVOKING} AND revert_pr_number IS NOT NULL AND revert_pr_merged = ${false}`.pipe(
            Effect.flatMap((rows) => Effect.forEach(rows, rowToInvite)),
          ),
          "Failed to find invites awaiting revert merge",
        ),

      recordRevocation: (email, username, revokedBy, reason?) =>
        withErr(
          sql`INSERT INTO user_revocations (id, email, username, reason, revoked_by)
              VALUES (${crypto.randomUUID()}, ${email}, ${username}, ${reason ?? null}, ${revokedBy})`.pipe(
            Effect.asVoid,
          ),
          "Failed to record revocation",
        ),

      findRevocations: () =>
        withErr(
          sql`SELECT * FROM user_revocations ORDER BY revoked_at DESC`.pipe(
            Effect.flatMap((rows) => Effect.forEach(rows, rowToRevocation)),
          ),
          "Failed to find revocations",
        ),

      deleteRevocation: (id) =>
        withErr(sql`DELETE FROM user_revocations WHERE id = ${id}`.pipe(Effect.asVoid), "Failed to delete revocation"),

      findRevocationByEmail: (email) =>
        withErr(
          sql`SELECT * FROM user_revocations WHERE email = ${email}`.pipe(
            Effect.flatMap((rows) => (rows.length > 0 ? rowToRevocation(rows[0]) : Effect.succeed(null))),
          ),
          "Failed to find revocation by email",
        ),
    }
  }),
)
