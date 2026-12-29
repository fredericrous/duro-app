import { Context, Effect, Data, Layer } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import * as SqlError from "@effect/sql/SqlError"
import * as crypto from "node:crypto"
import { MigrationsRan } from "~/shared/db/client.server"
import { toIso } from "~/shared/db/timestamps.server"
import { hashToken } from "~/shared/crypto.server"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CertRevealToken {
  id: string
  renewalId: string
  email: string
  username: string
  createdAt: string
  expiresAt: string
  revealedAt: string | null
  /**
   * Serial of the cert this reveal's certificate replaces, revoked once the
   * reveal is consumed. Carried on the token rather than looked up from the new
   * cert row because storing that row is best-effort (see resendCert).
   */
  renewedFromSerial: string | null
  /** Serial of the cert this reveal delivers — lets the claim page name the
   *  right device. Null on rows minted before the QR/claim-naming flow. */
  serialNumber: string | null
}

export interface CreateRevealInput {
  renewalId: string
  email: string
  username: string
  expiresAt: Date
  renewedFromSerial?: string | null
  serialNumber?: string | null
}

// ---------------------------------------------------------------------------
// Error
// ---------------------------------------------------------------------------

export class CertRevealRepoError extends Data.TaggedError("CertRevealRepoError")<{
  readonly message: string
  readonly cause?: unknown
}> {}

// ---------------------------------------------------------------------------
// Service tag
// ---------------------------------------------------------------------------

export class CertRevealRepo extends Context.Tag("CertRevealRepo")<
  CertRevealRepo,
  {
    /** Mint a single-use reveal token. Returns the RAW token (only place it exists outside the email URL). */
    readonly create: (input: CreateRevealInput) => Effect.Effect<{ id: string; token: string }, CertRevealRepoError>
    readonly findByTokenHash: (tokenHash: string) => Effect.Effect<CertRevealToken | null, CertRevealRepoError>
    /** Stamp revealed_at. Idempotent — a no-op if already revealed. */
    readonly markRevealed: (id: string) => Effect.Effect<void, CertRevealRepoError>
    /**
     * Newest unexpired reveal row for a user, whatever its state. Used to find
     * a device setup left mid-flight — the raw token is unrecoverable (only
     * its hash is stored), so resuming means minting a fresh token against the
     * same renewal, never resurrecting the old one.
     */
    readonly findLatestLive: (username: string) => Effect.Effect<CertRevealToken | null, CertRevealRepoError>
    /** Reveal row that delivered a given certificate — the link from a
     *  revoked serial back to the renewal that spent the daily budget. */
    readonly findBySerial: (serialNumber: string) => Effect.Effect<CertRevealToken | null, CertRevealRepoError>
    /** Serials of the user's certificates whose claim link nobody opened:
     *  reveal rows exist (expired ones included) and none was revealed. */
    readonly listUnopenedSerials: (username: string) => Effect.Effect<string[], CertRevealRepoError>
  }
>() {}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const withErr = <A>(effect: Effect.Effect<A, SqlError.SqlError>, message: string) =>
  effect.pipe(Effect.mapError((e) => new CertRevealRepoError({ message, cause: e })))

const toRow = (r: any): CertRevealToken => ({
  id: r.id,
  renewalId: r.renewalId,
  email: r.email,
  username: r.username,
  createdAt: toIso(r.createdAt),
  expiresAt: toIso(r.expiresAt),
  revealedAt: r.revealedAt == null ? null : toIso(r.revealedAt),
  renewedFromSerial: r.renewedFromSerial ?? null,
  serialNumber: r.serialNumber ?? null,
})

// ---------------------------------------------------------------------------
// Live layer
// ---------------------------------------------------------------------------

export const CertRevealRepoLive = Layer.effect(
  CertRevealRepo,
  Effect.gen(function* () {
    yield* MigrationsRan
    const sql = yield* SqlClient.SqlClient

    return {
      create: (input: CreateRevealInput) => {
        const id = crypto.randomUUID()
        const token = crypto.randomBytes(32).toString("base64url")
        const tokenHash = hashToken(token)
        const expiresAt = input.expiresAt.toISOString()
        const renewedFromSerial = input.renewedFromSerial ?? null
        const serialNumber = input.serialNumber ?? null
        return withErr(
          sql`INSERT INTO cert_reveal_tokens (id, token_hash, renewal_id, email, username, expires_at, renewed_from_serial, serial_number)
              VALUES (${id}, ${tokenHash}, ${input.renewalId}, ${input.email}, ${input.username}, ${expiresAt}, ${renewedFromSerial}, ${serialNumber})`.pipe(
            Effect.as({ id, token }),
          ),
          "Failed to create cert reveal token",
        )
      },

      findByTokenHash: (tokenHash: string) =>
        withErr(
          sql`SELECT * FROM cert_reveal_tokens WHERE token_hash = ${tokenHash}`.pipe(
            Effect.map((rows) => (rows[0] ? toRow(rows[0]) : null)),
          ),
          "Failed to find cert reveal token",
        ),

      markRevealed: (id: string) =>
        withErr(
          sql`UPDATE cert_reveal_tokens SET revealed_at = NOW() WHERE id = ${id} AND revealed_at IS NULL`.pipe(
            Effect.asVoid,
          ),
          "Failed to mark cert reveal token revealed",
        ),

      findLatestLive: (username: string) =>
        withErr(
          sql`SELECT * FROM cert_reveal_tokens
              WHERE username = ${username} AND expires_at > NOW()
              ORDER BY created_at DESC LIMIT 1`.pipe(Effect.map((rows) => (rows[0] ? toRow(rows[0]) : null))),
          "Failed to find live cert reveal token",
        ),

      findBySerial: (serialNumber: string) =>
        withErr(
          sql`SELECT * FROM cert_reveal_tokens
              WHERE serial_number = ${serialNumber}
              ORDER BY created_at DESC LIMIT 1`.pipe(Effect.map((rows) => (rows[0] ? toRow(rows[0]) : null))),
          "Failed to find cert reveal token by serial",
        ),

      listUnopenedSerials: (username: string) =>
        withErr(
          sql<{ serialNumber: string }>`SELECT serial_number FROM cert_reveal_tokens
              WHERE username = ${username} AND serial_number IS NOT NULL
              GROUP BY serial_number
              HAVING COUNT(revealed_at) = 0`.pipe(Effect.map((rows) => rows.map((r) => r.serialNumber))),
          "Failed to list unopened cert serials",
        ),
    }
  }),
)
