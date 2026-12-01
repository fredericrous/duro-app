import { Context, Effect, Data, Layer, ParseResult } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import * as SqlError from "@effect/sql/SqlError"
import { MigrationsRan } from "~/lib/db/client.server"
import { enqueueMembershipJobs } from "./membership-provisioning.server"
import { decodePrincipal, type Principal } from "./types"

export class PrincipalRepoError extends Data.TaggedError("PrincipalRepoError")<{
  readonly message: string
  readonly cause?: unknown
}> {}

const withErr = <A>(effect: Effect.Effect<A, SqlError.SqlError | ParseResult.ParseError>, message: string) =>
  effect.pipe(Effect.mapError((e) => new PrincipalRepoError({ message, cause: e })))

/** The membership change is committed; a failed enqueue is logged, never undoes it. */
const logEnqueueFailure = <A, R>(effect: Effect.Effect<A, SqlError.SqlError, R>) =>
  effect.pipe(
    Effect.catchAll((e) =>
      Effect.logWarning("membership change: provisioning enqueue failed").pipe(
        Effect.annotateLogs({ error: String(e) }),
      ),
    ),
  )

export class PrincipalRepo extends Context.Tag("PrincipalRepo")<
  PrincipalRepo,
  {
    readonly ensureUser: (
      externalId: string,
      displayName: string,
      email: string,
    ) => Effect.Effect<Principal, PrincipalRepoError>
    readonly findById: (id: string) => Effect.Effect<Principal | null, PrincipalRepoError>
    readonly findByExternalId: (externalId: string) => Effect.Effect<Principal | null, PrincipalRepoError>
    readonly list: () => Effect.Effect<Principal[], PrincipalRepoError>
    readonly createGroup: (displayName: string, externalId?: string) => Effect.Effect<Principal, PrincipalRepoError>
    readonly addMembership: (groupId: string, memberId: string) => Effect.Effect<void, PrincipalRepoError>
    readonly removeMembership: (groupId: string, memberId: string) => Effect.Effect<void, PrincipalRepoError>
    readonly listGroupsFor: (principalId: string) => Effect.Effect<Principal[], PrincipalRepoError>
    readonly listMembers: (groupId: string) => Effect.Effect<Principal[], PrincipalRepoError>
    readonly disable: (id: string) => Effect.Effect<void, PrincipalRepoError>
  }
>() {}

export const PrincipalRepoLive = Layer.effect(
  PrincipalRepo,
  Effect.gen(function* () {
    yield* MigrationsRan
    const sql = yield* SqlClient.SqlClient

    return {
      ensureUser: (externalId, displayName, email) =>
        withErr(
          Effect.gen(function* () {
            const existing = yield* sql`SELECT * FROM principals WHERE external_id = ${externalId}`
            if (existing.length > 0) {
              const rows = yield* sql`UPDATE principals
                SET display_name = ${displayName}, email = ${email}, updated_at = NOW()
                WHERE external_id = ${externalId}
                RETURNING *`
              return yield* decodePrincipal(rows[0])
            }
            const rows = yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name, email)
              VALUES (gen_random_uuid(), 'user', ${externalId}, ${displayName}, ${email})
              RETURNING *`
            return yield* decodePrincipal(rows[0])
          }),
          "Failed to ensure user",
        ),

      findById: (id) =>
        withErr(
          sql`SELECT * FROM principals WHERE id = ${id}`.pipe(
            Effect.flatMap((rows) => (rows[0] ? decodePrincipal(rows[0]) : Effect.succeed(null))),
          ),
          "Failed to find principal by id",
        ),

      findByExternalId: (externalId) =>
        withErr(
          sql`SELECT * FROM principals WHERE external_id = ${externalId}`.pipe(
            Effect.flatMap((rows) => (rows[0] ? decodePrincipal(rows[0]) : Effect.succeed(null))),
          ),
          "Failed to find principal by external id",
        ),

      list: () =>
        withErr(
          sql`SELECT * FROM principals ORDER BY display_name`.pipe(
            Effect.flatMap((rows) => Effect.forEach(rows, decodePrincipal)),
          ),
          "Failed to list principals",
        ),

      createGroup: (displayName, externalId?) =>
        withErr(
          sql`INSERT INTO principals (id, principal_type, display_name, external_id)
              VALUES (gen_random_uuid(), 'group', ${displayName}, ${externalId ?? null})
              RETURNING *`.pipe(Effect.flatMap((rows) => decodePrincipal(rows[0]))),
          "Failed to create group",
        ),

      addMembership: (groupId, memberId) =>
        withErr(
          Effect.gen(function* () {
            const added = yield* sql`INSERT INTO group_memberships (group_id, member_id)
              VALUES (${groupId}, ${memberId})
              ON CONFLICT DO NOTHING
              RETURNING member_id`
            if (added.length === 0) return
            yield* enqueueMembershipJobs(sql, { groupId, memberId }, "provision").pipe(logEnqueueFailure)
          }),
          "Failed to add membership",
        ),

      removeMembership: (groupId, memberId) =>
        withErr(
          Effect.gen(function* () {
            const removed = yield* sql`DELETE FROM group_memberships
              WHERE group_id = ${groupId} AND member_id = ${memberId}
              RETURNING member_id`
            if (removed.length === 0) return
            yield* enqueueMembershipJobs(sql, { groupId, memberId }, "deprovision").pipe(logEnqueueFailure)
          }),
          "Failed to remove membership",
        ),

      listGroupsFor: (principalId) =>
        withErr(
          sql`SELECT p.* FROM principals p
              JOIN group_memberships gm ON gm.group_id = p.id
              WHERE gm.member_id = ${principalId}`.pipe(
            Effect.flatMap((rows) => Effect.forEach(rows, decodePrincipal)),
          ),
          "Failed to list groups for principal",
        ),

      listMembers: (groupId) =>
        withErr(
          sql`SELECT p.* FROM principals p
              JOIN group_memberships gm ON gm.member_id = p.id
              WHERE gm.group_id = ${groupId}`.pipe(Effect.flatMap((rows) => Effect.forEach(rows, decodePrincipal))),
          "Failed to list group members",
        ),

      disable: (id) =>
        withErr(
          sql`UPDATE principals SET enabled = false, updated_at = NOW() WHERE id = ${id}`.pipe(Effect.asVoid),
          "Failed to disable principal",
        ),
    }
  }),
)
