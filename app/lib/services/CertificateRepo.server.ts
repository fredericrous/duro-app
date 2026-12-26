import { Context, Effect, Data, Layer } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import * as SqlError from "@effect/sql/SqlError"
import * as crypto from "node:crypto"
import { MigrationsRan } from "~/lib/db/client.server"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** `pending` awaits the CA, `failed` was refused and waits for the sweeper or a Retry, `completed` is revoked in the CA. */
export type RevokeState = "pending" | "failed" | "completed"

export interface UserCertificate {
  id: string
  inviteId: string | null
  userId: string | null
  username: string
  email: string
  /** User-supplied device name; null until set (shown as "Unnamed device"). */
  label: string | null
  /** UA-derived device kind captured at claim time (e.g. "iPhone", "Mac").
   *  Survives renames — the label is the pet name, this is what it IS. */
  claimedPlatform: string | null
  serialNumber: string
  issuedAt: string
  expiresAt: string
  revokedAt: string | null
  revokeState: RevokeState | null
  revokeError: string | null
  /** Serial of the cert this one replaces; null unless issued by a renewal. */
  renewedFromSerial: string | null
}

export interface StoreCertInput {
  inviteId?: string | null
  userId?: string | null
  username: string
  email: string
  label?: string | null
  serialNumber: string
  issuedAt: Date
  expiresAt: Date
  renewedFromSerial?: string | null
}

// ---------------------------------------------------------------------------
// Error
// ---------------------------------------------------------------------------

export class CertificateRepoError extends Data.TaggedError("CertificateRepoError")<{
  readonly message: string
  readonly cause?: unknown
}> {}

// ---------------------------------------------------------------------------
// Service tag
// ---------------------------------------------------------------------------

export class CertificateRepo extends Context.Tag("CertificateRepo")<
  CertificateRepo,
  {
    readonly store: (cert: StoreCertInput) => Effect.Effect<void, CertificateRepoError>
    /** Set/clear a cert's device label. Ownership-enforced. Returns affected row count. */
    /** Record the claiming device's kind, once — set-if-null so a later page
     *  reload can't overwrite what the first claim observed. Token-authed
     *  callers scope by serial (no username check: the reveal row is the
     *  authority on ownership). */
    readonly setClaimedPlatform: (serialNumber: string, platform: string) => Effect.Effect<void, CertificateRepoError>
    readonly setLabel: (
      serialNumber: string,
      username: string,
      label: string | null,
    ) => Effect.Effect<number, CertificateRepoError>
    readonly listValid: (username: string) => Effect.Effect<UserCertificate[], CertificateRepoError>
    /**
     * Every non-revoked cert, INCLUDING expired ones — an expired device still
     * has to be visible so its owner can renew it (listValid hides those).
     */
    readonly listUnrevoked: (username: string) => Effect.Effect<UserCertificate[], CertificateRepoError>
    /**
     * Live NEW-device certs issued since `since`, oldest first. This IS the
     * daily device budget: the certificates themselves are the ledger, so a
     * revoked one stops counting the moment it is revoked, and a renewal
     * (which replaces a device rather than adding one) never counts at all.
     */
    readonly listRecentNewDevices: (
      username: string,
      since: Date,
    ) => Effect.Effect<UserCertificate[], CertificateRepoError>
    /**
     * Newest cert issued as a replacement for `serialNumber`. The renewal
     * cooldown is derived from its issued_at.
     */
    readonly findLatestRenewalOf: (serialNumber: string) => Effect.Effect<UserCertificate | null, CertificateRepoError>
    readonly listAllByUsernames: (
      usernames: string[],
    ) => Effect.Effect<Record<string, UserCertificate[]>, CertificateRepoError>
    readonly findBySerial: (serialNumber: string) => Effect.Effect<UserCertificate | null, CertificateRepoError>
    /**
     * Look a certificate up by the canonical integer form of its serial — used
     * by the cert-authenticated setup flow, where the serial comes from a parsed
     * client cert and must match Vault's stored colon-hex regardless of
     * separators or ASN.1 leading-zero padding. Pass `canonicalSerial(...)`.
     */
    readonly findBySerialCanonical: (canonical: string) => Effect.Effect<UserCertificate | null, CertificateRepoError>
    /**
     * Marks cert as revoke-pending. Returns affected row count. Enforces ownership via username.
     *
     * Resets `revoke_attempts` to 0, so it re-arms a revocation the sweeper
     * abandoned at `MAX_REVOKE_ATTEMPTS`. Only a person's explicit revoke
     * request calls it (admin, owner, reveal link); the sweeper never does,
     * so the cap still bounds the automatic retries.
     *
     * Leaves an expired row untouched (resolves 0): the sweeper skips expired
     * rows, so a mark there would read "Revoking…" forever.
     */
    readonly markRevokePending: (serialNumber: string, username?: string) => Effect.Effect<number, CertificateRepoError>
    /**
     * Completes a revocation. Touches only a row not yet revoked; resolves
     * `true` when this call changed a row, `false` when it was already
     * completed (or does not exist), so a repeat never rewrites history.
     */
    readonly markRevokeCompleted: (serialNumber: string) => Effect.Effect<boolean, CertificateRepoError>
    /**
     * Unexpired, unrevoked certs whose revocation is `pending` or `failed` and whose
     * retry time has come (a NULL `revoke_next_at` is due now), oldest first.
     */
    readonly listDueRevocations: (limit: number) => Effect.Effect<UserCertificate[], CertificateRepoError>
    /**
     * Records a transient failure and schedules the retry. Touches only a row
     * not yet revoked; resolves the new `revoke_attempts` (0 when no row changed).
     */
    readonly markRevokeFailed: (serialNumber: string, error: string) => Effect.Effect<number, CertificateRepoError>
    /**
     * Records a failure retrying cannot fix: the attempt count jumps to
     * `MAX_REVOKE_ATTEMPTS`, so the sweeper stops offering the row. Resolves
     * the new `revoke_attempts` (0 when no row changed).
     */
    readonly markRevokeAbandoned: (serialNumber: string, error: string) => Effect.Effect<number, CertificateRepoError>
    /**
     * Marks all active certs as pending and returns their serial numbers.
     * Resets `revoke_attempts` as `markRevokePending` does: its callers
     * (admin revoke-all, invite and user revoke, recovery approval) are all a
     * person's request, never the sweeper.
     */
    readonly revokeAllForUser: (username: string) => Effect.Effect<string[], CertificateRepoError>
    readonly setUserId: (inviteId: string, userId: string) => Effect.Effect<void, CertificateRepoError>
    readonly updateUsername: (oldUsername: string, newUsername: string) => Effect.Effect<void, CertificateRepoError>
  }
>() {}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** After this many failures the sweeper stops; the device list's retry button remains. */
export const MAX_REVOKE_ATTEMPTS = 20

const withErr = <A>(effect: Effect.Effect<A, SqlError.SqlError>, message: string) =>
  effect.pipe(Effect.mapError((e) => new CertificateRepoError({ message, cause: e })))

// pg and PGlite hand `timestamptz` back as a Date; `UserCertificate` promises
// ISO strings, so the mapper converts. A value that does not parse throws, a
// defect: `issued_at` and `expires_at` are NOT NULL, and a bad row is a bug.
const toIso = (v: Date | string): string => new Date(v).toISOString()

const toRevokeState = (stored: unknown): RevokeState | null => {
  if (stored == null) return null
  if (stored === "pending" || stored === "failed" || stored === "completed") return stored
  // revoke_state is only ever written as pending, failed or completed: anything else is a bug.
  throw new Error(`unknown revoke_state: ${String(stored)}`)
}

/**
 * A `user_certificates` row as the SQL client hands it back (snake_case
 * columns camel-cased by `transformResultNames`), limited to what `toRow`
 * reads. Timestamps come back as a Date from pg and PGlite, typed
 * `Date | string` because `toIso` accepts either.
 */
interface CertificateDbRow {
  readonly id: string
  readonly inviteId: string | null
  readonly userId: string | null
  readonly username: string
  readonly email: string
  readonly label: string | null
  readonly claimedPlatform: string | null
  readonly serialNumber: string
  readonly issuedAt: Date | string
  readonly expiresAt: Date | string
  readonly revokedAt: Date | string | null
  readonly revokeState: string | null
  readonly revokeError: string | null
  readonly renewedFromSerial: string | null
}

const mapRow = (r: CertificateDbRow): UserCertificate => ({
  id: r.id,
  inviteId: r.inviteId ?? null,
  userId: r.userId ?? null,
  username: r.username,
  email: r.email,
  label: r.label ?? null,
  claimedPlatform: r.claimedPlatform ?? null,
  serialNumber: r.serialNumber,
  issuedAt: toIso(r.issuedAt),
  expiresAt: toIso(r.expiresAt),
  revokedAt: r.revokedAt == null ? null : toIso(r.revokedAt),
  revokeState: toRevokeState(r.revokeState),
  revokeError: r.revokeError ?? null,
  renewedFromSerial: r.renewedFromSerial ?? null,
})

/**
 * Maps a row; a row it cannot map is a bug and dies with its serial in the
 * message, so the operator knows which row to repair. One such row dies a
 * whole list read, `listDueRevocations` included (ticket floral-slate).
 */
const toRow = (r: CertificateDbRow): UserCertificate => {
  try {
    return mapRow(r)
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause)
    throw new Error(`user_certificates row ${r.serialNumber} cannot be mapped: ${detail}`, { cause })
  }
}

// ---------------------------------------------------------------------------
// Live layer
// ---------------------------------------------------------------------------

export const CertificateRepoLive = Layer.effect(
  CertificateRepo,
  Effect.gen(function* () {
    yield* MigrationsRan
    const sql = yield* SqlClient.SqlClient

    return {
      store: (cert: StoreCertInput) => {
        const id = crypto.randomUUID()
        const inviteId = cert.inviteId ?? null
        const userId = cert.userId ?? null
        const label = cert.label ?? null
        const issuedAt = cert.issuedAt.toISOString()
        const expiresAt = cert.expiresAt.toISOString()
        const renewedFromSerial = cert.renewedFromSerial ?? null
        return withErr(
          sql`INSERT INTO user_certificates (id, invite_id, user_id, username, email, label, serial_number, issued_at, expires_at, renewed_from_serial)
              VALUES (${id}, ${inviteId}, ${userId}, ${cert.username}, ${cert.email}, ${label}, ${cert.serialNumber}, ${issuedAt}, ${expiresAt}, ${renewedFromSerial})`.pipe(
            Effect.asVoid,
          ),
          "Failed to store certificate",
        )
      },

      setClaimedPlatform: (serialNumber: string, platform: string) =>
        withErr(
          // Set-if-null: the first claim observation wins; reloads and later
          // visits to the claim page can't rewrite history.
          sql`UPDATE user_certificates SET claimed_platform = ${platform}
              WHERE serial_number = ${serialNumber} AND claimed_platform IS NULL`.pipe(Effect.asVoid),
          "Failed to set certificate claimed platform",
        ),

      setLabel: (serialNumber: string, username: string, label: string | null) =>
        withErr(
          // RETURNING + rows.length is driver-agnostic (the bare affected-count
          // property differs between pg and PGlite); ownership enforced via username.
          sql`UPDATE user_certificates SET label = ${label}
              WHERE serial_number = ${serialNumber} AND username = ${username} AND revoked_at IS NULL
              RETURNING serial_number`.pipe(Effect.map((rows) => rows.length)),
          "Failed to set certificate label",
        ),

      listValid: (username: string) =>
        withErr(
          sql<CertificateDbRow>`SELECT * FROM user_certificates
              WHERE username = ${username} AND revoked_at IS NULL AND expires_at > NOW()
              ORDER BY issued_at DESC`.pipe(Effect.map((rows) => rows.map(toRow))),
          "Failed to list valid certificates",
        ),

      listRecentNewDevices: (username: string, since: Date) =>
        withErr(
          sql<CertificateDbRow>`SELECT * FROM user_certificates
              WHERE username = ${username}
                AND revoked_at IS NULL
                AND renewed_from_serial IS NULL
                AND issued_at > ${since.toISOString()}
              ORDER BY issued_at ASC`.pipe(Effect.map((rows) => rows.map(toRow))),
          "Failed to list recent new devices",
        ),

      listUnrevoked: (username: string) =>
        withErr(
          sql<CertificateDbRow>`SELECT * FROM user_certificates
              WHERE username = ${username} AND revoked_at IS NULL
              ORDER BY issued_at DESC`.pipe(Effect.map((rows) => rows.map(toRow))),
          "Failed to list unrevoked certificates",
        ),

      findLatestRenewalOf: (serialNumber: string) =>
        withErr(
          // Revoked successors count too: otherwise "renew, revoke the new one,
          // renew again" is an unbounded bypass of the renewal rate limit.
          sql<CertificateDbRow>`SELECT * FROM user_certificates
              WHERE renewed_from_serial = ${serialNumber}
              ORDER BY issued_at DESC LIMIT 1`.pipe(Effect.map((rows) => (rows[0] ? toRow(rows[0]) : null))),
          "Failed to find latest renewal",
        ),

      listAllByUsernames: (usernames: string[]) =>
        withErr(
          Effect.gen(function* () {
            if (usernames.length === 0) return {}
            const rows = yield* sql<CertificateDbRow>`SELECT * FROM user_certificates
                                    WHERE username IN ${sql.in(usernames)}
                                    ORDER BY issued_at DESC`
            const result: Record<string, UserCertificate[]> = {}
            for (const r of rows) {
              const cert = toRow(r)
              if (!result[cert.username]) result[cert.username] = []
              result[cert.username].push(cert)
            }
            return result
          }),
          "Failed to list certificates by usernames",
        ),

      findBySerial: (serialNumber: string) =>
        withErr(
          sql<CertificateDbRow>`SELECT * FROM user_certificates WHERE serial_number = ${serialNumber}`.pipe(
            Effect.map((rows) => (rows[0] ? toRow(rows[0]) : null)),
          ),
          "Failed to find certificate by serial",
        ),

      findBySerialCanonical: (canonical: string) =>
        withErr(
          // Expression MUST stay byte-identical to migration 0036's index, or
          // Postgres will not use idx_user_certs_serial_norm.
          sql<CertificateDbRow>`SELECT * FROM user_certificates
              WHERE ltrim(lower(replace(serial_number, ':', '')), '0') = ${canonical}`.pipe(
            Effect.map((rows) => (rows[0] ? toRow(rows[0]) : null)),
          ),
          "Failed to find certificate by canonical serial",
        ),

      markRevokePending: (serialNumber: string, username?: string) =>
        withErr(
          // RETURNING + rows.length, same as setLabel: the bare affected-count
          // property differs between pg and PGlite and read as 0 on both here,
          // which made every ownership-checked revoke report "not found".
          username
            ? sql`UPDATE user_certificates SET revoke_state = 'pending', revoke_next_at = NOW() + INTERVAL '2 minutes',
                      revoke_attempts = 0
                  WHERE serial_number = ${serialNumber} AND username = ${username} AND revoked_at IS NULL
                        AND expires_at > NOW()
                  RETURNING serial_number`.pipe(Effect.map((rows) => rows.length))
            : sql`UPDATE user_certificates SET revoke_state = 'pending', revoke_next_at = NOW() + INTERVAL '2 minutes',
                      revoke_attempts = 0
                  WHERE serial_number = ${serialNumber} AND revoked_at IS NULL AND expires_at > NOW()
                  RETURNING serial_number`.pipe(Effect.map((rows) => rows.length)),
          "Failed to mark certificate as revoke-pending",
        ),

      markRevokeCompleted: (serialNumber: string) =>
        withErr(
          sql`UPDATE user_certificates SET revoked_at = NOW(), revoke_state = 'completed', revoke_error = NULL
              WHERE serial_number = ${serialNumber} AND revoked_at IS NULL
              RETURNING serial_number`.pipe(Effect.map((rows) => rows.length > 0)),
          "Failed to mark certificate as revoke-completed",
        ),

      markRevokeFailed: (serialNumber: string, error: string) =>
        withErr(
          // Exponential backoff: 1, 2, 4, ... minutes, capped at an hour. One
          // worker sweeps, so no jitter is needed to avoid a thundering herd.
          sql`UPDATE user_certificates
              SET revoke_state = 'failed', revoke_error = ${error},
                  revoke_next_at = NOW() + LEAST(POWER(2, revoke_attempts), 60) * INTERVAL '1 minute',
                  revoke_attempts = revoke_attempts + 1
              WHERE serial_number = ${serialNumber} AND revoked_at IS NULL
              RETURNING revoke_attempts`.pipe(Effect.map((rows) => Number(rows[0]?.revokeAttempts ?? 0))),
          "Failed to mark certificate as revoke-failed",
        ),

      markRevokeAbandoned: (serialNumber: string, error: string) =>
        withErr(
          sql`UPDATE user_certificates
              SET revoke_state = 'failed', revoke_error = ${error}, revoke_next_at = NULL,
                  revoke_attempts = ${MAX_REVOKE_ATTEMPTS}
              WHERE serial_number = ${serialNumber} AND revoked_at IS NULL
              RETURNING revoke_attempts`.pipe(Effect.map((rows) => Number(rows[0]?.revokeAttempts ?? 0))),
          "Failed to mark certificate as revoke-abandoned",
        ),

      listDueRevocations: (limit: number) =>
        withErr(
          sql<CertificateDbRow>`SELECT * FROM user_certificates
              WHERE revoke_state IN ('pending', 'failed')
                AND revoked_at IS NULL
                AND expires_at > NOW()
                AND revoke_attempts < ${MAX_REVOKE_ATTEMPTS}
                AND COALESCE(revoke_next_at, '-infinity') <= NOW()
              ORDER BY COALESCE(revoke_next_at, '-infinity') ASC
              LIMIT ${limit}`.pipe(Effect.map((rows) => rows.map(toRow))),
          "Failed to list due revocations",
        ),

      revokeAllForUser: (username: string) =>
        withErr(
          // One statement: an expired row is neither returned nor marked pending
          // (it would stay pending forever), and no row can slip between a read and a write.
          sql<{ serialNumber: string }>`UPDATE user_certificates
              SET revoke_state = 'pending', revoke_next_at = NOW() + INTERVAL '2 minutes', revoke_attempts = 0
              WHERE username = ${username} AND revoked_at IS NULL AND expires_at > NOW()
              RETURNING serial_number`.pipe(Effect.map((rows) => rows.map((row) => row.serialNumber))),
          "Failed to revoke all certificates for user",
        ),

      setUserId: (inviteId: string, userId: string) =>
        withErr(
          sql`UPDATE user_certificates SET user_id = ${userId} WHERE invite_id = ${inviteId}`.pipe(Effect.asVoid),
          "Failed to set user ID on certificate",
        ),

      updateUsername: (oldUsername: string, newUsername: string) =>
        withErr(
          sql`UPDATE user_certificates SET username = ${newUsername} WHERE username = ${oldUsername}`.pipe(
            Effect.asVoid,
          ),
          "Failed to update username on certificates",
        ),
    }
  }),
)
