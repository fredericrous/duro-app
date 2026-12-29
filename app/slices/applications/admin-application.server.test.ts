// @vitest-environment node
import { describe, expect } from "vitest"
import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { makeTestDbLayer } from "~/shared/db/client.server"
import { handleAdminApplicationMutation, type AdminApplicationMutation } from "./admin-application.server"
import { ApplicationRepoLive } from "~/shared/governance/ApplicationRepo.server"
import { RbacRepoLive } from "~/shared/governance/RbacRepo.server"
import { AuditService, AuditServiceLive, AuditError } from "~/shared/governance/AuditService.server"
import type { Principal } from "~/shared/governance/types"

const actor = { id: "p-actor" } as Principal
const appId = "app-1"

const TestLayer = Layer.mergeAll(ApplicationRepoLive, RbacRepoLive, AuditServiceLive).pipe(
  Layer.provideMerge(makeTestDbLayer()),
)

// The dispatcher's type lists every service any intent may need; the intents
// under test only touch the layers in TestLayer.
const run = (mutation: AdminApplicationMutation) =>
  handleAdminApplicationMutation(appId, actor, mutation) as Effect.Effect<unknown, unknown, never>

const FailingAudit = Layer.succeed(AuditService, {
  emit: () => Effect.fail(new AuditError({ message: "audit down" })),
  query: () => Effect.succeed([]),
  subscribe: () => Effect.succeed(() => {}),
})

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`TRUNCATE audit_events, resources, entitlements, roles, applications, principals RESTART IDENTITY CASCADE`
  yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name, email)
             VALUES ('p-actor', 'user', 'actor', 'Actor', 'a@x'), ('p-owner', 'user', 'owner', 'Owner', 'o@x')`
  yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id, enabled)
             VALUES (${appId}, 'app-1', 'App 1', 'request', 'p-owner', true)`
})

const events = (eventType: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return yield* sql<{
      actorId: string
      targetType: string
      targetId: string
      applicationId: string
      metadata: Record<string, unknown>
    }>`SELECT actor_id, target_type, target_id, application_id, metadata FROM audit_events WHERE event_type = ${eventType}`
  })

const createCases: ReadonlyArray<{
  name: string
  eventType: string
  mutation: AdminApplicationMutation
  table: string
  targetType: string
}> = [
  {
    name: "createRole",
    eventType: "role.created",
    mutation: { intent: "createRole", slug: "editor", displayName: "Editor", description: undefined },
    table: "roles",
    targetType: "role",
  },
  {
    name: "createEntitlement",
    eventType: "entitlement.created",
    mutation: { intent: "createEntitlement", slug: "edit", displayName: "Edit", description: undefined },
    table: "entitlements",
    targetType: "entitlement",
  },
  {
    name: "createResource",
    eventType: "resource.created",
    mutation: {
      intent: "createResource",
      resourceType: "repo",
      displayName: "Repo",
      externalId: undefined,
      path: undefined,
    },
    table: "resources",
    targetType: "resource",
  },
]

describe("handleAdminApplicationMutation audit", () => {
  for (const c of createCases) {
    it.layer(TestLayer)(`${c.name} persists ${c.eventType} with its write`, (it) => {
      it.effect("emits the event", () =>
        Effect.gen(function* () {
          yield* seed
          yield* run(c.mutation)
          const sql = yield* SqlClient.SqlClient
          const created = yield* sql<{ id: string }>`SELECT id FROM ${sql(c.table)} WHERE application_id = ${appId}`
          expect(created).toHaveLength(1)
          const rows = yield* events(c.eventType)
          expect(rows).toHaveLength(1)
          expect(rows[0]).toMatchObject({
            actorId: "p-actor",
            targetType: c.targetType,
            targetId: created[0]!.id,
            applicationId: appId,
          })
        }),
      )

      it.effect("rolls the write back when the audit emit fails", () =>
        Effect.gen(function* () {
          yield* seed
          const exit = yield* Effect.exit(run(c.mutation).pipe(Effect.provide(FailingAudit)))
          expect(exit._tag).toBe("Failure")
          const sql = yield* SqlClient.SqlClient
          const created = yield* sql`SELECT id FROM ${sql(c.table)} WHERE application_id = ${appId}`
          expect(created).toHaveLength(0)
        }),
      )
    })
  }

  describe("updateSettings", () => {
    const mutation: AdminApplicationMutation = {
      intent: "updateSettings",
      accessMode: "open",
      enabled: "false",
      ownerId: undefined,
    }

    it.layer(TestLayer)("updateSettings", (it) => {
      it.effect("emits application.settings_updated with before and after", () =>
        Effect.gen(function* () {
          yield* seed
          yield* run(mutation)
          const rows = yield* events("application.settings_updated")
          expect(rows).toHaveLength(1)
          expect(rows[0]).toMatchObject({
            actorId: "p-actor",
            targetType: "application",
            targetId: appId,
            metadata: {
              before: { accessMode: "request", enabled: true },
              after: { accessMode: "open", enabled: false },
            },
          })
        }),
      )

      it.effect("fails with ApplicationNotFound and writes nothing for a missing application", () =>
        Effect.gen(function* () {
          yield* seed
          const sql = yield* SqlClient.SqlClient
          yield* sql`DELETE FROM applications WHERE id = ${appId}`
          const refusal = yield* Effect.flip(run(mutation))
          expect(refusal).toMatchObject({ _tag: "ApplicationNotFound", applicationId: appId })
          expect(yield* events("application.settings_updated")).toHaveLength(0)
          expect(yield* sql`SELECT id FROM applications`).toHaveLength(0)
        }),
      )

      it.effect("rolls the update back when the audit emit fails", () =>
        Effect.gen(function* () {
          yield* seed
          const exit = yield* Effect.exit(run(mutation).pipe(Effect.provide(FailingAudit)))
          expect(exit._tag).toBe("Failure")
          const sql = yield* SqlClient.SqlClient
          const rows = yield* sql<{ accessMode: string; enabled: boolean }>`
            SELECT access_mode, enabled FROM applications WHERE id = ${appId}`
          expect(rows[0]).toMatchObject({ accessMode: "request", enabled: true })
        }),
      )
    })
  })
})
