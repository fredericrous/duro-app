import { Cause, Effect } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import * as SqlError from "@effect/sql/SqlError"
import type { JobOperation } from "./types"

/**
 * Enqueue side of provisioning, shared by the grant workflows
 * (ProvisioningService) and the membership changes (PrincipalRepo, login
 * group sync). It only writes `provisioning_jobs` rows; the worker or the
 * caller processes them. A group grant is expanded into one job per member at
 * enqueue time, so a later revoke still knows whom to deprovision after the
 * membership rows are gone.
 */

/** A membership that appeared or disappeared, as reported by whoever changed it. */
export interface MembershipChange {
  readonly groupId: string
  readonly memberId: string
}

/** What a login group sync added or removed, for the caller to enqueue from. */
export interface GroupSyncChanges {
  readonly membershipsAdded: ReadonlyArray<MembershipChange>
  readonly membershipsRemoved: ReadonlyArray<MembershipChange>
  readonly grantsAdded: ReadonlyArray<string>
  readonly grantsRevoked: ReadonlyArray<string>
}

/** Find ALL active connected_systems for the grant's application. */
const findConnectedSystemIds = (sql: SqlClient.SqlClient, grantId: string) =>
  sql<{ id: string }>`
    SELECT DISTINCT cs.id
    FROM connected_systems cs
    JOIN applications a ON a.id = cs.application_id
    JOIN grants g ON (
      g.role_id IN (SELECT id FROM roles WHERE application_id = a.id)
      OR g.entitlement_id IN (SELECT id FROM entitlements WHERE application_id = a.id)
    )
    WHERE g.id = ${grantId}
      AND cs.status = 'active'
  `

const insertJob = (
  sql: SqlClient.SqlClient,
  connectedSystemId: string,
  grantId: string,
  operation: JobOperation,
  memberPrincipalId: string | null,
) =>
  sql<{ id: string }>`
    INSERT INTO provisioning_jobs (connected_system_id, grant_id, operation, member_principal_id)
    VALUES (${connectedSystemId}, ${grantId}, ${operation}, ${memberPrincipalId})
    RETURNING id
  `.pipe(Effect.map((rows) => rows[0].id))

/**
 * The principals a grant acts on: the grantee itself (null) for a person, the
 * group's members for a group. A deprovision also covers every member an
 * earlier provision job targeted, whether or not they are still in the group.
 */
const targetsOfGrant = (sql: SqlClient.SqlClient, grantId: string, operation: JobOperation) =>
  Effect.gen(function* () {
    const grantee = yield* sql<{ principalType: string }>`
      SELECT p.principal_type FROM grants g JOIN principals p ON p.id = g.principal_id WHERE g.id = ${grantId}
    `
    if (grantee[0]?.principalType !== "group") return [null] as ReadonlyArray<string | null>

    const current = yield* sql<{ id: string }>`
      SELECT gm.member_id AS id
      FROM grants g
      JOIN group_memberships gm ON gm.group_id = g.principal_id
      JOIN principals m ON m.id = gm.member_id AND m.principal_type = 'user'
      WHERE g.id = ${grantId}
    `
    const memberIds = new Set(current.map((row) => row.id))
    if (operation === "deprovision") {
      const provisioned = yield* sql<{ id: string }>`
        SELECT DISTINCT member_principal_id AS id FROM provisioning_jobs
        WHERE grant_id = ${grantId} AND operation = 'provision' AND member_principal_id IS NOT NULL
      `
      for (const row of provisioned) memberIds.add(row.id)
    }
    return [...memberIds] as ReadonlyArray<string | null>
  })

/** One job per connected system and target for the grant. Returns the job ids. */
export const enqueueGrantJobs = (
  sql: SqlClient.SqlClient,
  grantId: string,
  operation: JobOperation,
): Effect.Effect<string[], SqlError.SqlError> =>
  Effect.gen(function* () {
    const systems = yield* findConnectedSystemIds(sql, grantId)
    if (systems.length === 0) return []
    const targets = yield* targetsOfGrant(sql, grantId, operation)
    const jobIds: string[] = []
    for (const system of systems) {
      for (const memberPrincipalId of targets) {
        jobIds.push(yield* insertJob(sql, system.id, grantId, operation, memberPrincipalId))
      }
    }
    return jobIds
  })

/**
 * One job per active grant of the group and connected system, acting on the
 * one member whose membership changed. Returns the job ids.
 */
export const enqueueMembershipJobs = (
  sql: SqlClient.SqlClient,
  change: MembershipChange,
  operation: JobOperation,
): Effect.Effect<string[], SqlError.SqlError> =>
  Effect.gen(function* () {
    const grants = yield* sql<{ id: string }>`
      SELECT id FROM grants
      WHERE principal_id = ${change.groupId}
        AND revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at > NOW())
    `
    const jobIds: string[] = []
    for (const grant of grants) {
      const systems = yield* findConnectedSystemIds(sql, grant.id)
      for (const system of systems) {
        jobIds.push(yield* insertJob(sql, system.id, grant.id, operation, change.memberId))
      }
    }
    return jobIds
  })

/**
 * Enqueue the provisioning a set of membership and auto-synced grant changes
 * calls for. One failing change is logged and never stops the others, so the
 * caller can run it off the request path.
 */
export const enqueueGroupSyncChanges = (sql: SqlClient.SqlClient, changes: GroupSyncChanges) =>
  Effect.gen(function* () {
    const attempts: ReadonlyArray<Effect.Effect<string[], SqlError.SqlError>> = [
      ...changes.membershipsAdded.map((change) => enqueueMembershipJobs(sql, change, "provision")),
      ...changes.membershipsRemoved.map((change) => enqueueMembershipJobs(sql, change, "deprovision")),
      ...changes.grantsAdded.map((grantId) => enqueueGrantJobs(sql, grantId, "provision")),
      ...changes.grantsRevoked.map((grantId) => enqueueGrantJobs(sql, grantId, "deprovision")),
    ]
    for (const attempt of attempts) {
      yield* attempt.pipe(
        Effect.catchAllCause((cause) =>
          Effect.logWarning("group sync: provisioning enqueue failed").pipe(
            Effect.annotateLogs({ cause: Cause.pretty(cause) }),
          ),
        ),
      )
    }
  })
