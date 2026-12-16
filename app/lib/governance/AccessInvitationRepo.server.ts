import { Context, Effect, Data, Layer, ParseResult } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import * as SqlError from "@effect/sql/SqlError"
import { MigrationsRan } from "~/lib/db/client.server"
import {
  decodeAccessInvitation,
  decodeAccessInvitationItem,
  type AccessInvitation,
  type AccessInvitationItem,
} from "./types"

export class AccessInvitationRepoError extends Data.TaggedError("AccessInvitationRepoError")<{
  readonly message: string
  readonly cause?: unknown
}> {}

const withErr = <A>(effect: Effect.Effect<A, SqlError.SqlError | ParseResult.ParseError>, message: string) =>
  effect.pipe(Effect.mapError((e) => new AccessInvitationRepoError({ message, cause: e })))

export const MAX_INVITATION_ITEMS = 20

/** What an invitation item grants, as the admin picked it. Exactly one of roleId / entitlementId. */
export interface AccessInvitationItemInput {
  readonly applicationId: string
  readonly roleId?: string
  readonly entitlementId?: string
  readonly resourceId?: string
}

/** An invitation item resolved to the names a component shows, so it does no lookups. */
export interface AccessInvitationItemView {
  readonly id: string
  readonly applicationId: string
  readonly applicationName: string | null
  readonly targetKind: "role" | "entitlement"
  readonly targetLabel: string | null
}

/** An invitation joined with the display names its UI needs. */
export interface AccessInvitationEnriched {
  readonly id: string
  readonly status: string
  readonly applicationId: string
  readonly applicationName: string | null
  readonly roleId: string | null
  readonly roleName: string | null
  readonly entitlementId: string | null
  readonly entitlementName: string | null
  readonly invitedPrincipalId: string
  readonly invitedPrincipalName: string | null
  readonly invitedByName: string | null
  readonly message: string | null
  readonly createdAt: string
  readonly expiresAt: string | null
  readonly items: ReadonlyArray<AccessInvitationItemView>
}

const toItemView = (r: any): AccessInvitationItemView => ({
  id: r.id,
  applicationId: r.applicationId,
  applicationName: r.applicationName ?? null,
  targetKind: r.roleId ? "role" : "entitlement",
  targetLabel: (r.roleId ? r.roleName : r.entitlementName) ?? null,
})

const toEnriched = (r: any, items: ReadonlyArray<AccessInvitationItemView>): AccessInvitationEnriched => ({
  id: r.id,
  status: r.status,
  applicationId: r.applicationId,
  applicationName: r.applicationName ?? null,
  roleId: r.roleId ?? null,
  roleName: r.roleName ?? null,
  entitlementId: r.entitlementId ?? null,
  entitlementName: r.entitlementName ?? null,
  invitedPrincipalId: r.invitedPrincipalId,
  invitedPrincipalName: r.invitedPrincipalName ?? null,
  invitedByName: r.invitedByName ?? null,
  message: r.message ?? null,
  createdAt: typeof r.createdAt === "string" ? r.createdAt : new Date(r.createdAt).toISOString(),
  expiresAt: r.expiresAt ? (typeof r.expiresAt === "string" ? r.expiresAt : new Date(r.expiresAt).toISOString()) : null,
  items,
})

export class AccessInvitationRepo extends Context.Tag("AccessInvitationRepo")<
  AccessInvitationRepo,
  {
    /** Creates the invitation and its 1 to MAX_INVITATION_ITEMS items in one transaction. */
    readonly create: (input: {
      items: ReadonlyArray<AccessInvitationItemInput>
      invitedPrincipalId: string
      invitedBy: string
      message?: string
      expiresAt?: string
    }) => Effect.Effect<AccessInvitation, AccessInvitationRepoError>
    readonly listItems: (invitationId: string) => Effect.Effect<AccessInvitationItem[], AccessInvitationRepoError>
    /** Record the grant minted for one item. */
    readonly setItemGrant: (itemId: string, grantId: string) => Effect.Effect<void, AccessInvitationRepoError>
    readonly findById: (id: string) => Effect.Effect<AccessInvitation | null, AccessInvitationRepoError>
    readonly listForPrincipal: (principalId: string) => Effect.Effect<AccessInvitation[], AccessInvitationRepoError>
    readonly listForApp: (applicationId: string) => Effect.Effect<AccessInvitation[], AccessInvitationRepoError>
    /** Pending, non-expired invitations for a principal, with display names — the invitee inbox. */
    readonly listPendingForPrincipalEnriched: (
      principalId: string,
    ) => Effect.Effect<AccessInvitationEnriched[], AccessInvitationRepoError>
    /** All invitations (any status) with display names — the admin table. */
    readonly listAllEnriched: () => Effect.Effect<AccessInvitationEnriched[], AccessInvitationRepoError>
    /**
     * Accept — atomic and conditional on `pending`. Copies the first item's
     * grant into the legacy `grant_id` column. Returns the affected count
     * (0 if it was already resolved by a concurrent action) so callers can
     * detect a race instead of double-granting.
     */
    readonly accept: (id: string) => Effect.Effect<number, AccessInvitationRepoError>
    /** Decline — atomic and conditional on `pending`. Returns affected count. */
    readonly decline: (id: string) => Effect.Effect<number, AccessInvitationRepoError>
    /** Expire a single invitation if still pending. Returns affected count. */
    readonly expire: (id: string) => Effect.Effect<number, AccessInvitationRepoError>
    /**
     * Bulk-transition every pending invitation whose `expires_at` has passed to
     * `expired`. Called lazily from the inbox/admin loaders so stale rows don't
     * linger as pending forever (and the admin pending-count badge can clear).
     * Returns the number expired.
     */
    readonly markExpired: () => Effect.Effect<number, AccessInvitationRepoError>
  }
>() {}

export const AccessInvitationRepoLive = Layer.effect(
  AccessInvitationRepo,
  Effect.gen(function* () {
    yield* MigrationsRan
    const sql = yield* SqlClient.SqlClient

    /** Attach every invitation's items with one batched query (no N+1). */
    const withItems = (rows: ReadonlyArray<any>) =>
      rows.length === 0
        ? Effect.succeed([] as AccessInvitationEnriched[])
        : sql`SELECT ii.id, ii.invitation_id, ii.application_id, ii.role_id, ii.entitlement_id,
                     app.display_name AS application_name,
                     r.display_name AS role_name,
                     e.display_name AS entitlement_name
              FROM access_invitation_items ii
              LEFT JOIN applications app ON app.id = ii.application_id
              LEFT JOIN roles r ON r.id = ii.role_id
              LEFT JOIN entitlements e ON e.id = ii.entitlement_id
              WHERE ii.invitation_id IN ${sql.in(rows.map((r) => r.id as string))}
              ORDER BY ii.position, ii.id`.pipe(
            Effect.map((itemRows) => {
              const byInvitation = new Map<string, AccessInvitationItemView[]>()
              for (const row of itemRows as ReadonlyArray<any>) {
                const list = byInvitation.get(row.invitationId) ?? []
                list.push(toItemView(row))
                byInvitation.set(row.invitationId, list)
              }
              return rows.map((r) => toEnriched(r, byInvitation.get(r.id) ?? []))
            }),
          )

    return {
      create: (input) => {
        const [first] = input.items
        if (!first || input.items.length > MAX_INVITATION_ITEMS) {
          return Effect.fail(
            new AccessInvitationRepoError({
              message: `An invitation needs 1 to ${MAX_INVITATION_ITEMS} items, got ${input.items.length}`,
            }),
          )
        }
        return withErr(
          sql.withTransaction(
            Effect.gen(function* () {
              const rows =
                yield* sql`INSERT INTO access_invitations (application_id, role_id, entitlement_id, resource_id, invited_principal_id, invited_by, message, expires_at)
                VALUES (${first.applicationId}, ${first.roleId ?? null}, ${first.entitlementId ?? null}, ${first.resourceId ?? null}, ${input.invitedPrincipalId}, ${input.invitedBy}, ${input.message ?? null}, ${input.expiresAt ?? null})
                RETURNING *`
              const invitation = yield* decodeAccessInvitation(rows[0])
              for (const [position, item] of input.items.entries()) {
                yield* sql`INSERT INTO access_invitation_items (invitation_id, position, application_id, role_id, entitlement_id, resource_id)
                  VALUES (${invitation.id}, ${position}, ${item.applicationId}, ${item.roleId ?? null}, ${item.entitlementId ?? null}, ${item.resourceId ?? null})`
              }
              return invitation
            }),
          ),
          "Failed to create access invitation",
        )
      },

      listItems: (invitationId) =>
        withErr(
          sql`SELECT * FROM access_invitation_items WHERE invitation_id = ${invitationId} ORDER BY position, id`.pipe(
            Effect.flatMap((rows) => Effect.forEach(rows, decodeAccessInvitationItem)),
          ),
          "Failed to list invitation items",
        ),

      setItemGrant: (itemId, grantId) =>
        withErr(
          sql`UPDATE access_invitation_items SET grant_id = ${grantId} WHERE id = ${itemId}`.pipe(Effect.asVoid),
          "Failed to record the grant of an invitation item",
        ),

      findById: (id) =>
        withErr(
          sql`SELECT * FROM access_invitations WHERE id = ${id}`.pipe(
            Effect.flatMap((rows) => (rows.length > 0 ? decodeAccessInvitation(rows[0]) : Effect.succeed(null))),
          ),
          "Failed to find access invitation",
        ),

      listForPrincipal: (principalId) =>
        withErr(
          sql`SELECT * FROM access_invitations
              WHERE invited_principal_id = ${principalId}
              ORDER BY created_at DESC`.pipe(Effect.flatMap((rows) => Effect.forEach(rows, decodeAccessInvitation))),
          "Failed to list invitations for principal",
        ),

      listForApp: (applicationId) =>
        withErr(
          sql`SELECT * FROM access_invitations
              WHERE id IN (SELECT invitation_id FROM access_invitation_items WHERE application_id = ${applicationId})
              ORDER BY created_at DESC`.pipe(Effect.flatMap((rows) => Effect.forEach(rows, decodeAccessInvitation))),
          "Failed to list invitations for application",
        ),

      listPendingForPrincipalEnriched: (principalId) =>
        withErr(
          sql`SELECT ai.id, ai.status, ai.application_id, ai.role_id, ai.entitlement_id,
                     ai.invited_principal_id, ai.message, ai.created_at, ai.expires_at,
                     app.display_name AS application_name,
                     r.display_name AS role_name,
                     e.display_name AS entitlement_name,
                     inviter.display_name AS invited_by_name
              FROM access_invitations ai
              LEFT JOIN applications app ON app.id = ai.application_id
              LEFT JOIN roles r ON r.id = ai.role_id
              LEFT JOIN entitlements e ON e.id = ai.entitlement_id
              LEFT JOIN principals inviter ON inviter.id = ai.invited_by
              WHERE ai.invited_principal_id = ${principalId}
                AND ai.status = 'pending'
                AND (ai.expires_at IS NULL OR ai.expires_at > NOW())
              ORDER BY ai.created_at DESC`.pipe(Effect.flatMap(withItems)),
          "Failed to list pending invitations for principal",
        ),

      listAllEnriched: () =>
        withErr(
          sql`SELECT ai.id, ai.status, ai.application_id, ai.role_id, ai.entitlement_id,
                     ai.invited_principal_id, ai.message, ai.created_at, ai.expires_at,
                     app.display_name AS application_name,
                     r.display_name AS role_name,
                     e.display_name AS entitlement_name,
                     invited.display_name AS invited_principal_name,
                     inviter.display_name AS invited_by_name
              FROM access_invitations ai
              LEFT JOIN applications app ON app.id = ai.application_id
              LEFT JOIN roles r ON r.id = ai.role_id
              LEFT JOIN entitlements e ON e.id = ai.entitlement_id
              LEFT JOIN principals invited ON invited.id = ai.invited_principal_id
              LEFT JOIN principals inviter ON inviter.id = ai.invited_by
              ORDER BY ai.created_at DESC`.pipe(Effect.flatMap(withItems)),
          "Failed to list all invitations",
        ),

      accept: (id) =>
        withErr(
          sql`UPDATE access_invitations
              SET status = 'accepted',
                  grant_id = (SELECT grant_id FROM access_invitation_items WHERE invitation_id = ${id} ORDER BY position, id LIMIT 1),
                  resolved_at = NOW()
              WHERE id = ${id} AND status = 'pending'
              RETURNING id`.pipe(Effect.map((rows) => rows.length)),
          "Failed to accept invitation",
        ),

      decline: (id) =>
        withErr(
          sql`UPDATE access_invitations
              SET status = 'declined', resolved_at = NOW()
              WHERE id = ${id} AND status = 'pending'
              RETURNING id`.pipe(Effect.map((rows) => rows.length)),
          "Failed to decline invitation",
        ),

      expire: (id) =>
        withErr(
          sql`UPDATE access_invitations
              SET status = 'expired', resolved_at = NOW()
              WHERE id = ${id} AND status = 'pending'
              RETURNING id`.pipe(Effect.map((rows) => rows.length)),
          "Failed to expire invitation",
        ),

      markExpired: () =>
        withErr(
          sql`UPDATE access_invitations
              SET status = 'expired', resolved_at = NOW()
              WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at <= NOW()
              RETURNING id`.pipe(Effect.map((rows) => rows.length)),
          "Failed to expire stale invitations",
        ),
    }
  }),
)
