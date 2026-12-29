// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from "vitest"

vi.mock("~/runtime.server", async () => {
  const { testRunEffect } = await import("~/test/test-runtime")
  return { runEffect: testRunEffect }
})

import { Effect } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { action } from "./api.invitations.route"
import { ApiKeyRepo } from "~/shared/governance/ApiKeyRepo.server"
import { seedTestDb, truncateAll } from "~/test/test-runtime"
import { callAction, expectData } from "~/test/route-utils"

/** Two apps with one role each, one entitlement on the first, an admin key and an invitee. */
const seed = () =>
  seedTestDb(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name, email) VALUES
                 ('p-admin', 'user', 'admin', 'Admin', 'admin@example.com'),
                 ('p-alice', 'user', 'alice', 'Alice', 'alice@example.com')`
      yield* sql`INSERT INTO applications (id, slug, display_name, access_mode) VALUES
                 ('app-wiki', 'wiki', 'Wiki', 'request'),
                 ('app-tracker', 'tracker', 'Tracker', 'request')`
      yield* sql`INSERT INTO roles (id, application_id, slug, display_name) VALUES
                 ('role-editor', 'app-wiki', 'editor', 'Editor'),
                 ('role-viewer', 'app-tracker', 'viewer', 'Viewer')`
      yield* sql`INSERT INTO entitlements (id, application_id, slug, display_name) VALUES
                 ('ent-edit', 'app-wiki', 'edit', 'Edit')`
      const keys = yield* ApiKeyRepo
      const { rawKey } = yield* keys.create({
        principalId: "p-admin",
        name: "invite-key",
        scopes: ["invitations:create"],
      })
      return rawKey
    }),
  )

const post = (rawKey: string, body: unknown) =>
  new Request("http://localhost/api/invitations", {
    method: "POST",
    headers: { Authorization: `Bearer ${rawKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })

const itemsOf = (invitationId: string) =>
  seedTestDb(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return yield* sql<{
        applicationId: string
        roleId: string | null
        entitlementId: string | null
      }>`SELECT application_id, role_id, entitlement_id FROM access_invitation_items
         WHERE invitation_id = ${invitationId} ORDER BY position`
    }) as Effect.Effect<Array<{ applicationId: string; roleId: string | null; entitlementId: string | null }>>,
  )

beforeEach(async () => {
  await truncateAll()
})

describe("POST /api/invitations", () => {
  it("creates one invitation from items[] across applications", async () => {
    const rawKey = await seed()
    const res = expectData<Response>(
      await callAction(action, {
        request: post(rawKey, {
          invitedPrincipalId: "p-alice",
          items: [
            { applicationId: "app-wiki", roleId: "role-editor" },
            { applicationId: "app-wiki", entitlementId: "ent-edit" },
            { applicationId: "app-tracker", roleId: "role-viewer" },
          ],
        }),
      }),
    )
    expect(res.status).toBe(200)
    const invitation = (await res.json()) as { id: string }
    const items = await itemsOf(invitation.id)
    expect(items).toHaveLength(3)
    expect(items.map((i) => i.applicationId)).toEqual(["app-wiki", "app-wiki", "app-tracker"])
  })

  it("still accepts the legacy single-target body", async () => {
    const rawKey = await seed()
    const res = expectData<Response>(
      await callAction(action, {
        request: post(rawKey, { applicationId: "app-wiki", roleId: "role-editor", invitedPrincipalId: "p-alice" }),
      }),
    )
    expect(res.status).toBe(200)
    const invitation = (await res.json()) as { id: string }
    expect(await itemsOf(invitation.id)).toEqual([
      { applicationId: "app-wiki", roleId: "role-editor", entitlementId: null },
    ])
  })

  it("rejects a role that belongs to another application", async () => {
    const rawKey = await seed()
    const res = expectData<Response>(
      await callAction(action, {
        request: post(rawKey, {
          invitedPrincipalId: "p-alice",
          items: [{ applicationId: "app-wiki", roleId: "role-viewer" }],
        }),
      }),
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: "items_invalid" })
  })

  it("rejects an empty items list and a missing invitee", async () => {
    const rawKey = await seed()
    const empty = expectData<Response>(
      await callAction(action, { request: post(rawKey, { invitedPrincipalId: "p-alice", items: [] }) }),
    )
    expect(empty.status).toBe(400)
    expect(await empty.json()).toEqual({ error: "items_required" })

    const noInvitee = expectData<Response>(
      await callAction(action, {
        request: post(rawKey, { items: [{ applicationId: "app-wiki", roleId: "role-editor" }] }),
      }),
    )
    expect(noInvitee.status).toBe(400)
  })
})
