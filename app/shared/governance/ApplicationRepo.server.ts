import { Context, Effect, Data, Layer, ParseResult } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import * as SqlError from "@effect/sql/SqlError"
import { MigrationsRan } from "~/shared/db/client.server"
import { decodeApplication, type Application } from "./types"
import * as crypto from "node:crypto"

// ---------------------------------------------------------------------------
// Error
// ---------------------------------------------------------------------------

export class ApplicationRepoError extends Data.TaggedError("ApplicationRepoError")<{
  readonly message: string
  readonly cause?: unknown
}> {}

// ---------------------------------------------------------------------------
// Service tag
// ---------------------------------------------------------------------------

export class ApplicationRepo extends Context.Tag("ApplicationRepo")<
  ApplicationRepo,
  {
    readonly create: (input: {
      slug: string
      displayName: string
      description?: string
      accessMode?: string
      ownerId?: string
      lastSyncedAt?: string
      url?: string | null
    }) => Effect.Effect<Application, ApplicationRepoError>
    readonly findById: (id: string) => Effect.Effect<Application | null, ApplicationRepoError>
    readonly findBySlug: (slug: string) => Effect.Effect<Application | null, ApplicationRepoError>
    readonly list: () => Effect.Effect<Application[], ApplicationRepoError>
    readonly update: (
      id: string,
      fields: Partial<{
        displayName: string
        description: string
        accessMode: string
        enabled: boolean
        ownerId: string
        lastSyncedAt: string
        url: string | null
      }>,
    ) => Effect.Effect<void, ApplicationRepoError>
    /** Disable an enabled app and mark it as the sync's doing. False: it was not enabled. */
    readonly disableBySync: (id: string) => Effect.Effect<boolean, ApplicationRepoError>
    /** Enable an app only if the sync disabled it. False: there was nothing to undo. */
    readonly reenableIfDisabledBySync: (id: string) => Effect.Effect<boolean, ApplicationRepoError>
  }
>() {}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const withErr = <A>(effect: Effect.Effect<A, SqlError.SqlError | ParseResult.ParseError>, message: string) =>
  effect.pipe(Effect.mapError((e) => new ApplicationRepoError({ message, cause: e })))

// ---------------------------------------------------------------------------
// Live implementation
// ---------------------------------------------------------------------------

export const ApplicationRepoLive = Layer.effect(
  ApplicationRepo,
  Effect.gen(function* () {
    yield* MigrationsRan
    const sql = yield* SqlClient.SqlClient

    return {
      create: (input) =>
        Effect.gen(function* () {
          const id = crypto.randomUUID()
          const accessMode = input.accessMode ?? "invite_only"
          const description = input.description ?? null
          const ownerId = input.ownerId ?? null
          const lastSyncedAt = input.lastSyncedAt ?? null
          const url = input.url ?? null

          const rows = yield* withErr(
            sql`INSERT INTO applications (id, slug, display_name, description, access_mode, owner_id, last_synced_at, url)
                VALUES (${id}, ${input.slug}, ${input.displayName}, ${description}, ${accessMode}, ${ownerId}, ${lastSyncedAt}, ${url})
                RETURNING *`,
            "Failed to create application",
          )

          return yield* withErr(decodeApplication(rows[0]), "Failed to create application")
        }),

      findById: (id) =>
        withErr(
          sql`SELECT * FROM applications WHERE id = ${id}`.pipe(
            Effect.flatMap((rows) => (rows.length > 0 ? decodeApplication(rows[0]) : Effect.succeed(null))),
          ),
          "Failed to find application by id",
        ),

      findBySlug: (slug) =>
        withErr(
          sql`SELECT * FROM applications WHERE slug = ${slug}`.pipe(
            Effect.flatMap((rows) => (rows.length > 0 ? decodeApplication(rows[0]) : Effect.succeed(null))),
          ),
          "Failed to find application by slug",
        ),

      list: () =>
        withErr(
          sql`SELECT * FROM applications ORDER BY created_at DESC`.pipe(
            Effect.flatMap((rows) => Effect.forEach(rows, decodeApplication)),
          ),
          "Failed to list applications",
        ),

      update: (id, fields) =>
        Effect.gen(function* () {
          const displayName = fields.displayName !== undefined ? fields.displayName : null
          const description = fields.description !== undefined ? fields.description : null
          const accessMode = fields.accessMode !== undefined ? fields.accessMode : null
          const enabled = fields.enabled !== undefined ? fields.enabled : null
          const ownerId = fields.ownerId !== undefined ? fields.ownerId : null
          const lastSyncedAt = fields.lastSyncedAt !== undefined ? fields.lastSyncedAt : null
          const url = fields.url !== undefined ? fields.url : null

          const hasDisplayName = fields.displayName !== undefined
          const hasDescription = fields.description !== undefined
          const hasAccessMode = fields.accessMode !== undefined
          const hasEnabled = fields.enabled !== undefined
          const hasOwnerId = fields.ownerId !== undefined
          const hasLastSyncedAt = fields.lastSyncedAt !== undefined
          const hasUrl = fields.url !== undefined

          yield* withErr(
            sql`UPDATE applications SET
              display_name = CASE WHEN ${hasDisplayName} THEN ${displayName} ELSE display_name END,
              description = CASE WHEN ${hasDescription} THEN ${description} ELSE description END,
              access_mode = CASE WHEN ${hasAccessMode} THEN ${accessMode} ELSE access_mode END,
              enabled = CASE WHEN ${hasEnabled} THEN ${enabled} ELSE enabled END,
              owner_id = CASE WHEN ${hasOwnerId} THEN ${ownerId} ELSE owner_id END,
              last_synced_at = CASE WHEN ${hasLastSyncedAt} THEN ${lastSyncedAt} ELSE last_synced_at END,
              url = CASE WHEN ${hasUrl} THEN ${url} ELSE url END,
              updated_at = NOW()
              WHERE id = ${id}`.pipe(Effect.asVoid),
            "Failed to update application",
          )
        }),

      disableBySync: (id) =>
        withErr(
          sql`UPDATE applications SET enabled = false, disabled_by_sync = true, updated_at = NOW()
              WHERE id = ${id} AND enabled
              RETURNING id`.pipe(Effect.map((rows) => rows.length > 0)),
          "Failed to disable application",
        ),

      reenableIfDisabledBySync: (id) =>
        withErr(
          sql`UPDATE applications SET enabled = true, disabled_by_sync = false, updated_at = NOW()
              WHERE id = ${id} AND NOT enabled AND disabled_by_sync
              RETURNING id`.pipe(Effect.map((rows) => rows.length > 0)),
          "Failed to re-enable application",
        ),
    }
  }),
)
