// @vitest-environment node
import { describe, it, expect } from "vitest"
import { Effect, Layer } from "effect"
import { handleAdminUsersMutation, parseAdminUsersMutation, type AdminUsersMutation } from "./admin-users"
import { InviteRepo, type Revocation } from "~/shared/services/InviteRepo.server"
import { UserManager } from "~/shared/services/UserManager.server"
import { CertManager, CertManagerError } from "~/slices/certificates/CertManager.server"
import { EmailService } from "~/shared/services/EmailService.server"
import { PreferencesRepo } from "~/shared/services/PreferencesRepo.server"
import { CertificateRepo, MAX_REVOKE_ATTEMPTS, type UserCertificate } from "~/shared/services/CertificateRepo.server"
import { CertRevealRepo } from "~/shared/services/CertRevealRepo.server"
import { AuditService, AuditServiceLive } from "~/shared/governance/AuditService.server"
import { PrincipalRepo } from "~/shared/governance/PrincipalRepo.server"
import * as SqlClient from "@effect/sql/SqlClient"
import { testRunEffect, truncateAll } from "~/test/test-runtime"

const mockAudit = Layer.succeed(
  AuditService,
  AuditService.of({
    emit: () => Effect.void,
    query: () => Effect.succeed([]),
    subscribe: () => Effect.succeed(() => {}),
  }),
)

// The acting admin's OIDC sub "admin" resolves to a principal; any other sub has none.
const mockPrincipalRepo = Layer.succeed(PrincipalRepo, {
  findByExternalId: (sub: string) => Effect.succeed(sub === "admin" ? { id: "principal-admin-uuid" } : null),
} as any)

// --- Minimal mock layers ---

const mockCertManager = Layer.succeed(CertManager, {
  issueCert: () => Effect.succeed({ serialNumber: "cert-123", renewalId: "ren-1" }),
  revokeCert: () => Effect.void,
  getP12Password: () => Effect.succeed("test-password"),
  deleteP12Secret: () => Effect.void,
  consumeP12Password: () => Effect.void,
} as any)

/**
 * The mark judges expiry by the database's clock, as `expires_at > NOW()`
 * does: `dbSkewMs` puts that clock ahead of the test's. `revokeDuringMark`
 * names serials a concurrent revoke completes just before the mark reads them.
 */
type MockDb = { dbSkewMs?: number; revokeDuringMark?: ReadonlySet<string> }

const mockCertRepo = (certs: Map<string, UserCertificate> = new Map(), db: MockDb = {}) =>
  Layer.succeed(CertificateRepo, {
    store: () => Effect.void,
    setLabel: () => Effect.succeed(1),
    listValid: () => Effect.succeed([...certs.values()].filter((c) => !c.revokedAt)),
    listAllByUsernames: () => Effect.succeed({}),
    findBySerial: (sn: string) => Effect.succeed(certs.get(sn) ?? null),
    markRevokePending: (sn: string) => {
      const before = certs.get(sn)
      if (before && db.revokeDuringMark?.has(sn)) {
        certs.set(sn, { ...before, revokedAt: new Date().toISOString(), revokeState: "completed" })
      }
      const cert = certs.get(sn)
      if (!cert || cert.revokedAt) return Effect.succeed(0)
      if (Date.parse(cert.expiresAt) <= Date.now() + (db.dbSkewMs ?? 0)) return Effect.succeed(0)
      certs.set(sn, { ...cert, revokeState: "pending" })
      return Effect.succeed(1)
    },
    markRevokeCompleted: (sn: string) => {
      const cert = certs.get(sn)
      if (!cert || cert.revokedAt) return Effect.succeed(false)
      certs.set(sn, { ...cert, revokedAt: new Date().toISOString(), revokeState: "completed" })
      return Effect.succeed(true)
    },
    markRevokeFailed: (sn: string, error: string) => {
      const cert = certs.get(sn)
      if (cert) certs.set(sn, { ...cert, revokeState: "failed", revokeError: error })
      return Effect.succeed(1)
    },
    // A permanent refusal sets the attempts to the cap at once.
    markRevokeAbandoned: (sn: string, error: string) => {
      const cert = certs.get(sn)
      if (cert) certs.set(sn, { ...cert, revokeState: "failed", revokeError: error })
      return Effect.succeed(MAX_REVOKE_ATTEMPTS)
    },
    revokeAllForUser: (username: string) => {
      const serials = [...certs.values()]
        .filter((c) => c.username === username && !c.revokedAt)
        .map((c) => c.serialNumber)
      for (const sn of serials) {
        const cert = certs.get(sn)!
        certs.set(sn, { ...cert, revokeState: "pending" })
      }
      return Effect.succeed(serials)
    },
    setUserId: () => Effect.void,
    updateUsername: () => Effect.void,
  } as any)

const revocations: Revocation[] = []

const mockInviteRepo = Layer.succeed(InviteRepo, {
  create: () => Effect.succeed({ id: "inv-1", token: "tok-1", openToken: "open-1" }),
  findById: () => Effect.succeed(null),
  findByTokenHash: () => Effect.succeed(null),
  recordOpen: () => Effect.void,
  recordClick: () => Effect.void,
  setMessageId: () => Effect.void,
  findByMessageId: () => Effect.succeed(null),
  findLatestByEmail: () => Effect.succeed(null),
  recordDelivery: () => Effect.void,
  consumeByToken: () => Effect.fail(new Error("not found")),
  markUsedBy: () => Effect.void,
  findPending: () => Effect.succeed([]),
  incrementAttempt: () => Effect.void,
  markCertIssued: () => Effect.void,
  markPRCreated: () => Effect.void,
  markPRMerged: () => Effect.void,
  markEmailSent: () => Effect.void,
  findAwaitingMerge: () => Effect.succeed([]),
  revoke: () => Effect.void,
  deleteById: () => Effect.void,
  recordReconcileError: () => Effect.void,
  markFailed: () => Effect.void,
  clearReconcileError: () => Effect.void,
  findFailed: () => Effect.succeed([]),
  setCertUsername: () => Effect.void,
  markCertVerified: () => Effect.void,
  findAwaitingCertVerification: () => Effect.succeed([]),
  markRevoking: () => Effect.void,
  markRevertPRCreated: () => Effect.void,
  markRevertPRMerged: () => Effect.void,
  findAwaitingRevertMerge: () => Effect.succeed([]),
  recordRevocation: (email: string, username: string, revokedBy: string, reason?: string) =>
    Effect.sync(() => {
      revocations.push({
        id: `rev-${revocations.length + 1}`,
        email,
        username,
        reason: reason ?? null,
        revokedAt: new Date().toISOString(),
        revokedBy,
      })
    }),
  findRevocations: () => Effect.succeed(revocations),
  deleteRevocation: (id: string) =>
    Effect.sync(() => {
      const idx = revocations.findIndex((r) => r.id === id)
      if (idx >= 0) revocations.splice(idx, 1)
    }),
  findRevocationByEmail: () => Effect.succeed(null),
} as any)

const mockUserManager = Layer.succeed(UserManager, {
  getUsers: Effect.succeed([]),
  getGroups: Effect.succeed([]),
  createUser: () => Effect.succeed("uid-1"),
  setPassword: () => Effect.void,
  addToGroup: () => Effect.void,
  deleteUser: () => Effect.void,
} as any)

const mockEmailService = Layer.succeed(EmailService, {
  sendInvite: () => Effect.void,
  sendCertRenewal: () => Effect.void,
} as any)

const mockPreferencesRepo = Layer.succeed(PreferencesRepo, {
  getLocale: () => Effect.succeed("en"),
  getStoredLocale: () => Effect.succeed(null),
  setLocale: () => Effect.void,
  getLastCertRenewal: () => Effect.succeed({ at: null, renewalId: null }),
  setCertRenewal: () => Effect.void,
  clearCertRenewalId: () => Effect.void,
} as any)

const mockCertRevealRepo = Layer.succeed(CertRevealRepo, {
  create: () => Effect.succeed({ id: "reveal-id", token: "reveal-tok" }),
  findByTokenHash: () => Effect.succeed(null),
  markRevealed: () => Effect.void,
  findLatestLive: () => Effect.succeed(null),
  findBySerial: () => Effect.succeed(null),
  listUnopenedSerials: () => Effect.succeed([]),
})

const TestLayer = Layer.mergeAll(
  mockCertManager,
  mockCertRepo(),
  mockInviteRepo,
  mockUserManager,
  mockEmailService,
  mockPreferencesRepo,
  mockCertRevealRepo,
  mockAudit,
  mockPrincipalRepo,
)

// --- Parser tests ---

describe("parseAdminUsersMutation", () => {
  it("parses revokeUser", () => {
    const fd = new FormData()
    fd.append("intent", "revokeUser")
    fd.append("username", "alice")
    fd.append("email", "alice@example.com")
    fd.append("reason", "left the team")

    const result = parseAdminUsersMutation(fd)
    expect(result).toEqual({
      intent: "revokeUser",
      username: "alice",
      email: "alice@example.com",
      reason: "left the team",
    })
  })

  it("returns error for missing username on revokeUser", () => {
    const fd = new FormData()
    fd.append("intent", "revokeUser")
    fd.append("email", "alice@example.com")

    const result = parseAdminUsersMutation(fd)
    expect(result).toEqual({ error: "Missing username or email" })
  })

  it("parses revokeCert", () => {
    const fd = new FormData()
    fd.append("intent", "revokeCert")
    fd.append("serialNumber", "abc123")

    const result = parseAdminUsersMutation(fd)
    expect(result).toEqual({ intent: "revokeCert", serialNumber: "abc123" })
  })

  it("returns error for unknown intent", () => {
    const fd = new FormData()
    fd.append("intent", "doSomethingWeird")

    const result = parseAdminUsersMutation(fd)
    expect(result).toEqual({ error: "Unknown action" })
  })

  it("parses revokeCertsBatch", () => {
    const fd = new FormData()
    fd.append("intent", "revokeCertsBatch")
    fd.append("serialNumbers", "sn-1")
    fd.append("serialNumbers", "sn-2")

    const result = parseAdminUsersMutation(fd)
    expect(result).toEqual({ intent: "revokeCertsBatch", serialNumbers: ["sn-1", "sn-2"] })
  })

  it("returns error for empty revokeCertsBatch", () => {
    const fd = new FormData()
    fd.append("intent", "revokeCertsBatch")

    const result = parseAdminUsersMutation(fd)
    expect(result).toEqual({ error: "Missing serial numbers" })
  })

  it("parses revokeAllCertsBatch", () => {
    const fd = new FormData()
    fd.append("intent", "revokeAllCertsBatch")
    fd.append("usernames", "alice")
    fd.append("usernames", "bob")

    const result = parseAdminUsersMutation(fd)
    expect(result).toEqual({ intent: "revokeAllCertsBatch", usernames: ["alice", "bob"] })
  })

  it("returns error for empty revokeAllCertsBatch", () => {
    const fd = new FormData()
    fd.append("intent", "revokeAllCertsBatch")

    const result = parseAdminUsersMutation(fd)
    expect(result).toEqual({ error: "Missing usernames" })
  })
})

// --- Dispatcher tests ---

describe("handleAdminUsersMutation", () => {
  it("revokeCert returns certRevoked for valid serial", async () => {
    const certs = new Map<string, UserCertificate>()
    certs.set("sn-1", {
      id: "1",
      inviteId: null,
      userId: null,
      username: "alice",
      email: "alice@example.com",
      label: null,
      serialNumber: "sn-1",
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      revokedAt: null,
      revokeState: null,
      revokeError: null,
      renewedFromSerial: null,
      claimedPlatform: null,
    })

    const layer = Layer.mergeAll(
      mockCertManager,
      mockCertRepo(certs),
      mockInviteRepo,
      mockUserManager,
      mockEmailService,
      mockPreferencesRepo,
      mockCertRevealRepo,
      mockAudit,
      mockPrincipalRepo,
    )

    const mutation: AdminUsersMutation = { intent: "revokeCert", serialNumber: "sn-1" }
    const mutationResponse = await Effect.runPromise(
      handleAdminUsersMutation(mutation, "admin").pipe(Effect.provide(layer)),
    )
    expect(mutationResponse).toEqual({ certRevoked: true, serialNumber: "sn-1" })
  })

  describe("re-arming a failed revocation", () => {
    const cert = (serialNumber: string, revokeState: UserCertificate["revokeState"]): UserCertificate => ({
      id: serialNumber,
      inviteId: null,
      userId: null,
      username: "alice",
      email: "alice@example.com",
      label: null,
      serialNumber,
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      revokedAt: null,
      revokeState,
      revokeError: revokeState === "failed" ? "vault 503" : null,
      renewedFromSerial: null,
      claimedPlatform: null,
    })

    // By default the CA is still down: the inline retry fails again, transiently.
    const vaultDown = () => Effect.fail(new Error("vault 503"))
    const run = (
      mutation: AdminUsersMutation,
      certs: Map<string, UserCertificate>,
      revokeCert: () => Effect.Effect<void, unknown> = vaultDown,
      db: MockDb = {},
    ) => {
      const events: Array<{ eventType: string; actorId?: string; targetId?: string; metadata?: unknown }> = []
      const layer = Layer.mergeAll(
        Layer.succeed(CertManager, { revokeCert } as any),
        mockCertRepo(certs, db),
        mockInviteRepo,
        mockUserManager,
        mockEmailService,
        mockPreferencesRepo,
        mockCertRevealRepo,
        Layer.succeed(
          AuditService,
          AuditService.of({
            emit: (event) => Effect.sync(() => void events.push(event)),
            query: () => Effect.succeed([]),
            subscribe: () => Effect.succeed(() => {}),
          }),
        ),
        mockPrincipalRepo,
      )
      return Effect.runPromise(handleAdminUsersMutation(mutation, "admin").pipe(Effect.provide(layer))).then(
        (result) => ({ result, rearms: events.filter((e) => e.eventType === "cert.revocation_rearmed") }),
      )
    }

    it("revokeCert on a failed row audits the re-arm even when the CA fails again", async () => {
      const { result, rearms } = await run(
        { intent: "revokeCert", serialNumber: "sn-stuck" },
        new Map([["sn-stuck", cert("sn-stuck", "failed")]]),
      )
      expect(result).toMatchObject({ error: expect.stringContaining("it will be retried"), retrying: true })
      expect(rearms).toEqual([
        {
          eventType: "cert.revocation_rearmed",
          actorId: "principal-admin-uuid",
          targetType: "user_certificate",
          targetId: "sn-stuck",
          metadata: { username: "alice", path: "admin" },
        },
      ])
    })

    it("revokeCert the CA refuses permanently says it will not be retried", async () => {
      // The sweeper skips an abandoned row: promising a retry would be false.
      const { result } = await run(
        { intent: "revokeCert", serialNumber: "sn-refused" },
        new Map([["sn-refused", cert("sn-refused", null)]]),
        () => Effect.fail(new CertManagerError({ message: "vault 400", permanent: true })),
      )
      expect(result).toMatchObject({ error: expect.stringContaining("will not be retried"), reason: "abandoned" })
      expect(result).not.toHaveProperty("retrying")
    })

    it("revokeCert on an expired failed row is refused, with no re-arm audit", async () => {
      // Nothing retries an expired row, so a re-arm would only write an audit entry.
      const expired = { ...cert("sn-old", "failed"), expiresAt: new Date(Date.now() - 86400000).toISOString() }
      const certs = new Map([["sn-old", expired]])
      const { result, rearms } = await run({ intent: "revokeCert", serialNumber: "sn-old" }, certs)
      expect(result).toMatchObject({ error: "Certificate has expired", reason: "expired" })
      expect(result).not.toHaveProperty("retrying")
      expect(rearms).toEqual([])
      // The refusal writes nothing: the row is still the failed one it was.
      expect(certs.get("sn-old")).toBe(expired)
    })

    it("revokeCert on an expired row that never failed is refused as expired, not 'not found'", async () => {
      const expired = { ...cert("sn-plain", null), expiresAt: new Date(Date.now() - 86400000).toISOString() }
      const certs = new Map([["sn-plain", expired]])
      const { result, rearms } = await run({ intent: "revokeCert", serialNumber: "sn-plain" }, certs)
      expect(result).toMatchObject({ error: "Certificate has expired", reason: "expired" })
      expect(rearms).toEqual([])
      expect(certs.get("sn-plain")).toBe(expired)
    })

    // A certificate one minute from expiry by the app's clock, already expired by
    // the database's (its clock two minutes ahead): the mark refuses it.
    const expiresInAMinute = (sn: string) => ({
      ...cert(sn, "failed"),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    })
    const dbAhead: MockDb = { dbSkewMs: 120_000 }

    it("revokeCert on a row the database's clock holds expired answers expired, with no re-arm audit", async () => {
      const row = expiresInAMinute("sn-edge")
      const certs = new Map([["sn-edge", row]])
      const { result, rearms } = await run({ intent: "revokeCert", serialNumber: "sn-edge" }, certs, vaultDown, dbAhead)
      expect(result).toEqual({ error: "Certificate has expired", reason: "expired" })
      expect(rearms).toEqual([])
      expect(certs.get("sn-edge")).toBe(row)
    })

    it("revokeCertsBatch counts a row the database's clock holds expired as expired", async () => {
      const certs = new Map([["sn-edge", expiresInAMinute("sn-edge")]])
      const { result, rearms } = await run(
        { intent: "revokeCertsBatch", serialNumbers: ["sn-edge"] },
        certs,
        vaultDown,
        dbAhead,
      )
      expect(result).toEqual({ certsRevoked: true, count: 0, failed: 0, expired: 1, skipped: 0 })
      expect(rearms).toEqual([])
    })

    it("revokeCert on a row the app's clock holds expired but the database's does not revokes it", async () => {
      // The database's clock alone decides: with it a minute behind, the row still stands.
      const lapsed = { ...cert("sn-lag", null), expiresAt: new Date(Date.now() - 30_000).toISOString() }
      const { result } = await run(
        { intent: "revokeCert", serialNumber: "sn-lag" },
        new Map([["sn-lag", lapsed]]),
        () => Effect.void,
        { dbSkewMs: -60_000 },
      )
      expect(result).toEqual({ certRevoked: true, serialNumber: "sn-lag" })
    })

    it("revokeCert on a row revoked while it is marked answers not found, not expired", async () => {
      const { result } = await run(
        { intent: "revokeCert", serialNumber: "sn-race" },
        new Map([["sn-race", cert("sn-race", "pending")]]),
        vaultDown,
        { revokeDuringMark: new Set(["sn-race"]) },
      )
      expect(result).toEqual({ error: "Certificate not found or already revoked" })
    })

    it("revokeCert on an active row is a first request, not a re-arm", async () => {
      const { rearms } = await run(
        { intent: "revokeCert", serialNumber: "sn-live" },
        new Map([["sn-live", cert("sn-live", null)]]),
      )
      expect(rearms).toEqual([])
    })

    it("revokeCertsBatch audits only the rows that were failed", async () => {
      const { rearms } = await run(
        { intent: "revokeCertsBatch", serialNumbers: ["sn-stuck", "sn-live"] },
        new Map([
          ["sn-stuck", cert("sn-stuck", "failed")],
          ["sn-live", cert("sn-live", null)],
        ]),
      )
      expect(rearms.map((e) => e.targetId)).toEqual(["sn-stuck"])
    })

    const ok = () => Effect.void
    const expiredFailed = (sn: string) => ({
      ...cert(sn, "failed"),
      expiresAt: new Date(Date.now() - 86400000).toISOString(),
    })

    it("revokeCertsBatch counts the expired and skipped serials it did not revoke", async () => {
      const { result } = await run(
        { intent: "revokeCertsBatch", serialNumbers: ["sn-live", "sn-old", "sn-unknown"] },
        new Map([
          ["sn-live", cert("sn-live", null)],
          ["sn-old", expiredFailed("sn-old")],
        ]),
        ok,
      )
      expect(result).toEqual({ certsRevoked: true, count: 1, failed: 0, expired: 1, skipped: 1 })
    })

    it("revokeCertsBatch of only skipped serials revokes none and counts them all", async () => {
      const { result } = await run({ intent: "revokeCertsBatch", serialNumbers: ["a", "b"] }, new Map(), ok)
      expect(result).toEqual({ certsRevoked: true, count: 0, failed: 0, expired: 0, skipped: 2 })
    })

    it("revokeCertsBatch naming a serial twice adds up each copy's outcome", async () => {
      // The mock claims a serial once, so one copy revokes and the other is skipped;
      // real SQL can revoke both (exclusive claiming is a follow-up). Pin the outcome
      // the mock gives, so a copy dropped from the tally fails here.
      const { result } = await run(
        { intent: "revokeCertsBatch", serialNumbers: ["sn-live", "sn-live"] },
        new Map([["sn-live", cert("sn-live", null)]]),
        ok,
      )
      expect(result).toEqual({ certsRevoked: true, count: 1, failed: 0, expired: 0, skipped: 1 })
    })
  })

  it("revokeCert returns error for non-existent serial", async () => {
    const mutation: AdminUsersMutation = { intent: "revokeCert", serialNumber: "nonexistent" }
    const mutationResponse = await Effect.runPromise(
      handleAdminUsersMutation(mutation, "admin").pipe(Effect.provide(TestLayer)),
    )
    expect(mutationResponse).toEqual({ error: "Certificate not found or already revoked" })
  })

  it("reinviteRevoked clears revocation", async () => {
    // Seed a revocation
    revocations.length = 0
    revocations.push({
      id: "rev-1",
      email: "bob@example.com",
      username: "bob",
      reason: "test",
      revokedAt: new Date().toISOString(),
      revokedBy: "admin",
    })

    const mutation: AdminUsersMutation = { intent: "reinviteRevoked", revocationId: "rev-1" }
    const mutationResponse = await Effect.runPromise(
      handleAdminUsersMutation(mutation, "admin").pipe(Effect.provide(TestLayer)),
    )
    expect(mutationResponse).toMatchObject({ success: true, reinviteEmail: "bob@example.com" })
    expect(revocations).toHaveLength(0)
  })

  it("reinviteRevoked returns error for unknown revocation", async () => {
    revocations.length = 0

    const mutation: AdminUsersMutation = { intent: "reinviteRevoked", revocationId: "doesnt-exist" }
    const mutationResponse = await Effect.runPromise(
      handleAdminUsersMutation(mutation, "admin").pipe(Effect.provide(TestLayer)),
    )
    expect(mutationResponse).toEqual({ error: "Revocation not found" })
  })

  it("revokeCertsBatch revokes multiple certs", async () => {
    const certs = new Map<string, UserCertificate>()
    certs.set("sn-1", {
      id: "1",
      inviteId: null,
      userId: null,
      username: "alice",
      email: "alice@example.com",
      label: null,
      serialNumber: "sn-1",
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      revokedAt: null,
      revokeState: null,
      revokeError: null,
      renewedFromSerial: null,
      claimedPlatform: null,
    })
    certs.set("sn-2", {
      id: "2",
      inviteId: null,
      userId: null,
      username: "alice",
      email: "alice@example.com",
      label: null,
      serialNumber: "sn-2",
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      revokedAt: null,
      revokeState: null,
      revokeError: null,
      renewedFromSerial: null,
      claimedPlatform: null,
    })

    const layer = Layer.mergeAll(
      mockCertManager,
      mockCertRepo(certs),
      mockInviteRepo,
      mockUserManager,
      mockEmailService,
      mockPreferencesRepo,
      mockCertRevealRepo,
      mockAudit,
      mockPrincipalRepo,
    )

    const mutation: AdminUsersMutation = { intent: "revokeCertsBatch", serialNumbers: ["sn-1", "sn-2"] }
    const mutationResponse = await Effect.runPromise(
      handleAdminUsersMutation(mutation, "admin").pipe(Effect.provide(layer)),
    )
    expect(mutationResponse).toEqual({ certsRevoked: true, count: 2, failed: 0, expired: 0, skipped: 0 })
  })

  it("revokeCertsBatch skips already-revoked certs", async () => {
    const certs = new Map<string, UserCertificate>()
    certs.set("sn-1", {
      id: "1",
      inviteId: null,
      userId: null,
      username: "alice",
      email: "alice@example.com",
      label: null,
      serialNumber: "sn-1",
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      revokedAt: null,
      revokeState: null,
      revokeError: null,
      renewedFromSerial: null,
      claimedPlatform: null,
    })
    certs.set("sn-2", {
      id: "2",
      inviteId: null,
      userId: null,
      username: "alice",
      email: "alice@example.com",
      label: null,
      serialNumber: "sn-2",
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      revokedAt: new Date().toISOString(),
      revokeState: "completed",
      revokeError: null,
      renewedFromSerial: null,
      claimedPlatform: null,
    })

    const layer = Layer.mergeAll(
      mockCertManager,
      mockCertRepo(certs),
      mockInviteRepo,
      mockUserManager,
      mockEmailService,
      mockPreferencesRepo,
      mockCertRevealRepo,
      mockAudit,
      mockPrincipalRepo,
    )

    const mutation: AdminUsersMutation = { intent: "revokeCertsBatch", serialNumbers: ["sn-1", "sn-2"] }
    const mutationResponse = await Effect.runPromise(
      handleAdminUsersMutation(mutation, "admin").pipe(Effect.provide(layer)),
    )
    expect(mutationResponse).toEqual({ certsRevoked: true, count: 1, failed: 0, expired: 0, skipped: 1 })
  })

  it("revokeAllCertsBatch revokes certs for multiple users", async () => {
    const certs = new Map<string, UserCertificate>()
    certs.set("sn-1", {
      id: "1",
      inviteId: null,
      userId: null,
      username: "alice",
      email: "alice@example.com",
      label: null,
      serialNumber: "sn-1",
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      revokedAt: null,
      revokeState: null,
      revokeError: null,
      renewedFromSerial: null,
      claimedPlatform: null,
    })
    certs.set("sn-2", {
      id: "2",
      inviteId: null,
      userId: null,
      username: "bob",
      email: "bob@example.com",
      label: null,
      serialNumber: "sn-2",
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      revokedAt: null,
      revokeState: null,
      revokeError: null,
      renewedFromSerial: null,
      claimedPlatform: null,
    })

    const layer = Layer.mergeAll(
      mockCertManager,
      mockCertRepo(certs),
      mockInviteRepo,
      mockUserManager,
      mockEmailService,
      mockPreferencesRepo,
      mockCertRevealRepo,
      mockAudit,
      mockPrincipalRepo,
    )

    const mutation: AdminUsersMutation = { intent: "revokeAllCertsBatch", usernames: ["alice", "bob"] }
    const mutationResponse = await Effect.runPromise(
      handleAdminUsersMutation(mutation, "admin").pipe(Effect.provide(layer)),
    )
    expect(mutationResponse).toEqual({ certsRevoked: true, count: 2, failed: 0 })
  })

  // NOTE: revokeUser delegates to workflows/invite.server.ts which pulls in
  // multiple services beyond our simple mocks; that workflow is covered
  // separately in app/slices/invitations/invite.server.test.ts. Skip here to
  // avoid duplicating the wiring.

  it("reinviteRevoked returns error when the revocation id is unknown", async () => {
    revocations.length = 0
    const mutation: AdminUsersMutation = { intent: "reinviteRevoked", revocationId: "no-such-rev" }
    const mutationResponse = await Effect.runPromise(
      handleAdminUsersMutation(mutation, "admin").pipe(Effect.provide(TestLayer)),
    )
    expect(mutationResponse).toEqual({ error: "Revocation not found" })
  })

  it("revokeAllCerts for a single user revokes every active cert it owns", async () => {
    const certs = new Map<string, UserCertificate>()
    certs.set("sn-a", {
      id: "1",
      inviteId: null,
      userId: null,
      username: "alice",
      email: "alice@example.com",
      label: null,
      serialNumber: "sn-a",
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      revokedAt: null,
      revokeState: null,
      revokeError: null,
      renewedFromSerial: null,
      claimedPlatform: null,
    })
    certs.set("sn-b", {
      id: "2",
      inviteId: null,
      userId: null,
      username: "alice",
      email: "alice@example.com",
      label: null,
      serialNumber: "sn-b",
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      revokedAt: null,
      revokeState: null,
      revokeError: null,
      renewedFromSerial: null,
      claimedPlatform: null,
    })
    const layer = Layer.mergeAll(
      mockCertManager,
      mockCertRepo(certs),
      mockInviteRepo,
      mockUserManager,
      mockEmailService,
      mockPreferencesRepo,
      mockCertRevealRepo,
      mockAudit,
      mockPrincipalRepo,
    )

    const mutationResponse = await Effect.runPromise(
      handleAdminUsersMutation({ intent: "revokeAllCerts", username: "alice" }, "admin").pipe(Effect.provide(layer)),
    )
    expect(mutationResponse).toEqual({ certsRevoked: true, count: 2, failed: 0 })
    expect(certs.get("sn-a")?.revokeState).toBe("completed")
    expect(certs.get("sn-b")?.revokeState).toBe("completed")
  })

  it("revokeCertsBatch returns the count of certs revoked across given serials", async () => {
    const certs = new Map<string, UserCertificate>()
    for (const sn of ["sn-1", "sn-2", "sn-3"]) {
      certs.set(sn, {
        id: sn,
        inviteId: null,
        userId: null,
        username: "alice",
        email: "alice@x",
        label: null,
        serialNumber: sn,
        issuedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        revokedAt: null,
        revokeState: null,
        revokeError: null,
        renewedFromSerial: null,
        claimedPlatform: null,
      })
    }
    const layer = Layer.mergeAll(
      mockCertManager,
      mockCertRepo(certs),
      mockInviteRepo,
      mockUserManager,
      mockEmailService,
      mockPreferencesRepo,
      mockCertRevealRepo,
      mockAudit,
      mockPrincipalRepo,
    )

    const mutationResponse = await Effect.runPromise(
      handleAdminUsersMutation({ intent: "revokeCertsBatch", serialNumbers: ["sn-1", "sn-3"] }, "admin").pipe(
        Effect.provide(layer),
      ),
    )
    // batch handler reports both revoked + the failed list (empty here).
    expect(mutationResponse).toMatchObject({ certsRevoked: true, count: 2, failed: 0 })
  })

  it("revokeCertsBatch continues past a failed serial and still revokes the rest", async () => {
    const mkCert = (sn: string): UserCertificate => ({
      id: sn,
      inviteId: null,
      userId: null,
      username: "alice",
      email: "alice@x",
      label: null,
      serialNumber: sn,
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      revokedAt: null,
      revokeState: null,
      revokeError: null,
      renewedFromSerial: null,
      claimedPlatform: null,
    })
    const certs = new Map<string, UserCertificate>([
      ["sn-fail", mkCert("sn-fail")],
      ["sn-good", mkCert("sn-good")],
    ])
    const failingCert = Layer.succeed(CertManager, {
      issueCert: () => Effect.succeed({ serialNumber: "cert-123", renewalId: "ren-1" }),
      revokeCert: (sn: string) => (sn === "sn-fail" ? Effect.fail(new Error("revoke failed")) : Effect.void),
      getP12Password: () => Effect.succeed("test-password"),
      deleteP12Secret: () => Effect.void,
      consumeP12Password: () => Effect.void,
    } as any)
    const layer = Layer.mergeAll(
      failingCert,
      mockCertRepo(certs),
      mockInviteRepo,
      mockUserManager,
      mockEmailService,
      mockPreferencesRepo,
      mockCertRevealRepo,
      mockAudit,
      mockPrincipalRepo,
    )

    const mutationResponse = await Effect.runPromise(
      handleAdminUsersMutation({ intent: "revokeCertsBatch", serialNumbers: ["sn-fail", "sn-good"] }, "admin").pipe(
        Effect.provide(layer),
      ),
    )
    // Previously Effect.tapError re-raised, aborting the batch and returning
    // { error }. Now the batch continues: the good serial is revoked and the
    // failed one is recorded, not silently dropped.
    expect(mutationResponse).toMatchObject({ certsRevoked: true, count: 1, failed: 1 })
    expect(certs.get("sn-good")?.revokeState).toBe("completed")
    expect(certs.get("sn-good")?.revokedAt).not.toBeNull()
    expect(certs.get("sn-fail")?.revokeState).toBe("failed")
  })
})

describe("admin revoke mutations — audit", () => {
  const mkCert = (sn: string, username = "alice"): UserCertificate => ({
    id: sn,
    inviteId: null,
    userId: null,
    username,
    email: `${username}@x`,
    label: null,
    serialNumber: sn,
    issuedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    revokedAt: null,
    revokeState: null,
    revokeError: null,
    renewedFromSerial: null,
    claimedPlatform: null,
  })

  const runWithAudit = async (mutation: AdminUsersMutation, certs: Map<string, UserCertificate>) => {
    const events: Array<{ eventType: string; actorId?: string; targetId?: string }> = []
    const capturingAudit = Layer.succeed(AuditService, {
      emit: (event: { eventType: string; actorId?: string; targetId?: string }) =>
        Effect.sync(() => void events.push(event)),
      query: () => Effect.succeed([]),
    } as any)
    const layer = Layer.mergeAll(
      mockCertManager,
      mockCertRepo(certs),
      mockInviteRepo,
      mockUserManager,
      mockEmailService,
      mockPreferencesRepo,
      mockCertRevealRepo,
      capturingAudit,
      mockPrincipalRepo,
    )
    await Effect.runPromise(handleAdminUsersMutation(mutation, "admin").pipe(Effect.provide(layer)))
    return events.filter((e) => e.eventType === "cert.revoked")
  }

  const seed = () =>
    new Map<string, UserCertificate>([
      ["sn-1", mkCert("sn-1")],
      ["sn-2", mkCert("sn-2")],
      ["sn-3", mkCert("sn-3", "bob")],
    ])

  it("revokeCert writes one cert.revoked naming the admin", async () => {
    const events = await runWithAudit({ intent: "revokeCert", serialNumber: "sn-1" }, seed())
    expect(events).toEqual([expect.objectContaining({ targetId: "sn-1", actorId: "principal-admin-uuid" })])
  })

  it("revokeAllCerts writes one event per serial", async () => {
    const events = await runWithAudit({ intent: "revokeAllCerts", username: "alice" }, seed())
    expect(events.map((e) => e.targetId).sort()).toEqual(["sn-1", "sn-2"])
    expect(events.every((e) => e.actorId === "principal-admin-uuid")).toBe(true)
  })

  it("revokeCertsBatch writes one event per serial", async () => {
    const events = await runWithAudit({ intent: "revokeCertsBatch", serialNumbers: ["sn-1", "sn-3"] }, seed())
    expect(events.map((e) => e.targetId).sort()).toEqual(["sn-1", "sn-3"])
    expect(events.every((e) => e.actorId === "principal-admin-uuid")).toBe(true)
  })

  it("revokeAllCertsBatch writes one event per serial", async () => {
    const events = await runWithAudit({ intent: "revokeAllCertsBatch", usernames: ["alice", "bob"] }, seed())
    expect(events.map((e) => e.targetId).sort()).toEqual(["sn-1", "sn-2", "sn-3"])
    expect(events.every((e) => e.actorId === "principal-admin-uuid")).toBe(true)
  })
})

describe("handleAdminUsersMutation: the audit actor is the principal id", () => {
  const seedAdmin = () =>
    testRunEffect(
      Effect.gen(function* () {
        const principals = yield* PrincipalRepo
        return yield* principals.ensureUser("oidc-sub-admin", "Admin Display", "admin@example.com")
      }),
    )

  const seedCerts = (serials: string[]) =>
    testRunEffect(
      Effect.gen(function* () {
        const certRepo = yield* CertificateRepo
        for (const serialNumber of serials) {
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

  const handle = (mutation: AdminUsersMutation, sub: string) =>
    testRunEffect(handleAdminUsersMutation(mutation, sub).pipe(Effect.provide(AuditServiceLive)))

  const revokedActors = () =>
    testRunEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ actorId: string | null }>`
          SELECT actor_id FROM audit_events WHERE event_type = 'cert.revoked'`
        return rows.map((r) => r.actorId)
      }),
    )

  it("records the principal UUID for revokeCert, revokeAllCerts, revokeCertsBatch and revokeAllCertsBatch", async () => {
    await truncateAll()
    const admin = await seedAdmin()
    expect(admin.id).not.toBe("oidc-sub-admin")
    await seedCerts(["A-1", "A-2", "A-3", "A-4"])

    await handle({ intent: "revokeCert", serialNumber: "A-1" }, "oidc-sub-admin")
    expect(await revokedActors()).toEqual([admin.id])

    await handle({ intent: "revokeCertsBatch", serialNumbers: ["A-2"] }, "oidc-sub-admin")
    expect(await revokedActors()).toEqual([admin.id, admin.id])

    await handle({ intent: "revokeAllCerts", username: "bob" }, "oidc-sub-admin")
    expect(await revokedActors()).toEqual([admin.id, admin.id, admin.id, admin.id])

    await seedCerts(["C-1"])
    await handle({ intent: "revokeAllCertsBatch", usernames: ["bob"] }, "oidc-sub-admin")
    expect(await revokedActors()).toEqual(Array(5).fill(admin.id))
  })

  it("answers 403 and revokes nothing when the sub has no principal", async () => {
    await truncateAll()
    await seedCerts(["N-1"])
    const mutations: AdminUsersMutation[] = [
      { intent: "revokeCert", serialNumber: "N-1" },
      { intent: "revokeAllCerts", username: "bob" },
      { intent: "revokeCertsBatch", serialNumbers: ["N-1"] },
      { intent: "revokeAllCertsBatch", usernames: ["bob"] },
    ]
    for (const mutation of mutations) {
      const refusal = await handle(mutation, "unknown-sub")
      expect(refusal).toBeInstanceOf(Response)
      expect((refusal as Response).status).toBe(403)
    }
    const cert = await testRunEffect(
      Effect.gen(function* () {
        const certRepo = yield* CertificateRepo
        return yield* certRepo.findBySerial("N-1")
      }),
    )
    expect(cert?.revokedAt).toBeNull()
    expect(cert?.revokeState).not.toBe("pending")
    expect(await revokedActors()).toEqual([])
  })

  const auditActors = () =>
    testRunEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql<{ eventType: string; actorId: string | null }>`
          SELECT event_type, actor_id FROM audit_events
          WHERE event_type IN ('user.revoked', 'cert.revoked')
          ORDER BY event_type`
      }),
    )

  const revokedBys = () =>
    testRunEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ revokedBy: string }>`SELECT revoked_by FROM user_revocations`
        return rows.map((r) => r.revokedBy)
      }),
    )

  const revokeBob: AdminUsersMutation = { intent: "revokeUser", username: "bob", email: "bob@example.com" }

  it("records the principal UUID on user.revoked and each cert.revoked of a revokeUser", async () => {
    await truncateAll()
    const admin = await seedAdmin()
    await seedCerts(["U-1", "U-2"])

    const revocation = await handle(revokeBob, "oidc-sub-admin")
    expect(revocation).toMatchObject({ success: true })

    expect(await auditActors()).toEqual([
      { eventType: "cert.revoked", actorId: admin.id },
      { eventType: "cert.revoked", actorId: admin.id },
      { eventType: "user.revoked", actorId: admin.id },
    ])
    // user_revocations.revoked_by keeps the admin's sub (the plan's non-goal).
    expect(await revokedBys()).toEqual(["oidc-sub-admin"])
  })

  it("answers 403 to revokeUser and touches nothing when the sub has no principal", async () => {
    await truncateAll()
    await seedCerts(["R-1"])
    const calls: string[] = []
    const recording = (prefix: string) =>
      new Proxy(
        {},
        {
          // Only string keys are service methods; `then` stays absent so nothing takes the fake for a promise.
          get: (_target, method) =>
            typeof method !== "string" || method === "then"
              ? undefined
              : () => {
                  calls.push(`${prefix}.${method}`)
                  return Effect.void
                },
        },
      )
    const spies = Layer.mergeAll(
      Layer.succeed(UserManager, recording("UserManager") as any),
      Layer.succeed(CertManager, recording("CertManager") as any),
      AuditServiceLive,
    )

    const refusal = await testRunEffect(handleAdminUsersMutation(revokeBob, "unknown-sub").pipe(Effect.provide(spies)))
    expect(refusal).toBeInstanceOf(Response)
    expect((refusal as Response).status).toBe(403)

    expect(calls).toEqual([])
    expect(await auditActors()).toEqual([])
    expect(await revokedBys()).toEqual([])
    const cert = await testRunEffect(
      Effect.gen(function* () {
        const certRepo = yield* CertificateRepo
        return yield* certRepo.findBySerial("R-1")
      }),
    )
    expect(cert?.revokedAt).toBeNull()
    expect(cert?.revokeState).not.toBe("pending")
  })
})
