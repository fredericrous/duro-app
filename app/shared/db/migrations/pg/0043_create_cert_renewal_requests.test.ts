// @vitest-environment node
import { afterAll, describe, expect, it, vi } from "vitest"
import { Effect, Exit, ManagedRuntime } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { makeTestDbLayer } from "~/shared/db/client.server"
import m0043 from "./0043_create_cert_renewal_requests"

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const runtime = ManagedRuntime.make(makeTestDbLayer())

afterAll(async () => {
  await runtime.dispose()
})

const insert = (id: string, state: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`INSERT INTO cert_renewal_requests
                 (id, predecessor_serial, user_id, user_code, collect_secret_hash, created_at, expires_at, state)
               VALUES (${id}, 'aa:bb', 'alice', 'BCDFGH', 'hash', NOW(), NOW(), ${state})`
  })

describe("migration 0043", () => {
  it("is safe to run again", async () => {
    await expect(runtime.runPromise(m0043)).resolves.toBeUndefined()
  })

  it("allows one live request per predecessor, and any number of finished ones", async () => {
    await runtime.runPromise(insert("r1", "collected"))
    await runtime.runPromise(insert("r2", "expired"))
    await runtime.runPromise(insert("r3", "pending"))

    const second = await runtime.runPromiseExit(insert("r4", "approved"))

    expect(Exit.isFailure(second)).toBe(true)
  })
})
