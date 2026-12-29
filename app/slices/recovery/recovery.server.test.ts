// @vitest-environment node
import { describe, it, expect, beforeEach } from "vitest"
import { Effect } from "effect"
import { truncateAll, testRunEffect } from "~/test/test-runtime"
import { requestRecovery, approveRecovery, denyRecovery } from "./recovery.server"
import { RecoveryRepo } from "./RecoveryRepo.server"
import { CertificateRepo } from "~/shared/services/CertificateRepo.server"
import { CertManager, CertManagerDev } from "~/slices/certificates/CertManager.server"
import { AuditServiceLive } from "~/shared/governance/AuditService.server"
import { PrincipalRepo } from "~/shared/governance/PrincipalRepo.server"
import * as SqlClient from "@effect/sql/SqlClient"
import { DiscordNotifier } from "~/shared/services/DiscordNotifier.server"

beforeEach(async () => {
  await truncateAll()
})

// Override the dev notifier with a capturing one for assertions.
const withDiscord = <A, E, R>(eff: Effect.Effect<A, E, R>, calls: string[]) =>
  eff.pipe(
    Effect.provideService(DiscordNotifier, {
      notify: (content: string) => Effect.sync(() => void calls.push(content)),
    }),
  )

// All deps (RecoveryRepo, UserManagerDev with alice/bob, CertManagerDev,
// CertRevealRepo, AuditServiceDev, EmailServiceDev) come from TestAppLayer.
const run = <A>(e: Effect.Effect<A, any, any>) => testRunEffect(e as Effect.Effect<A, unknown, never>)

const listPending = () =>
  run(
    Effect.gen(function* () {
      const repo = yield* RecoveryRepo
      return yield* repo.listByStatus("pending")
    }),
  )

const findById = (id: string) =>
  run(
    Effect.gen(function* () {
      const repo = yield* RecoveryRepo
      return yield* repo.findById(id)
    }),
  )

describe("requestRecovery", () => {
  it("creates a pending request for a known account", async () => {
    await run(requestRecovery({ email: "Alice@Example.com", note: "lost laptop", requestIp: "1.2.3.4" }))
    const pending = await listPending()
    expect(pending.length).toBe(1)
    expect(pending[0].email).toBe("alice@example.com") // normalized
    expect(pending[0].username).toBe("alice")
    expect(pending[0].note).toBe("lost laptop")
  })

  it("is a silent no-op for an unknown account (anti-enumeration)", async () => {
    await run(requestRecovery({ email: "nobody@example.com" }))
    expect((await listPending()).length).toBe(0)
  })

  it("is a silent no-op for an invalid email", async () => {
    await run(requestRecovery({ email: "not-an-email" }))
    expect((await listPending()).length).toBe(0)
  })

  it("dedups — a second request does not create a second pending row", async () => {
    await run(requestRecovery({ email: "alice@example.com" }))
    await run(requestRecovery({ email: "alice@example.com" }))
    expect((await listPending()).length).toBe(1)
  })

  it("pings Discord (with the review link) when a request is created", async () => {
    const calls: string[] = []
    await run(withDiscord(requestRecovery({ email: "alice@example.com", note: "lost laptop" }), calls))
    expect(calls.length).toBe(1)
    expect(calls[0]).toContain("alice@example.com")
    expect(calls[0]).toContain("lost laptop")
    expect(calls[0]).toContain("/admin/recovery")
  })

  it("does not ping Discord for an unknown account", async () => {
    const calls: string[] = []
    await run(withDiscord(requestRecovery({ email: "nobody@example.com" }), calls))
    expect(calls.length).toBe(0)
  })
})

describe("approveRecovery / denyRecovery", () => {
  const reviewer = { principalId: "p-admin", username: "admin" }
  const seedRequest = async () => {
    await run(requestRecovery({ email: "bob@example.com" }))
    const [req] = await listPending()
    return req
  }

  it("approve issues a cert and marks the request approved (without revoking)", async () => {
    const req = await seedRequest()
    const approval = await run(approveRecovery(req.id, reviewer, false))
    expect(approval).toMatchObject({ email: "bob@example.com", revokedCount: 0 })

    const after = await findById(req.id)
    expect(after?.status).toBe("approved")
    expect(after?.reviewedBy).toBe("admin")
    expect(after?.renewalId).not.toBeNull()
  })

  it("approve with revokeOthers revokes the user's existing certs first", async () => {
    // Seed an existing ("lost") device cert for bob.
    await run(
      Effect.gen(function* () {
        const certRepo = yield* CertificateRepo
        yield* certRepo.store({
          inviteId: null,
          userId: "bob",
          username: "bob",
          email: "bob@example.com",
          label: "old phone",
          serialNumber: "OLD-LOST-1",
          issuedAt: new Date(),
          expiresAt: new Date(Date.now() + 1_000_000_000),
        })
      }),
    )

    const req = await seedRequest()
    const approval = await run(approveRecovery(req.id, reviewer, true))
    expect(approval.revokedCount).toBe(1) // the lost cert (the fresh one is issued after)
  })

  it("approve with revokeOthers revokes each serial in Vault and completes both rows", async () => {
    await run(
      Effect.gen(function* () {
        const certRepo = yield* CertificateRepo
        for (const serialNumber of ["LOST-1", "LOST-2"]) {
          yield* certRepo.store({
            username: "bob",
            email: "bob@example.com",
            serialNumber,
            issuedAt: new Date(),
            expiresAt: new Date(Date.now() + 1_000_000_000),
          })
        }
      }),
    )
    const req = await seedRequest()
    const vaultRevokes: string[] = []
    await run(
      approveRecovery(req.id, reviewer, true).pipe(
        Effect.provideServiceEffect(
          CertManager,
          Effect.map(CertManager, (real) => ({
            ...real,
            revokeCert: (serial: string) => Effect.sync(() => void vaultRevokes.push(serial)),
          })),
        ),
        Effect.provide(CertManagerDev),
      ),
    )
    expect(vaultRevokes.sort()).toEqual(["LOST-1", "LOST-2"])
    const rows = await run(
      Effect.gen(function* () {
        const certRepo = yield* CertificateRepo
        return yield* Effect.all([certRepo.findBySerial("LOST-1"), certRepo.findBySerial("LOST-2")])
      }),
    )
    for (const row of rows) {
      expect(row?.revokeState).toBe("completed")
      expect(row?.revokedAt).not.toBeNull()
    }
  })

  it("deny marks the request denied (no cert issued)", async () => {
    const req = await seedRequest()
    await run(denyRecovery(req.id, reviewer))
    const after = await findById(req.id)
    expect(after?.status).toBe("denied")
    expect(after?.renewalId).toBeNull()
  })

  it("approve fails for an unknown / non-pending request", async () => {
    const exit = await run(approveRecovery("does-not-exist", reviewer, false).pipe(Effect.either))
    expect((exit as { _tag: string })._tag).toBe("Left")
  })

  it("approve is idempotent — a second approve is rejected and issues no second cert", async () => {
    const req = await seedRequest()
    const first = await run(approveRecovery(req.id, reviewer, false))
    expect(first).toMatchObject({ email: "bob@example.com" })
    const renewalAfterFirst = (await findById(req.id))?.renewalId
    expect(renewalAfterFirst).not.toBeNull()

    // The request is now 'approved'; a racing/double approve must not issue a
    // second cert. The atomic claim (markReviewed WHERE pending) rejects it.
    const second = await run(approveRecovery(req.id, reviewer, false).pipe(Effect.either))
    expect((second as { _tag: string })._tag).toBe("Left")

    const after = await findById(req.id)
    expect(after?.status).toBe("approved")
    // renewalId unchanged → no second issuance was recorded.
    expect(after?.renewalId).toBe(renewalAfterFirst)
  })
})

describe("recovery audit actor", () => {
  const seedAdmin = () =>
    run(
      Effect.gen(function* () {
        const principals = yield* PrincipalRepo
        return yield* principals.ensureUser("oidc-sub-admin", "Admin Display", "admin@example.com")
      }),
    )

  const auditRows = () =>
    run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql<{ eventType: string; actorId: string | null }>`
          SELECT event_type, actor_id FROM audit_events ORDER BY event_type`
      }),
    )

  it("records the principal id, not the username or OIDC sub, on approve and its nested cert.revoked", async () => {
    const admin = await seedAdmin()
    await run(
      Effect.gen(function* () {
        const certRepo = yield* CertificateRepo
        yield* certRepo.store({
          username: "bob",
          email: "bob@example.com",
          serialNumber: "AUDIT-LOST-1",
          issuedAt: new Date(),
          expiresAt: new Date(Date.now() + 1_000_000_000),
        })
      }),
    )
    await run(requestRecovery({ email: "bob@example.com" }))
    const [req] = await listPending()

    await run(
      approveRecovery(req.id, { principalId: admin.id, username: "reviewer-name" }, true).pipe(
        Effect.provide(AuditServiceLive),
      ),
    )

    expect(admin.id).not.toBe("oidc-sub-admin")
    expect(admin.id).not.toBe("reviewer-name")
    expect((await findById(req.id))?.reviewedBy).toBe("reviewer-name")
    const rows = (await auditRows()).filter(
      (r) => r.eventType === "recovery.approved" || r.eventType === "cert.revoked",
    )
    expect(rows.map((r) => r.eventType)).toEqual(["cert.revoked", "recovery.approved"])
    expect(rows.every((r) => r.actorId === admin.id)).toBe(true)
  })

  it("records the principal id on deny", async () => {
    const admin = await seedAdmin()
    await run(requestRecovery({ email: "bob@example.com" }))
    const [req] = await listPending()

    await run(
      denyRecovery(req.id, { principalId: admin.id, username: "reviewer-name" }).pipe(Effect.provide(AuditServiceLive)),
    )

    expect((await findById(req.id))?.reviewedBy).toBe("reviewer-name")
    const rows = (await auditRows()).filter((r) => r.eventType === "recovery.denied")
    expect(rows).toEqual([{ eventType: "recovery.denied", actorId: admin.id }])
  })
})
