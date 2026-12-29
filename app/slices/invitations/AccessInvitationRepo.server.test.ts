// @vitest-environment node
import { describe, expect } from "vitest"
import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { makeTestDbLayer } from "~/shared/db/client.server"
import { AccessInvitationRepo, AccessInvitationRepoLive } from "./AccessInvitationRepo.server"

const TestLayer = AccessInvitationRepoLive.pipe(Layer.provideMerge(makeTestDbLayer()))

describe("AccessInvitationRepo items", () => {
  it.layer(TestLayer)("create", (it) => {
    it.effect("stores the items in order and fills the legacy columns from the first", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name)
                   VALUES ('p-a', 'user', 'a', 'A'), ('p-b', 'user', 'b', 'B')`
        yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
                   VALUES ('app-1', 'one', 'One', 'invite_only', 'p-b'), ('app-2', 'two', 'Two', 'invite_only', 'p-b')`
        yield* sql`INSERT INTO roles (id, application_id, slug, display_name)
                   VALUES ('r-1', 'app-1', 'viewer', 'Viewer'), ('r-2', 'app-2', 'viewer', 'Viewer')`
        const repo = yield* AccessInvitationRepo
        const inv = yield* repo.create({
          items: [
            { applicationId: "app-1", roleId: "r-1" },
            { applicationId: "app-2", roleId: "r-2" },
          ],
          invitedPrincipalId: "p-a",
          invitedBy: "p-b",
        })
        expect(inv.applicationId).toBe("app-1")
        expect(inv.roleId).toBe("r-1")
        const items = yield* repo.listItems(inv.id)
        expect(items.map((i) => i.roleId)).toEqual(["r-1", "r-2"])
      }),
    )

    it.effect("rejects zero items and more than 20", () =>
      Effect.gen(function* () {
        const repo = yield* AccessInvitationRepo
        const none = yield* Effect.exit(repo.create({ items: [], invitedPrincipalId: "p-a", invitedBy: "p-b" }))
        expect(none._tag).toBe("Failure")
        const many = yield* Effect.exit(
          repo.create({
            items: Array.from({ length: 21 }, () => ({ applicationId: "app-1", roleId: "r-1" })),
            invitedPrincipalId: "p-a",
            invitedBy: "p-b",
          }),
        )
        expect(many._tag).toBe("Failure")
      }),
    )
  })
})
