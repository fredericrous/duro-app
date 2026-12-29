import { Context, Effect, Data, Layer } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import * as SqlError from "@effect/sql/SqlError"
import { MigrationsRan } from "~/shared/db/client.server"
import type { GroupSyncChanges, MembershipChange } from "./membership-provisioning.server"

export class GroupSyncError extends Data.TaggedError("GroupSyncError")<{
  readonly message: string
  readonly cause?: unknown
}> {}

const withErr = <A>(effect: Effect.Effect<A, SqlError.SqlError>, message: string) =>
  effect.pipe(Effect.mapError((e) => new GroupSyncError({ message, cause: e })))

export class GroupSyncService extends Context.Tag("GroupSyncService")<
  GroupSyncService,
  {
    /**
     * Syncs the person's OIDC groups into memberships and auto-synced grants and
     * returns what it added or removed. It enqueues nothing: the caller does, off
     * the login path.
     */
    readonly syncGroups: (principalId: string, oidcGroups: string[]) => Effect.Effect<GroupSyncChanges, GroupSyncError>
  }
>() {}

export const GroupSyncServiceLive = Layer.effect(
  GroupSyncService,
  Effect.gen(function* () {
    yield* MigrationsRan
    const sql = yield* SqlClient.SqlClient

    return {
      syncGroups: (principalId, oidcGroups) =>
        withErr(
          Effect.gen(function* () {
            const membershipsAdded: MembershipChange[] = []
            const grantsAdded: string[] = []

            // Get all mappings for the user's OIDC groups
            const mappings = yield* sql`SELECT * FROM group_mappings WHERE oidc_group_name = ANY(${oidcGroups})`

            for (const mapping of mappings) {
              const m = mapping as any
              if (m.principalGroupId) {
                // Ensure group membership
                const inserted = yield* sql`
                  INSERT INTO group_memberships (group_id, member_id)
                  VALUES (${m.principalGroupId}, ${principalId})
                  ON CONFLICT (group_id, member_id) DO NOTHING
                  RETURNING group_id
                `
                if (inserted.length > 0) membershipsAdded.push({ groupId: m.principalGroupId, memberId: principalId })
              }
              if (m.roleId && m.applicationId) {
                // Check if a synced grant already exists (avoid duplicates)
                const existing = yield* sql`
                  SELECT id FROM grants
                  WHERE principal_id = ${principalId}
                    AND role_id = ${m.roleId}
                    AND revoked_at IS NULL
                    AND reason = 'auto-synced from OIDC group'
                `
                if (existing.length === 0) {
                  const granted = yield* sql<{ id: string }>`
                    INSERT INTO grants (principal_id, role_id, granted_by, reason)
                    VALUES (${principalId}, ${m.roleId}, ${principalId}, 'auto-synced from OIDC group')
                    RETURNING id
                  `
                  grantsAdded.push(...granted.map((row) => row.id))
                }
              }
            }

            // Remove memberships for groups no longer in OIDC claims
            const removed = yield* sql<{ groupId: string }>`
              DELETE FROM group_memberships
              WHERE member_id = ${principalId}
                AND group_id IN (
                  SELECT principal_group_id FROM group_mappings
                  WHERE principal_group_id IS NOT NULL
                    AND oidc_group_name != ALL(${oidcGroups})
                )
              RETURNING group_id
            `
            const membershipsRemoved = removed.map((row) => ({ groupId: row.groupId, memberId: principalId }))

            // Revoke auto-synced grants for roles whose OIDC group is no longer present
            const revoked = yield* sql<{ id: string }>`
              UPDATE grants SET revoked_at = NOW(), revoked_by = ${principalId}
              WHERE principal_id = ${principalId}
                AND reason = 'auto-synced from OIDC group'
                AND revoked_at IS NULL
                AND role_id IN (
                  SELECT role_id FROM group_mappings
                  WHERE role_id IS NOT NULL
                    AND oidc_group_name != ALL(${oidcGroups})
                )
              RETURNING id
            `

            return {
              membershipsAdded,
              membershipsRemoved,
              grantsAdded,
              grantsRevoked: revoked.map((row) => row.id),
            } satisfies GroupSyncChanges
          }),
          "Failed to sync groups",
        ),
    }
  }),
)
