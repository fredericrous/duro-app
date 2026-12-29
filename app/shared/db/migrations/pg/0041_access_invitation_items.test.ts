// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { Effect, ManagedRuntime } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { makeTestDbLayer } from "~/shared/db/client.server"
import m0041 from "./0041_access_invitation_items"

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const runtime = ManagedRuntime.make(makeTestDbLayer())

const run = <A>(effect: Effect.Effect<A, unknown, SqlClient.SqlClient>) =>
  runtime.runPromise(effect as Effect.Effect<A, never, never>)

beforeAll(async () => {
  await run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name)
                 VALUES ('p-alice', 'user', 'alice', 'Alice'), ('p-admin', 'user', 'admin', 'Admin')`
      yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
                 VALUES ('app-1', 'app-1', 'App 1', 'invite_only', 'p-admin')`
      yield* sql`INSERT INTO roles (id, application_id, slug, display_name) VALUES ('role-1', 'app-1', 'viewer', 'Viewer')`
      yield* sql`INSERT INTO grants (id, principal_id, role_id, granted_by) VALUES ('g-1', 'p-alice', 'role-1', 'p-admin')`
      // A legacy invitation: written before the items table, so it has none.
      yield* sql`INSERT INTO access_invitations (id, application_id, role_id, invited_principal_id, invited_by, status, grant_id)
                 VALUES ('inv-legacy', 'app-1', 'role-1', 'p-alice', 'p-admin', 'accepted', 'g-1')`
      yield* m0041
    }),
  )
})

afterAll(async () => {
  await runtime.dispose()
})

const itemsOfLegacy = () =>
  run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return yield* sql`SELECT application_id, role_id, entitlement_id, grant_id FROM access_invitation_items WHERE invitation_id = 'inv-legacy'`
    }),
  )

describe("migration 0041", () => {
  it("turns a legacy invitation into one item carrying its grant", async () => {
    const items = await itemsOfLegacy()
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ applicationId: "app-1", roleId: "role-1", entitlementId: null, grantId: "g-1" })
  })

  it("is safe to run again", async () => {
    await run(m0041)
    expect(await itemsOfLegacy()).toHaveLength(1)
  })
})
