// @vitest-environment node
//
// Two migration runners on one real Postgres. PGlite cannot stand in: it has a
// single session, so no second runner to lock out.
//
// The overlap is forced, not raced: the test itself holds the runners' lock
// while they start, so both are provably waiting before either may migrate.
import * as PgClient from "@effect/sql-pg/PgClient"
import * as SqlClient from "@effect/sql/SqlClient"
import { Context, Duration, Effect, Exit, Layer, ManagedRuntime, Redacted, Scope } from "effect"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DbLive, makeLockedMigratorLive, MIGRATION_LOCK_KEY } from "./client.server"

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL!
const WAITING = "waiting for the advisory lock"

const withClient = <A, E>(url: string, use: (sql: SqlClient.SqlClient) => Effect.Effect<A, E>) =>
  Effect.runPromise(
    Effect.flatMap(SqlClient.SqlClient, use).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) }))),
  )

/** Hold the runners' lock on a session of our own, until the returned release. */
const holdLock = async (url: string) => {
  const scope = Effect.runSync(Scope.make())
  await Effect.runPromise(
    Effect.gen(function* () {
      const client = yield* Layer.build(PgClient.layer({ url: Redacted.make(url), maxConnections: 1 }))
      const connection = yield* Context.get(client, SqlClient.SqlClient).reserve
      yield* connection.execute("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY], undefined)
    }).pipe(Scope.extend(scope)),
  )
  return () => Effect.runPromise(Scope.close(scope, Exit.void))
}

describe("migration runners on one database", () => {
  const database = `migration_lock_${process.pid}_${Date.now()}`
  const url = Object.assign(new URL(adminUrl), { pathname: `/${database}` }).toString()
  let lines: string[] = []
  const logged = (fragment: string) => lines.filter((line) => line.includes(fragment))

  beforeEach(async () => {
    await withClient(adminUrl, (sql) => sql.unsafe(`CREATE DATABASE ${database}`))
    vi.stubEnv("DATABASE_URL", url)
    lines = []
    const record = (...args: unknown[]) => void lines.push(args.join(" "))
    vi.spyOn(console, "log").mockImplementation(record)
    vi.spyOn(console, "warn").mockImplementation(record)
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    await withClient(adminUrl, (sql) => sql.unsafe(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`))
  })

  const migrationsTable = () =>
    withClient(url, (sql) => sql<{ found: string | null }>`SELECT to_regclass('_migrations')::text AS found`)

  const advisoryLocks = () =>
    withClient(
      url,
      (sql) => sql<{ held: number }>`SELECT count(*)::int AS held FROM pg_locks
        WHERE locktype = 'advisory' AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
    )

  it("applies each migration once when two start together", async () => {
    const release = await holdLock(url)
    const runners = [ManagedRuntime.make(DbLive), ManagedRuntime.make(DbLive)]
    try {
      const started = Promise.all(runners.map((runner) => runner.runPromise(Effect.void)))
      started.catch(() => {}) // awaited below; a failure before then must not be unhandled
      await vi.waitFor(() => expect(logged(WAITING)).toHaveLength(2), { timeout: 20_000 })
      expect((await migrationsTable())[0]!.found).toBeNull()

      await release()
      await started

      const applied = logged("[migrations]").filter((line) => line.endsWith(" applied"))
      const rows = await withClient(url, (sql) => sql<{ id: number }>`SELECT id FROM _migrations`)
      expect(rows.length).toBeGreaterThan(0)
      expect(applied).toHaveLength(rows.length)
      expect(new Set(applied).size).toBe(rows.length)
      // The runners' pools are still open: the lock is gone all the same.
      await vi.waitFor(async () => expect((await advisoryLocks())[0]!.held).toBe(0), { timeout: 20_000 })
    } finally {
      await release()
      await Promise.all(runners.map((runner) => runner.dispose()))
    }
  })

  it("retries past its deadline and migrates once the lock is free", async () => {
    const release = await holdLock(url)
    const runner = ManagedRuntime.make(
      makeLockedMigratorLive(Duration.seconds(2)).pipe(Layer.provide(PgClient.layer({ url: Redacted.make(url) }))),
    )
    try {
      const started = runner.runPromise(Effect.void)
      started.catch(() => {}) // awaited below; a failure before then must not be unhandled
      await vi.waitFor(() => expect(logged("retrying").length).toBeGreaterThan(0), { timeout: 20_000 })

      await release()
      await started

      expect((await migrationsTable())[0]!.found).toBe("_migrations")
    } finally {
      await release()
      await runner.dispose()
    }
  })

  it("does not retry a failed migration, and lets go of the lock", async () => {
    // A `_migrations` of the wrong shape: the runner's first read of it fails.
    await withClient(url, (sql) => sql`CREATE TABLE _migrations (unexpected INTEGER)`)
    const runner = ManagedRuntime.make(DbLive)
    try {
      await expect(runner.runPromise(Effect.void)).rejects.toThrow()
      expect(logged("advisory lock acquired")).toHaveLength(1)
      expect(logged("retrying")).toHaveLength(0)
      await vi.waitFor(async () => expect((await advisoryLocks())[0]!.held).toBe(0), { timeout: 20_000 })
    } finally {
      await runner.dispose()
    }
  })
})
