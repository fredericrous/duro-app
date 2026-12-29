// @vitest-environment node
import { describe, expect } from "vitest"
import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { makeTestDbLayer } from "~/shared/db/client.server"
import { PrincipalRepo, PrincipalRepoLive } from "./PrincipalRepo.server"

const TestLayer = PrincipalRepoLive.pipe(Layer.provideMerge(makeTestDbLayer()))

describe("PrincipalRepo", () => {
  it.layer(TestLayer)("PrincipalRepo", (it) => {
    it.effect("ensureUser creates a new user and returns it with correct fields", () =>
      Effect.gen(function* () {
        const repo = yield* PrincipalRepo
        const principal = yield* repo.ensureUser("ext-1", "Alice", "alice@example.com")

        expect(principal.principalType).toBe("user")
        expect(principal.externalId).toBe("ext-1")
        expect(principal.displayName).toBe("Alice")
        expect(principal.email).toBe("alice@example.com")
        expect(principal.id).toBeDefined()
        expect(principal.enabled).toBe(true)
        expect(principal.createdAt).toBeDefined()
        expect(principal.updatedAt).toBeDefined()
      }),
    )

    it.effect("ensureUser is idempotent — same externalId returns same id with updated fields", () =>
      Effect.gen(function* () {
        const repo = yield* PrincipalRepo
        const first = yield* repo.ensureUser("ext-idem", "Bob", "bob@example.com")
        const second = yield* repo.ensureUser("ext-idem", "Robert", "robert@example.com")

        expect(second.id).toBe(first.id)
        expect(second.displayName).toBe("Robert")
        expect(second.email).toBe("robert@example.com")
      }),
    )

    it.effect("findByExternalId returns null for non-existent user", () =>
      Effect.gen(function* () {
        const repo = yield* PrincipalRepo
        const result = yield* repo.findByExternalId("does-not-exist")

        expect(result).toBeNull()
      }),
    )

    it.effect("findByExternalId returns the correct principal after ensureUser", () =>
      Effect.gen(function* () {
        const repo = yield* PrincipalRepo
        const created = yield* repo.ensureUser("ext-find", "Charlie", "charlie@example.com")
        const found = yield* repo.findByExternalId("ext-find")

        expect(found).not.toBeNull()
        expect(found!.id).toBe(created.id)
        expect(found!.displayName).toBe("Charlie")
        expect(found!.email).toBe("charlie@example.com")
      }),
    )

    it.effect("createGroup creates a group principal", () =>
      Effect.gen(function* () {
        const repo = yield* PrincipalRepo
        const group = yield* repo.createGroup("Admins", "group-ext-1")

        expect(group.principalType).toBe("group")
        expect(group.displayName).toBe("Admins")
        expect(group.externalId).toBe("group-ext-1")
        expect(group.id).toBeDefined()
        expect(group.enabled).toBe(true)
      }),
    )

    it.effect("addMembership + listGroupsFor — returns the group for a member", () =>
      Effect.gen(function* () {
        const repo = yield* PrincipalRepo
        const user = yield* repo.ensureUser("ext-member-1", "Dana", "dana@example.com")
        const group = yield* repo.createGroup("Engineers")

        yield* repo.addMembership(group.id, user.id)
        const groups = yield* repo.listGroupsFor(user.id)

        expect(groups).toHaveLength(1)
        expect(groups[0].id).toBe(group.id)
        expect(groups[0].displayName).toBe("Engineers")
      }),
    )

    it.effect("addMembership + listMembers — returns the user in the group", () =>
      Effect.gen(function* () {
        const repo = yield* PrincipalRepo
        const user = yield* repo.ensureUser("ext-member-2", "Eve", "eve@example.com")
        const group = yield* repo.createGroup("Designers")

        yield* repo.addMembership(group.id, user.id)
        const members = yield* repo.listMembers(group.id)

        expect(members).toHaveLength(1)
        expect(members[0].id).toBe(user.id)
        expect(members[0].displayName).toBe("Eve")
      }),
    )

    it.effect("removeMembership — after removing, listGroupsFor returns empty", () =>
      Effect.gen(function* () {
        const repo = yield* PrincipalRepo
        const user = yield* repo.ensureUser("ext-member-3", "Frank", "frank@example.com")
        const group = yield* repo.createGroup("Testers")

        yield* repo.addMembership(group.id, user.id)
        yield* repo.removeMembership(group.id, user.id)
        const groups = yield* repo.listGroupsFor(user.id)

        expect(groups).toHaveLength(0)
      }),
    )

    it.effect("disable — after disabling, findById returns principal with enabled = false", () =>
      Effect.gen(function* () {
        const repo = yield* PrincipalRepo
        const user = yield* repo.ensureUser("ext-disable", "Grace", "grace@example.com")

        expect(user.enabled).toBe(true)

        yield* repo.disable(user.id)
        const found = yield* repo.findById(user.id)

        expect(found).not.toBeNull()
        expect(found!.enabled).toBe(false)
      }),
    )

    it.effect("list — returns all created principals", () =>
      Effect.gen(function* () {
        const repo = yield* PrincipalRepo
        const user1 = yield* repo.ensureUser("ext-list-1", "Hank", "hank@example.com")
        const user2 = yield* repo.ensureUser("ext-list-2", "Ivy", "ivy@example.com")
        const group = yield* repo.createGroup("AllStaff")

        const all = yield* repo.list()

        const ids = all.map((p) => p.id)
        expect(ids).toContain(user1.id)
        expect(ids).toContain(user2.id)
        expect(ids).toContain(group.id)
      }),
    )
  })
})

describe("PrincipalRepo membership provisioning", () => {
  it.layer(TestLayer)("PrincipalRepo membership", (it) => {
    it.effect("enqueues a job per active group grant on add and on remove, and nothing for a missing membership", () =>
      Effect.gen(function* () {
        const repo = yield* PrincipalRepo
        const sql = yield* SqlClient.SqlClient
        const admin = yield* repo.ensureUser("admin-sub", "Admin", "admin@example.com")
        const alice = yield* repo.ensureUser("alice-sub", "Alice", "alice@example.com")
        const group = yield* repo.createGroup("Media")
        yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
                   VALUES ('app-1', 'sonarr', 'Sonarr', 'request', ${admin.id})`
        yield* sql`INSERT INTO roles (id, application_id, slug, display_name) VALUES ('role-1', 'app-1', 'viewer', 'Viewer')`
        yield* sql`INSERT INTO grants (id, principal_id, role_id, granted_by) VALUES ('g-1', ${group.id}, 'role-1', ${admin.id})`
        yield* sql`INSERT INTO connected_systems (id, application_id, connector_type, config, status, plugin_slug, plugin_version)
                   VALUES ('cs-1', 'app-1', 'plugin', '{}'::jsonb, 'active', 'lldap-group-membership', '1.0.0')`
        const jobs = () =>
          sql<{ operation: string; memberPrincipalId: string }>`
            SELECT operation, member_principal_id FROM provisioning_jobs ORDER BY created_at, operation`

        yield* repo.addMembership(group.id, alice.id)
        yield* repo.addMembership(group.id, alice.id)
        expect(yield* jobs()).toEqual([{ operation: "provision", memberPrincipalId: alice.id }])

        yield* repo.removeMembership(group.id, alice.id)
        yield* repo.removeMembership(group.id, alice.id)
        expect(yield* jobs()).toEqual([
          { operation: "provision", memberPrincipalId: alice.id },
          { operation: "deprovision", memberPrincipalId: alice.id },
        ])
      }),
    )
  })

  it.layer(TestLayer)("PrincipalRepo membership rollback", (it) => {
    it.effect("rolls the membership change back when the enqueue fails", () =>
      Effect.gen(function* () {
        const repo = yield* PrincipalRepo
        const sql = yield* SqlClient.SqlClient
        const admin = yield* repo.ensureUser("admin-sub", "Admin", "admin@example.com")
        const alice = yield* repo.ensureUser("alice-sub", "Alice", "alice@example.com")
        const group = yield* repo.createGroup("Media")
        yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
                   VALUES ('app-1', 'sonarr', 'Sonarr', 'request', ${admin.id})`
        yield* sql`INSERT INTO roles (id, application_id, slug, display_name) VALUES ('role-1', 'app-1', 'viewer', 'Viewer')`
        yield* sql`INSERT INTO grants (id, principal_id, role_id, granted_by) VALUES ('g-1', ${group.id}, 'role-1', ${admin.id})`
        yield* sql`INSERT INTO connected_systems (id, application_id, connector_type, config, status, plugin_slug, plugin_version)
                   VALUES ('cs-1', 'app-1', 'plugin', '{}'::jsonb, 'active', 'lldap-group-membership', '1.0.0')`
        yield* sql`CREATE FUNCTION refuse_job() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'enqueue refused'; END; $$ LANGUAGE plpgsql`
        yield* sql`CREATE TRIGGER refuse_job BEFORE INSERT ON provisioning_jobs FOR EACH ROW EXECUTE FUNCTION refuse_job()`

        const added = yield* Effect.either(repo.addMembership(group.id, alice.id))
        const afterAdd = yield* sql`SELECT 1 FROM group_memberships WHERE group_id = ${group.id}`

        expect(added._tag).toBe("Left")
        expect(afterAdd).toHaveLength(0)

        yield* sql`DROP TRIGGER refuse_job ON provisioning_jobs`
        yield* repo.addMembership(group.id, alice.id)
        yield* sql`CREATE TRIGGER refuse_job BEFORE INSERT ON provisioning_jobs FOR EACH ROW EXECUTE FUNCTION refuse_job()`
        const removed = yield* Effect.either(repo.removeMembership(group.id, alice.id))
        const afterRemove = yield* sql`SELECT 1 FROM group_memberships WHERE group_id = ${group.id}`

        expect(removed._tag).toBe("Left")
        expect(afterRemove).toHaveLength(1)
      }),
    )
  })
})
