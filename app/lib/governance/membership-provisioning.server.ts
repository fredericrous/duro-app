import { Effect } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import * as SqlError from "@effect/sql/SqlError"
import { ACCESS_GRANT_APP_SLUGS, type JobOperation } from "./types"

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

/** The grantee itself (null) for a person, the group's current members for a group. */
const currentTargetsOfGrant = (sql: SqlClient.SqlClient, grantId: string) =>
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
    return current.map((row) => row.id) as ReadonlyArray<string | null>
  })

/**
 * What a deprovision acts on: the current targets plus every member an earlier
 * provision job targeted, whether or not they are still in the group.
 */
const deprovisionTargetsOfGrant = (sql: SqlClient.SqlClient, grantId: string) =>
  Effect.gen(function* () {
    const current = yield* currentTargetsOfGrant(sql, grantId)
    if (current.length === 1 && current[0] === null) return current
    const targets = new Set<string | null>(current)
    const provisioned = yield* sql<{ id: string }>`
      SELECT DISTINCT member_principal_id AS id FROM provisioning_jobs
      WHERE grant_id = ${grantId} AND operation = 'provision' AND member_principal_id IS NOT NULL
    `
    for (const row of provisioned) targets.add(row.id)
    return [...targets]
  })

/** Who a job acts on: every member the grant reaches now, plus (for a deprovision) those provisioned earlier. */
const targetsFor = (sql: SqlClient.SqlClient, grantId: string, operation: JobOperation) => {
  switch (operation) {
    case "provision":
      return currentTargetsOfGrant(sql, grantId)
    case "deprovision":
      return deprovisionTargetsOfGrant(sql, grantId)
    default: {
      const unhandled: never = operation
      return Effect.die(new Error(`Unhandled provisioning operation: ${String(unhandled)}`))
    }
  }
}

/**
 * One job per connected system and target for the grant, in one transaction so
 * a failure leaves no partial set of jobs. Returns the job ids.
 */
export const enqueueGrantJobs = (
  sql: SqlClient.SqlClient,
  grantId: string,
  operation: JobOperation,
): Effect.Effect<string[], SqlError.SqlError> =>
  Effect.gen(function* () {
    const systems = yield* findConnectedSystemIds(sql, grantId)
    if (systems.length === 0) return []
    const targets = yield* targetsFor(sql, grantId, operation)
    const jobIds: string[] = []
    for (const system of systems) {
      for (const memberPrincipalId of targets) {
        jobIds.push(yield* insertJob(sql, system.id, grantId, operation, memberPrincipalId))
      }
    }
    return jobIds
  }).pipe(sql.withTransaction)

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
  }).pipe(sql.withTransaction)

/**
 * Enqueue the provisioning a set of membership and auto-synced grant changes
 * calls for. One failing change is logged and never stops the others, so the
 * caller can run it off the request path.
 *
 * holds-until: a reconcile job exists — the enqueue is best-effort here, so a
 * failed change is only logged and its jobs are lost until then
 */
export const enqueueGroupSyncChanges = (sql: SqlClient.SqlClient, changes: GroupSyncChanges) =>
  Effect.gen(function* () {
    const attempts: ReadonlyArray<{
      readonly change: string
      readonly enqueue: Effect.Effect<string[], SqlError.SqlError>
    }> = [
      ...changes.membershipsAdded.map((change) => ({
        change: `provision member ${change.memberId} in group ${change.groupId}`,
        enqueue: enqueueMembershipJobs(sql, change, "provision"),
      })),
      ...changes.membershipsRemoved.map((change) => ({
        change: `deprovision member ${change.memberId} from group ${change.groupId}`,
        enqueue: enqueueMembershipJobs(sql, change, "deprovision"),
      })),
      ...changes.grantsAdded.map((grantId) => ({
        change: `provision grant ${grantId}`,
        enqueue: enqueueGrantJobs(sql, grantId, "provision"),
      })),
      ...changes.grantsRevoked.map((grantId) => ({
        change: `deprovision grant ${grantId}`,
        enqueue: enqueueGrantJobs(sql, grantId, "deprovision"),
      })),
    ]
    for (const { change, enqueue } of attempts) {
      yield* enqueue.pipe(
        Effect.catchAll((error) =>
          Effect.logWarning("group sync: provisioning enqueue failed").pipe(
            Effect.annotateLogs({ change, error: String(error) }),
          ),
        ),
      )
    }
  })

/** A grant the backfill could not provision because its application has no active connected system. */
export interface UnresolvedGrant {
  readonly grantId: string
  readonly applicationSlug: string
}

export interface AccessBackfillReport {
  readonly grantsEnqueued: number
  readonly jobsEnqueued: number
  /** Grants that already have a provision job, in any status: nothing to add, retries are the worker's. */
  readonly grantsAlreadyProvisioned: number
  readonly unresolved: ReadonlyArray<UnresolvedGrant>
  /** Grants whose enqueue failed; the rest of the backfill still ran. */
  readonly failed: ReadonlyArray<string>
}

/**
 * Has the grant ever had a provision job, in any status? A failed one counts:
 * the worker retries failed jobs, and a backfill that enqueued again would stack
 * a second, unbounded retry on top of it.
 */
const hasProvisionJob = (sql: SqlClient.SqlClient, grantId: string) =>
  sql<{ id: string }>`
    SELECT id FROM provisioning_jobs
    WHERE grant_id = ${grantId}
      AND operation = 'provision'
    LIMIT 1
  `.pipe(Effect.map((rows) => rows.length > 0))

/**
 * Enqueues provisioning for every active, unexpired role or entitlement grant
 * on the access-enforced applications that has no provision job yet, so grants
 * made before access enforcement existed reach their groups. A restart finds
 * those jobs and adds none, so the job table does not grow with restarts;
 * replicas starting together may each add harmless duplicate provision jobs. One grant's failure is reported and does not stop the
 * others. A member removed from a group later is not re-added by a re-run:
 * only a grant that never had a job is enqueued.
 */
export const backfillAccessGrants = (
  sql: SqlClient.SqlClient,
): Effect.Effect<AccessBackfillReport, SqlError.SqlError> =>
  Effect.gen(function* () {
    const grants = yield* sql<{ id: string; applicationSlug: string }>`
      SELECT g.id, a.slug AS application_slug
      FROM grants g
      LEFT JOIN roles r ON r.id = g.role_id
      LEFT JOIN entitlements e ON e.id = g.entitlement_id
      JOIN applications a ON a.id = COALESCE(r.application_id, e.application_id)
      WHERE g.revoked_at IS NULL
        AND (g.expires_at IS NULL OR g.expires_at > NOW())
        AND a.slug = ANY(${ACCESS_GRANT_APP_SLUGS})
      ORDER BY g.created_at, g.id
    `
    let grantsEnqueued = 0
    let jobsEnqueued = 0
    let grantsAlreadyProvisioned = 0
    const unresolved: UnresolvedGrant[] = []
    const failed: string[] = []
    for (const grant of grants) {
      const outcome = yield* backfillOneGrant(sql, grant).pipe(
        Effect.catchAll((cause) =>
          Effect.logWarning("access backfill: enqueue failed for a grant", {
            grantId: grant.id,
            cause: String(cause),
          }).pipe(Effect.as({ _tag: "Failed" as const })),
        ),
      )
      switch (outcome._tag) {
        case "AlreadyProvisioned":
          grantsAlreadyProvisioned += 1
          break
        case "Unresolved":
          unresolved.push({ grantId: grant.id, applicationSlug: grant.applicationSlug })
          break
        case "Failed":
          failed.push(grant.id)
          break
        case "Enqueued":
          grantsEnqueued += 1
          jobsEnqueued += outcome.jobs
          break
      }
    }
    return { grantsEnqueued, jobsEnqueued, grantsAlreadyProvisioned, unresolved, failed }
  })

const backfillOneGrant = (sql: SqlClient.SqlClient, grant: { id: string }) =>
  Effect.gen(function* () {
    const systems = yield* findConnectedSystemIds(sql, grant.id)
    if (systems.length === 0) return { _tag: "Unresolved" as const }
    if (yield* hasProvisionJob(sql, grant.id)) return { _tag: "AlreadyProvisioned" as const }
    const jobIds = yield* enqueueGrantJobs(sql, grant.id, "provision")
    return { _tag: "Enqueued" as const, jobs: jobIds.length }
  })
