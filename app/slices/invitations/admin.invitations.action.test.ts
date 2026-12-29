// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from "vitest"

vi.mock("~/runtime.server", async () => {
  const { testRunEffect } = await import("~/test/test-runtime")
  return { runEffect: testRunEffect }
})
vi.mock("~/shared/admin-guard.server", () => ({
  requireAdmin: vi.fn(),
  requireAdminAction: vi.fn().mockResolvedValue({ sub: "admin-sub" }),
}))
vi.mock("~/shared/auth.server", () => ({
  getAuth: vi.fn().mockResolvedValue({ user: "admin", sub: "admin-sub", groups: ["lldap_admin"] }),
}))

import { Effect } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { action } from "./admin.invitations.route"
import { seedTestDb, truncateAll } from "~/test/test-runtime"
import { callAction, expectData } from "~/test/route-utils"

/** The real action and the real validation, against a seeded database: no mocked runEffect. */
const seed = () =>
  seedTestDb(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name, email) VALUES
                 ('p-admin', 'user', 'admin-sub', 'Admin', 'admin@example.com'),
                 ('p-alice', 'user', 'alice', 'Alice', 'alice@example.com')`
      yield* sql`INSERT INTO applications (id, slug, display_name, access_mode) VALUES
                 ('app-wiki', 'wiki', 'Wiki', 'request'),
                 ('app-tracker', 'tracker', 'Tracker', 'request')`
      yield* sql`INSERT INTO roles (id, application_id, slug, display_name) VALUES
                 ('role-editor', 'app-wiki', 'editor', 'Editor'),
                 ('role-viewer', 'app-tracker', 'viewer', 'Viewer')`
    }),
  )

const createForm = (fields: Record<string, string | string[]>): FormData => {
  const form = new FormData()
  form.append("intent", "createInvitation")
  for (const [name, value] of Object.entries(fields)) {
    for (const each of Array.isArray(value) ? value : [value]) form.append(name, each)
  }
  return form
}

const itemCount = () =>
  seedTestDb(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* sql<{ n: number }>`SELECT count(*)::int AS n FROM access_invitation_items`
      return rows[0].n
    }) as Effect.Effect<number>,
  )

beforeEach(async () => {
  await truncateAll()
  await seed()
})

describe("/admin/invitations action: real item validation", () => {
  it("reports items_required for an empty submit, before the missing person", async () => {
    const answer = await callAction(action, { formData: createForm({}) })
    expect(expectData<{ error?: string }>(answer)).toEqual({ error: "items_required" })
  })

  it("rejects a role that belongs to another application", async () => {
    const answer = await callAction(action, {
      formData: createForm({ invitedPrincipalId: "p-alice", item: "app-wiki|role|role-viewer" }),
    })
    expect(expectData<{ error?: string }>(answer)).toEqual({ error: "items_invalid" })
    expect(await itemCount()).toBe(0)
  })

  it("rejects a malformed item", async () => {
    const answer = await callAction(action, {
      formData: createForm({ invitedPrincipalId: "p-alice", item: "not-an-item" }),
    })
    expect(expectData<{ error?: string }>(answer)).toEqual({ error: "items_invalid" })
  })

  it("creates one invitation with every item across applications", async () => {
    const answer = await callAction(action, {
      formData: createForm({
        invitedPrincipalId: "p-alice",
        item: ["app-wiki|role|role-editor", "app-tracker|role|role-viewer", "app-wiki|role|role-editor"],
      }),
    })
    expect(expectData<{ success?: string }>(answer)).toEqual({ success: "created" })
    expect(await itemCount()).toBe(2)
  })
})
