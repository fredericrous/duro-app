// @vitest-environment node
import { describe, expect } from "vitest"
import { it } from "@effect/vitest"
import { Effect, Layer, Schedule } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { makeTestDbLayer } from "~/shared/db/client.server"
import {
  acceptInvitation,
  declineInvitation,
  cancelInvitation,
  notifyInviteeOfInvitation,
} from "./access-invitation.server"
import { AccessInvitationRepo, AccessInvitationRepoLive } from "./AccessInvitationRepo.server"
import { GrantRepo, GrantRepoError, GrantRepoLive } from "~/shared/governance/GrantRepo.server"
import { PrincipalRepoLive } from "~/shared/governance/PrincipalRepo.server"
import { ApplicationRepoLive } from "~/shared/governance/ApplicationRepo.server"
import { AuditService } from "~/shared/governance/AuditService.server"
import { DiscordNotifier } from "~/shared/services/DiscordNotifier.server"
import { EmailService } from "~/shared/services/EmailService.server"
import { ProvisioningService, ProvisioningError } from "~/shared/governance/ProvisioningService.server"
import { PluginHost } from "~/shared/plugins/PluginHost.server"

const MockAudit = Layer.succeed(AuditService, { emit: () => Effect.void, query: () => Effect.succeed([]) } as any)
const MockDiscord = Layer.succeed(DiscordNotifier, { notify: () => Effect.void })
const MockProvisioning = Layer.succeed(ProvisioningService, {
  onGrantActivated: () => Effect.succeed([] as string[]),
  onGrantRevoked: () => Effect.succeed([] as string[]),
  processNextPending: () => Effect.void,
  processJob: () => Effect.void,
} as any)
const MockPluginHost = Layer.succeed(PluginHost, {
  runProvision: () => Effect.void,
  runDeprovision: () => Effect.void,
} as any)

const emailCalls: Array<{ to: string; subject: string }> = []
const CapturingEmail = Layer.succeed(EmailService, {
  sendInviteEmail: () => Effect.succeed(""),
  sendCertRenewalEmail: () => Effect.void,
  sendRecoveryNotificationEmail: () => Effect.void,
  sendNotificationEmail: (to: string, subject: string) => Effect.sync(() => void emailCalls.push({ to, subject })),
})

const TestLayer = Layer.mergeAll(
  AccessInvitationRepoLive,
  GrantRepoLive,
  PrincipalRepoLive,
  ApplicationRepoLive,
  MockAudit,
  MockDiscord,
  MockProvisioning,
  MockPluginHost,
  CapturingEmail,
).pipe(Layer.provideMerge(makeTestDbLayer()))

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const inviteeId = "p-invitee"
  const adminId = "p-admin"
  yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name, email)
             VALUES (${inviteeId}, 'user', 'invitee', 'Invitee', 'invitee@example.com')`
  yield* sql`INSERT INTO principals (id, principal_type, external_id, display_name, email)
             VALUES (${adminId}, 'user', 'admin', 'Admin', 'admin@example.com')`
  const appId = "app-inv-test"
  yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
             VALUES (${appId}, 'inv-app', 'Invite App', 'invite_only', ${adminId})`
  const roleId = "role-inv-viewer"
  yield* sql`INSERT INTO roles (id, application_id, slug, display_name)
             VALUES (${roleId}, ${appId}, 'viewer', 'Viewer')`
  return { inviteeId, adminId, appId, roleId }
})

const createInvitation = (input: {
  appId: string
  roleId: string
  inviteeId: string
  adminId: string
  expiresAt?: string
}) =>
  Effect.gen(function* () {
    const repo = yield* AccessInvitationRepo
    return yield* repo.create({
      items: [{ applicationId: input.appId, roleId: input.roleId }],
      invitedPrincipalId: input.inviteeId,
      invitedBy: input.adminId,
      expiresAt: input.expiresAt,
    })
  })

describe("acceptInvitation", () => {
  it.layer(TestLayer)("mints the grant and marks the invitation accepted", (it) => {
    it.effect("creates exactly one grant and links it", () =>
      Effect.gen(function* () {
        const ids = yield* seed
        const sql = yield* SqlClient.SqlClient
        const inv = yield* createInvitation(ids)

        const out = yield* acceptInvitation({ invitationId: inv.id, principalId: ids.inviteeId })
        expect(out.grantIds.length).toBe(1)
        expect(out.failedGrantIds).toEqual([])

        const rows = yield* sql`SELECT status, grant_id FROM access_invitations WHERE id = ${inv.id}`
        expect((rows[0] as any).status).toBe("accepted")
        expect((rows[0] as any).grantId).toBe(out.grantIds[0])

        const grants =
          yield* sql`SELECT id FROM grants WHERE principal_id = ${ids.inviteeId} AND role_id = ${ids.roleId}`
        expect(grants.length).toBe(1)
      }),
    )
  })

  it.layer(TestLayer)("is idempotent — a second accept does not create a second grant", (it) => {
    it.effect("second accept fails, one grant remains", () =>
      Effect.gen(function* () {
        const ids = yield* seed
        const sql = yield* SqlClient.SqlClient
        const inv = yield* createInvitation(ids)

        yield* acceptInvitation({ invitationId: inv.id, principalId: ids.inviteeId })
        const second = yield* Effect.exit(acceptInvitation({ invitationId: inv.id, principalId: ids.inviteeId }))
        expect(second._tag).toBe("Failure")

        const grants =
          yield* sql`SELECT id FROM grants WHERE principal_id = ${ids.inviteeId} AND role_id = ${ids.roleId}`
        expect(grants.length).toBe(1)
      }),
    )
  })

  it.layer(TestLayer)("rejects acceptance by a principal other than the invitee", (it) => {
    it.effect("fails with not_yours and grants nothing", () =>
      Effect.gen(function* () {
        const ids = yield* seed
        const sql = yield* SqlClient.SqlClient
        const inv = yield* createInvitation(ids)

        const exit = yield* Effect.exit(acceptInvitation({ invitationId: inv.id, principalId: ids.adminId }))
        expect(exit._tag).toBe("Failure")

        const rows = yield* sql`SELECT status FROM access_invitations WHERE id = ${inv.id}`
        expect((rows[0] as any).status).toBe("pending")
        const grants = yield* sql`SELECT id FROM grants WHERE principal_id = ${ids.adminId}`
        expect(grants.length).toBe(0)
      }),
    )
  })

  it.layer(TestLayer)("rejects and expires an invitation past its expiry", (it) => {
    it.effect("fails and marks the invitation expired", () =>
      Effect.gen(function* () {
        const ids = yield* seed
        const sql = yield* SqlClient.SqlClient
        const inv = yield* createInvitation({ ...ids, expiresAt: new Date(Date.now() - 60_000).toISOString() })

        const exit = yield* Effect.exit(acceptInvitation({ invitationId: inv.id, principalId: ids.inviteeId }))
        expect(exit._tag).toBe("Failure")

        const rows = yield* sql`SELECT status FROM access_invitations WHERE id = ${inv.id}`
        expect((rows[0] as any).status).toBe("expired")
        const grants = yield* sql`SELECT id FROM grants WHERE principal_id = ${ids.inviteeId}`
        expect(grants.length).toBe(0)
      }),
    )
  })
})

describe("declineInvitation / cancelInvitation", () => {
  it.layer(TestLayer)("declining marks it declined and grants nothing", (it) => {
    it.effect("status becomes declined", () =>
      Effect.gen(function* () {
        const ids = yield* seed
        const sql = yield* SqlClient.SqlClient
        const inv = yield* createInvitation(ids)

        yield* declineInvitation({ invitationId: inv.id, principalId: ids.inviteeId })

        const rows = yield* sql`SELECT status FROM access_invitations WHERE id = ${inv.id}`
        expect((rows[0] as any).status).toBe("declined")
        const grants = yield* sql`SELECT id FROM grants WHERE principal_id = ${ids.inviteeId}`
        expect(grants.length).toBe(0)
      }),
    )
  })

  it.layer(TestLayer)("a non-invitee cannot decline someone else's invitation", (it) => {
    it.effect("fails and leaves it pending", () =>
      Effect.gen(function* () {
        const ids = yield* seed
        const sql = yield* SqlClient.SqlClient
        const inv = yield* createInvitation(ids)

        const exit = yield* Effect.exit(declineInvitation({ invitationId: inv.id, principalId: ids.adminId }))
        expect(exit._tag).toBe("Failure")
        const rows = yield* sql`SELECT status FROM access_invitations WHERE id = ${inv.id}`
        expect((rows[0] as any).status).toBe("pending")
      }),
    )
  })

  it.layer(TestLayer)("admin cancel retracts a pending invitation", (it) => {
    it.effect("status leaves pending", () =>
      Effect.gen(function* () {
        const ids = yield* seed
        const sql = yield* SqlClient.SqlClient
        const inv = yield* createInvitation(ids)

        yield* cancelInvitation({ invitationId: inv.id, adminPrincipalId: ids.adminId })

        const rows = yield* sql`SELECT status FROM access_invitations WHERE id = ${inv.id}`
        expect((rows[0] as any).status).not.toBe("pending")
      }),
    )
  })
})

describe("markExpired", () => {
  it.layer(TestLayer)("bulk-expires only past-due pending invitations", (it) => {
    it.effect("expires the stale one, leaves the fresh one", () =>
      Effect.gen(function* () {
        const ids = yield* seed
        const sql = yield* SqlClient.SqlClient
        const stale = yield* createInvitation({ ...ids, expiresAt: new Date(Date.now() - 60_000).toISOString() })
        const fresh = yield* createInvitation({ ...ids, expiresAt: new Date(Date.now() + 3_600_000).toISOString() })

        const repo = yield* AccessInvitationRepo
        const n = yield* repo.markExpired()
        expect(n).toBe(1)

        const staleRow = yield* sql`SELECT status FROM access_invitations WHERE id = ${stale.id}`
        const freshRow = yield* sql`SELECT status FROM access_invitations WHERE id = ${fresh.id}`
        expect((staleRow[0] as any).status).toBe("expired")
        expect((freshRow[0] as any).status).toBe("pending")
      }),
    )
  })
})

describe("notifyInviteeOfInvitation", () => {
  it.layer(TestLayer)("emails the invited principal about the invitation", (it) => {
    it.effect("captures an email to the invitee with the app name", () =>
      Effect.gen(function* () {
        const ids = yield* seed
        emailCalls.length = 0
        yield* notifyInviteeOfInvitation({ invitedPrincipalId: ids.inviteeId, applicationIds: [ids.appId] })
        expect(emailCalls.length).toBe(1)
        expect(emailCalls[0].to).toBe("invitee@example.com")
        expect(emailCalls[0].subject).toContain("Invite App")
      }),
    )
  })

  it.layer(TestLayer)("is a silent no-op when the invitee has no email", (it) => {
    it.effect("sends nothing", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO principals (id, principal_type, display_name) VALUES ('p-noemail', 'user', 'No Email')`
        yield* sql`INSERT INTO principals (id, principal_type, display_name, email)
                   VALUES ('p-admin2', 'user', 'Admin2', 'admin2@x')`
        yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
                   VALUES ('app-noemail', 'a2', 'App2', 'invite_only', 'p-admin2')`
        emailCalls.length = 0
        yield* notifyInviteeOfInvitation({ invitedPrincipalId: "p-noemail", applicationIds: ["app-noemail"] })
        expect(emailCalls.length).toBe(0)
      }),
    )
  })
})

const seedThreeItems = Effect.gen(function* () {
  const ids = yield* seed
  const sql = yield* SqlClient.SqlClient
  yield* sql`INSERT INTO applications (id, slug, display_name, access_mode, owner_id)
             VALUES ('app-inv-b', 'inv-app-b', 'Second App', 'invite_only', ${ids.adminId})`
  yield* sql`INSERT INTO roles (id, application_id, slug, display_name)
             VALUES ('role-inv-editor', ${ids.appId}, 'editor', 'Editor'),
                    ('role-inv-b', 'app-inv-b', 'viewer', 'Viewer'),
                    ('role-fail', 'app-inv-b', 'broken', 'Broken')`
  return ids
})

const createThree = (ids: { appId: string; inviteeId: string; adminId: string }, lastRoleId: string) =>
  Effect.gen(function* () {
    const repo = yield* AccessInvitationRepo
    return yield* repo.create({
      items: [
        { applicationId: ids.appId, roleId: "role-inv-viewer" },
        { applicationId: ids.appId, roleId: "role-inv-editor" },
        { applicationId: "app-inv-b", roleId: lastRoleId },
      ],
      invitedPrincipalId: ids.inviteeId,
      invitedBy: ids.adminId,
    })
  })

describe("acceptInvitation with several items", () => {
  it.layer(TestLayer)("mints one grant per item", (it) => {
    it.effect("3 items give 3 grants, linked to their items", () =>
      Effect.gen(function* () {
        const ids = yield* seedThreeItems
        const sql = yield* SqlClient.SqlClient
        const inv = yield* createThree(ids, "role-inv-b")

        const out = yield* acceptInvitation({ invitationId: inv.id, principalId: ids.inviteeId })
        expect(out.grantIds.length).toBe(3)
        expect([...out.applicationIds].sort()).toEqual(["app-inv-b", ids.appId].sort())
        expect(out.failedGrantIds).toEqual([])

        const grants = yield* sql`SELECT id FROM grants WHERE principal_id = ${ids.inviteeId}`
        expect(grants.length).toBe(3)
        const items = yield* sql`SELECT grant_id FROM access_invitation_items WHERE invitation_id = ${inv.id}`
        expect(items.map((r: any) => r.grantId).sort()).toEqual([...out.grantIds].sort())

        const repo = yield* AccessInvitationRepo
        expect((yield* repo.listForApp("app-inv-b")).map((i) => i.id)).toEqual([inv.id])
        const enriched = (yield* repo.listAllEnriched())[0]
        expect(enriched.items.map((i) => i.targetLabel)).toEqual(["Viewer", "Editor", "Viewer"])
      }),
    )
  })

  it.layer(TestLayer)("an already-held grant", (it) => {
    it.effect("is skipped, not an error", () =>
      Effect.gen(function* () {
        const ids = yield* seedThreeItems
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO grants (principal_id, role_id, granted_by) VALUES (${ids.inviteeId}, 'role-inv-viewer', ${ids.adminId})`
        const inv = yield* createThree(ids, "role-inv-b")

        const out = yield* acceptInvitation({ invitationId: inv.id, principalId: ids.inviteeId })
        expect(out.grantIds.length).toBe(2)
      }),
    )
  })

  const FailingGrantRepo = Layer.effect(
    GrantRepo,
    Effect.gen(function* () {
      const real = yield* GrantRepo
      return {
        ...real,
        grantRole: (input: Parameters<typeof real.grantRole>[0]) =>
          input.roleId === "role-fail" ? Effect.fail(new GrantRepoError({ message: "boom" })) : real.grantRole(input),
      }
    }),
  ).pipe(Layer.provide(GrantRepoLive))

  const RollbackLayer = Layer.mergeAll(
    AccessInvitationRepoLive,
    FailingGrantRepo,
    MockAudit,
    MockDiscord,
    MockProvisioning,
    MockPluginHost,
  ).pipe(Layer.provideMerge(makeTestDbLayer()))

  it.layer(RollbackLayer)("is all or nothing", (it) => {
    it.effect("a failing grant rolls back every grant and leaves the invitation pending", () =>
      Effect.gen(function* () {
        const ids = yield* seedThreeItems
        const sql = yield* SqlClient.SqlClient
        const inv = yield* createThree(ids, "role-fail")

        const exit = yield* Effect.exit(acceptInvitation({ invitationId: inv.id, principalId: ids.inviteeId }))
        expect(exit._tag).toBe("Failure")

        const grants = yield* sql`SELECT id FROM grants WHERE principal_id = ${ids.inviteeId}`
        expect(grants.length).toBe(0)
        const rows = yield* sql`SELECT status FROM access_invitations WHERE id = ${inv.id}`
        expect((rows[0] as any).status).toBe("pending")
        const items = yield* sql`SELECT grant_id FROM access_invitation_items WHERE invitation_id = ${inv.id}`
        expect(items.every((r: any) => r.grantId === null)).toBe(true)
      }),
    )
  })

  const activationCalls: string[] = []
  const auditEvents: Array<{ eventType: string; applicationId?: string; metadata?: unknown }> = []
  const discordMessages: string[] = []
  const FlakyProvisioning = Layer.succeed(ProvisioningService, {
    // The first grant's enqueue fails on both its attempts; the others succeed.
    onGrantActivated: (grantId: string) => {
      activationCalls.push(grantId)
      return activationCalls.length <= 2
        ? Effect.fail(new ProvisioningError({ message: "enqueue failed" }))
        : Effect.succeed([] as string[])
    },
    onGrantRevoked: () => Effect.succeed([] as string[]),
    processNextPending: () => Effect.void,
    processJob: () => Effect.void,
  } as any)

  const RecordingAudit = Layer.succeed(AuditService, {
    emit: (event: { eventType: string; applicationId?: string; metadata?: unknown }) =>
      Effect.sync(() => void auditEvents.push(event)),
    query: () => Effect.succeed([]),
  } as any)
  const RecordingDiscord = Layer.succeed(DiscordNotifier, {
    notify: (message: string) => Effect.sync(() => void discordMessages.push(message)),
  })

  const FlakyLayer = Layer.mergeAll(
    AccessInvitationRepoLive,
    GrantRepoLive,
    RecordingAudit,
    RecordingDiscord,
    FlakyProvisioning,
    MockPluginHost,
  ).pipe(Layer.provideMerge(makeTestDbLayer()))

  // The retry schedule is injected: the suite's TestClock never ticks, so the default backoff would not elapse.
  const retryImmediately = { retrySchedule: Schedule.recurs(1) }

  it.layer(FlakyLayer)("an enqueue failure", (it) => {
    it.effect("is retried once, reported in failedGrantIds, audited and announced, and the accept still succeeds", () =>
      Effect.gen(function* () {
        const ids = yield* seedThreeItems
        const sql = yield* SqlClient.SqlClient
        const inv = yield* createThree(ids, "role-inv-b")

        const out = yield* acceptInvitation({ invitationId: inv.id, principalId: ids.inviteeId }, retryImmediately)
        expect(out.grantIds.length).toBe(3)
        expect(out.failedGrantIds).toEqual([out.grantIds[0]])
        expect(activationCalls.length).toBe(4)
        expect(activationCalls[0]).toBe(activationCalls[1])

        const failure = auditEvents.find((event) => event.eventType === "access_invitation.grant_activation_failed")
        expect(failure?.metadata).toMatchObject({ grantId: out.grantIds[0] })
        expect(discordMessages.some((message) => message.includes("1 grant(s)"))).toBe(true)

        const rows = yield* sql`SELECT status FROM access_invitations WHERE id = ${inv.id}`
        expect((rows[0] as any).status).toBe("accepted")
      }),
    )
  })

  const transientCalls: string[] = []
  const TransientProvisioning = Layer.succeed(ProvisioningService, {
    // The enqueue fails once, then succeeds: the retry recovers it.
    onGrantActivated: (grantId: string) => {
      transientCalls.push(grantId)
      return transientCalls.length === 1
        ? Effect.fail(new ProvisioningError({ message: "transient" }))
        : Effect.succeed([] as string[])
    },
    onGrantRevoked: () => Effect.succeed([] as string[]),
    processNextPending: () => Effect.void,
    processJob: () => Effect.void,
  } as any)
  const TransientLayer = Layer.mergeAll(
    AccessInvitationRepoLive,
    GrantRepoLive,
    MockAudit,
    MockDiscord,
    TransientProvisioning,
    MockPluginHost,
  ).pipe(Layer.provideMerge(makeTestDbLayer()))

  it.layer(TransientLayer)("a transient enqueue failure", (it) => {
    it.effect("is recovered by the retry and not reported", () =>
      Effect.gen(function* () {
        const ids = yield* seed
        const inv = yield* createInvitation({ ...ids })
        const out = yield* acceptInvitation({ invitationId: inv.id, principalId: ids.inviteeId }, retryImmediately)
        expect(out.failedGrantIds).toEqual([])
        expect(transientCalls.length).toBe(2)
        expect(transientCalls[0]).toBe(transientCalls[1])
      }),
    )
  })
})

describe("an invitation without items", () => {
  it.layer(TestLayer)("an older pod's legacy row", (it) => {
    it.effect("is accepted from its legacy role column", () =>
      Effect.gen(function* () {
        const ids = yield* seed
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO access_invitations (id, application_id, role_id, invited_principal_id, invited_by)
                   VALUES ('inv-legacy', ${ids.appId}, ${ids.roleId}, ${ids.inviteeId}, ${ids.adminId})`
        const out = yield* acceptInvitation({ invitationId: "inv-legacy", principalId: ids.inviteeId })
        expect(out.grantIds.length).toBe(1)
        expect(out.applicationIds).toEqual([ids.appId])
      }),
    )
  })
})

describe("duplicate items", () => {
  it.layer(TestLayer)("are rejected by the unique constraint", (it) => {
    it.effect("the same role twice fails and leaves no invitation behind", () =>
      Effect.gen(function* () {
        const ids = yield* seed
        const sql = yield* SqlClient.SqlClient
        const repo = yield* AccessInvitationRepo
        const exit = yield* Effect.exit(
          repo.create({
            items: [
              { applicationId: ids.appId, roleId: ids.roleId },
              { applicationId: ids.appId, roleId: ids.roleId },
            ],
            invitedPrincipalId: ids.inviteeId,
            invitedBy: ids.adminId,
          }),
        )
        expect(exit._tag).toBe("Failure")
        const rows = yield* sql`SELECT id FROM access_invitations`
        expect(rows.length).toBe(0)
      }),
    )
  })
})
