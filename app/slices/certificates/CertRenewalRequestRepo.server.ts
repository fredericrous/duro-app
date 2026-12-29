import { Context, Data, Effect, Layer } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import * as SqlError from "@effect/sql/SqlError"
import { MigrationsRan } from "~/shared/db/client.server"

export type RenewalRequestState = "pending" | "approved" | "denied" | "collected" | "expired"

export interface RenewalRequest {
  readonly id: string
  /** Stored form of the serial (`user_certificates.serial_number`). */
  readonly predecessorSerial: string
  readonly userId: string
  readonly requesterIp: string | null
  readonly userCode: string
  readonly collectSecretHash: string
  readonly createdAt: Date
  readonly expiresAt: Date
  readonly state: RenewalRequestState
  readonly approvedAt: Date | null
  readonly successorSerial: string | null
}

export interface NewRenewalRequest {
  readonly id: string
  readonly predecessorSerial: string
  readonly userId: string
  readonly requesterIp: string | null
  readonly userCode: string
  readonly collectSecretHash: string
  readonly createdAt: Date
  readonly expiresAt: Date
}

export type CreateRequestResult =
  | { readonly _tag: "Created" }
  | { readonly _tag: "AlreadyLive"; readonly expiresAt: Date }

export interface RenewalDecision {
  readonly id: string
  readonly userId: string
  readonly state: "approved" | "denied"
  readonly now: Date
  /** The request's new expiry: an approval restarts the time to collect. */
  readonly expiresAt: Date
}

export class CertRenewalRequestRepoError extends Data.TaggedError("CertRenewalRequestRepoError")<{
  readonly message: string
  readonly cause?: unknown
}> {}

export class CertRenewalRequestRepo extends Context.Tag("CertRenewalRequestRepo")<
  CertRenewalRequestRepo,
  {
    /**
     * Run `effect` in one transaction, one at a time in this process. The queue
     * is what serializes on the embedded PGlite store, whose single session
     * cannot hold two transactions; on Postgres the row locks do it too.
     */
    readonly exclusively: <A, E, R>(
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | CertRenewalRequestRepoError, R>
    /** Expire stale rows, then insert unless a request for the predecessor is still live. */
    readonly create: (request: NewRenewalRequest) => Effect.Effect<CreateRequestResult, CertRenewalRequestRepoError>
    readonly findById: (id: string) => Effect.Effect<RenewalRequest | null, CertRenewalRequestRepoError>
    /** `findById` that locks the row; only meaningful inside `exclusively`. */
    readonly lockById: (id: string) => Effect.Effect<RenewalRequest | null, CertRenewalRequestRepoError>
    /** Lock a certificate row until the transaction ends; only meaningful inside `exclusively`. */
    readonly lockCertificate: (serialNumber: string) => Effect.Effect<void, CertRenewalRequestRepoError>
    readonly findCollectedBySuccessor: (
      successorSerial: string,
    ) => Effect.Effect<RenewalRequest | null, CertRenewalRequestRepoError>
    /** Approve or deny a pending, unexpired request of this user. False when no such row. */
    readonly decide: (decision: RenewalDecision) => Effect.Effect<boolean, CertRenewalRequestRepoError>
    /** Move an approved request to collected. False when it was not approved. */
    readonly markCollected: (id: string, successorSerial: string) => Effect.Effect<boolean, CertRenewalRequestRepoError>
  }
>() {}

const withErr = <A>(effect: Effect.Effect<A, SqlError.SqlError>, message: string) =>
  effect.pipe(Effect.mapError((e) => new CertRenewalRequestRepoError({ message, cause: e })))

const toState = (stored: unknown): RenewalRequestState => {
  if (
    stored === "pending" ||
    stored === "approved" ||
    stored === "denied" ||
    stored === "collected" ||
    stored === "expired"
  ) {
    return stored
  }
  // The column has a CHECK constraint: anything else is a bug.
  throw new Error(`unknown cert_renewal_requests.state: ${String(stored)}`)
}

const toRequest = (r: any): RenewalRequest => ({
  id: r.id,
  predecessorSerial: r.predecessorSerial,
  userId: r.userId,
  requesterIp: r.requesterIp ?? null,
  userCode: r.userCode,
  collectSecretHash: r.collectSecretHash,
  createdAt: new Date(r.createdAt),
  expiresAt: new Date(r.expiresAt),
  state: toState(r.state),
  approvedAt: r.approvedAt == null ? null : new Date(r.approvedAt),
  successorSerial: r.successorSerial ?? null,
})

const firstRequest = (rows: ReadonlyArray<unknown>) => (rows[0] ? toRequest(rows[0]) : null)

export const CertRenewalRequestRepoLive = Layer.effect(
  CertRenewalRequestRepo,
  Effect.gen(function* () {
    yield* MigrationsRan
    const sql = yield* SqlClient.SqlClient
    // One renewal transaction at a time: the embedded PGlite store holds one
    // transaction per process. A collect holds the permit through its Vault
    // issue (ISSUE_PEM_TIMEOUT, 15 s), so other renewals wait behind it.
    // holds-until: renewals stay a few per user per 90 days; replace with row locks alone once PGlite is no longer a supported store.
    const queue = yield* Effect.makeSemaphore(1)

    const exclusively = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      queue.withPermits(1)(
        sql
          .withTransaction(effect)
          .pipe(
            Effect.mapError((e) =>
              e instanceof SqlError.SqlError
                ? new CertRenewalRequestRepoError({ message: "Certificate renewal transaction failed", cause: e })
                : (e as E),
            ),
          ),
      )

    return {
      exclusively,

      create: (request) =>
        exclusively(
          withErr(
            Effect.gen(function* () {
              const now = request.createdAt.toISOString()
              yield* sql`UPDATE cert_renewal_requests SET state = 'expired'
                         WHERE state IN ('pending', 'approved') AND expires_at <= ${now}`
              const inserted = yield* sql`
                INSERT INTO cert_renewal_requests
                  (id, predecessor_serial, user_id, requester_ip, user_code, collect_secret_hash,
                   created_at, expires_at, state)
                VALUES (${request.id}, ${request.predecessorSerial}, ${request.userId}, ${request.requesterIp},
                        ${request.userCode}, ${request.collectSecretHash}, ${now},
                        ${request.expiresAt.toISOString()}, 'pending')
                ON CONFLICT (predecessor_serial) WHERE state IN ('pending', 'approved') DO NOTHING
                RETURNING id`
              if (inserted.length > 0) return { _tag: "Created" } as const
              const live = yield* sql`SELECT * FROM cert_renewal_requests
                WHERE predecessor_serial = ${request.predecessorSerial} AND state IN ('pending', 'approved')`
              // The insert just conflicted with that row, inside this transaction.
              return { _tag: "AlreadyLive", expiresAt: toRequest(live[0]).expiresAt } as const
            }),
            "Failed to create certificate renewal request",
          ),
        ),

      findById: (id) =>
        withErr(
          sql`SELECT * FROM cert_renewal_requests WHERE id = ${id}`.pipe(Effect.map(firstRequest)),
          "Failed to find certificate renewal request",
        ),

      lockById: (id) =>
        withErr(
          sql`SELECT * FROM cert_renewal_requests WHERE id = ${id} FOR UPDATE`.pipe(Effect.map(firstRequest)),
          "Failed to lock certificate renewal request",
        ),

      lockCertificate: (serialNumber) =>
        withErr(
          sql`SELECT serial_number FROM user_certificates WHERE serial_number = ${serialNumber} FOR UPDATE`.pipe(
            Effect.asVoid,
          ),
          "Failed to lock certificate",
        ),

      findCollectedBySuccessor: (successorSerial) =>
        withErr(
          sql`SELECT * FROM cert_renewal_requests
              WHERE successor_serial = ${successorSerial} AND state = 'collected'`.pipe(Effect.map(firstRequest)),
          "Failed to find collected certificate renewal request",
        ),

      decide: ({ id, userId, state, now, expiresAt }) => {
        const approvedAt = state === "approved" ? now.toISOString() : null
        return withErr(
          sql`UPDATE cert_renewal_requests
              SET state = ${state}, approved_at = ${approvedAt}, expires_at = ${expiresAt.toISOString()}
              WHERE id = ${id} AND user_id = ${userId} AND state = 'pending' AND expires_at > ${now.toISOString()}
              RETURNING id`.pipe(Effect.map((rows) => rows.length > 0)),
          "Failed to decide certificate renewal request",
        )
      },

      markCollected: (id, successorSerial) =>
        withErr(
          sql`UPDATE cert_renewal_requests SET state = 'collected', successor_serial = ${successorSerial}
              WHERE id = ${id} AND state = 'approved'
              RETURNING id`.pipe(Effect.map((rows) => rows.length > 0)),
          "Failed to mark certificate renewal request collected",
        ),
    }
  }),
)
