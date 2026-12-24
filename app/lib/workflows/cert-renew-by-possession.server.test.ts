// @vitest-environment node
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"
import { Deferred, Effect, Fiber, Layer, ManagedRuntime, TestClock, TestContext } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import * as crypto from "node:crypto"
import forge from "node-forge"
import { TestAppLayer } from "~/test/test-runtime"
import { config } from "~/lib/config.server"
import { AuditService, AuditServiceLive } from "~/lib/governance/AuditService.server"
import { CertificateRepo } from "~/lib/services/CertificateRepo.server"
import { CertManager, CertManagerError, CertPemIssuer } from "~/lib/services/CertManager.server"
import { CertRenewalRequestRepoLive } from "~/lib/services/CertRenewalRequestRepo.server"
import { ClientCaTrust, clientCaTrustOf } from "~/lib/services/ClientCaTrust.server"
import {
  approveRequest,
  collectRenewal,
  confirmRenewal,
  denyRequest,
  requestRenewal,
  type CollectOutcome,
  type PresentedCredentials,
} from "./cert-renew-by-possession.server"

vi.mock("~/lib/config.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/lib/config.server")>()
  return { ...actual, config: { ...actual.config, gatewayKey: "gateway-key", certRenewDueDays: 14 } }
})

vi.setConfig({ testTimeout: 30_000, hookTimeout: 90_000 })

// The live audit service, so that the events can be read back.
const runtime = ManagedRuntime.make(
  Layer.mergeAll(CertRenewalRequestRepoLive, AuditServiceLive).pipe(Layer.provideMerge(TestAppLayer)),
)
type Services = ManagedRuntime.ManagedRuntime.Context<typeof runtime>
const run = <A, E>(effect: Effect.Effect<A, E, Services>) => runtime.runPromise(effect)

const DAY = 86_400_000
const SERIAL = "1a:2b:3c:4d"
const keys = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
})

const xfccOf = (pem: string) => `Hash=abc;Cert="${encodeURIComponent(pem)}"`

function certificate(serial: string, notAfter = new Date(Date.now() + 10 * DAY)) {
  const cert = forge.pki.createCertificate()
  cert.publicKey = forge.pki.publicKeyFromPem(keys.publicKey)
  cert.serialNumber = serial.replace(/:/g, "")
  cert.validity.notBefore = new Date(Date.now() - 80 * DAY)
  cert.validity.notAfter = notAfter
  const name = [{ name: "commonName", value: "alice@example.com" }]
  cert.setSubject(name)
  cert.setIssuer(name)
  cert.sign(forge.pki.privateKeyFromPem(keys.privateKey), forge.md.sha256.create())
  return forge.pki.certificateToPem(cert)
}

const OLD_CERT = certificate(SERIAL)
const as = (pem: string): PresentedCredentials => ({ gatewayKey: "gateway-key", xfcc: xfccOf(pem) })
const old = as(OLD_CERT)

const storeCert = (cert: Partial<Parameters<typeof CertificateRepo.Service.store>[0]> & { serialNumber: string }) =>
  run(
    Effect.flatMap(CertificateRepo, (repo) =>
      repo.store({
        userId: "alice",
        username: "alice",
        email: "alice@example.com",
        issuedAt: new Date(Date.now() - 80 * DAY),
        expiresAt: new Date(Date.now() + 10 * DAY),
        ...cert,
      }),
    ),
  )

const seed = (options: { expiresInDays?: number; issuedDaysAgo?: number; userId?: string | null } = {}) =>
  storeCert({
    serialNumber: SERIAL,
    label: "laptop",
    userId: options.userId === undefined ? "alice" : options.userId,
    issuedAt: new Date(Date.now() - (options.issuedDaysAgo ?? 80) * DAY),
    expiresAt: new Date(Date.now() + (options.expiresInDays ?? 10) * DAY),
  })

const query = (statement: string) =>
  run(Effect.flatMap(SqlClient.SqlClient, (sql) => sql.unsafe<Record<string, unknown>>(statement)))

const certRow = (serial: string) => run(Effect.flatMap(CertificateRepo, (repo) => repo.findBySerial(serial)))
const successorRows = () => query(`SELECT * FROM user_certificates WHERE renewed_from_serial = '${SERIAL}'`)
const auditTypes = () =>
  run(Effect.flatMap(AuditService, (a) => a.query({ limit: 100 }))).then((events) => events.map((e) => e.eventType))
const expireRequests = () => query("UPDATE cert_renewal_requests SET expires_at = NOW() - INTERVAL '1 second'")

const request = (credentials = old) => run(requestRenewal(credentials, "203.0.113.7"))

async function created() {
  const outcome = await request()
  if (outcome._tag !== "Created") throw new Error(`request answered ${outcome._tag}`)
  return outcome
}

async function approved() {
  const opened = await created()
  await run(approveRequest(opened.requestId, "alice"))
  return opened
}

const collect = (opened: { requestId: string; collectSecret: string | null }, credentials = old) =>
  run(collectRenewal(credentials, opened.requestId, opened.collectSecret))

function issued(outcome: CollectOutcome) {
  if (outcome._tag !== "Issued") throw new Error(`collect answered ${outcome._tag}`)
  return outcome
}

async function renewed() {
  const successor = issued(await collect(await approved()))
  return { successor, credentials: as(successor.certificate) }
}

beforeEach(async () => {
  await query("TRUNCATE cert_renewal_requests, user_certificates, audit_events, principals RESTART IDENTITY CASCADE")
})

afterAll(async () => {
  await runtime.dispose()
})

describe("requestRenewal", () => {
  it("opens a request inside the due window", async () => {
    await seed()

    const outcome = await created()

    expect(outcome.requestId).toMatch(/^[0-9a-f]{32}$/)
    expect(outcome.userCode).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ]{3}-[BCDFGHJKLMNPQRSTVWXZ]{3}$/)
    expect(outcome.approveUrl).toBe(`${config.homeUrl}/cert/approve/${outcome.requestId}`)
    expect(await auditTypes()).toContain("cert.renewal_requested")
  })

  it("answers not_due with the date it becomes due", async () => {
    await seed({ expiresInDays: 30 })

    const outcome = await request()

    expect(outcome._tag).toBe("NotDue")
    const dueDate = outcome._tag === "NotDue" ? outcome.dueDate.getTime() : 0
    expect(Math.round((dueDate - Date.now()) / DAY)).toBe(16)
  })

  it("answers cooldown for a certificate issued within 24 hours", async () => {
    await seed({ issuedDaysAgo: 0 })

    expect((await request())._tag).toBe("Cooldown")
  })

  it("answers request_pending while one is live, and not once it has expired", async () => {
    await seed()
    await created()

    expect((await request())._tag).toBe("RequestPending")

    await expireRequests()
    expect((await request())._tag).toBe("Created")
  })

  it("refuses a certificate another CA signed, such as break-glass", async () => {
    await seed()

    const outcome = await run(
      requestRenewal(old, null).pipe(
        Effect.provideService(
          ClientCaTrust,
          clientCaTrustOf(() => Effect.succeed("not-issued")),
        ),
      ),
    )

    expect(outcome).toEqual({ _tag: "Unauthorized" })
    expect(await auditTypes()).toContain("cert.renewal_refused")
  })

  it.each([
    ["an unknown serial", async () => {}],
    ["a row without an owner", () => seed({ userId: null })],
    ["a revoked certificate", () => seed().then(() => query("UPDATE user_certificates SET revoked_at = NOW()"))],
    [
      "a certificate being revoked",
      () => seed().then(() => query("UPDATE user_certificates SET revoke_state = 'pending'")),
    ],
    ["an expired row", () => seed({ expiresInDays: -1 })],
  ] as Array<[string, () => Promise<unknown>]>)("refuses %s", async (_case, arrange) => {
    await arrange()

    expect(await request()).toEqual({ _tag: "Unauthorized" })
  })

  it("refuses a certificate past its own validity", async () => {
    await seed()

    const expired = certificate(SERIAL, new Date(Date.now() - DAY))

    expect(await request(as(expired))).toEqual({ _tag: "Unauthorized" })
  })
})

describe("approveRequest and denyRequest", () => {
  it("audits the owner as the actor when they have a principal", async () => {
    await query(`INSERT INTO principals (id, principal_type, external_id, display_name)
                 VALUES ('p-alice', 'user', 'alice', 'Alice')`)
    await seed()
    const opened = await created()

    await run(approveRequest(opened.requestId, "alice"))

    const events = await run(Effect.flatMap(AuditService, (a) => a.query({ eventType: "cert.renewal_approved" })))
    expect(events.map((e) => e.actorId)).toEqual(["p-alice"])
  })

  it("approves once, restarting the time to collect", async () => {
    await seed()
    const opened = await created()
    await query("UPDATE cert_renewal_requests SET expires_at = NOW() + INTERVAL '1 minute'")

    expect(await run(approveRequest(opened.requestId, "alice"))).toEqual({ _tag: "Decided" })
    expect(await run(approveRequest(opened.requestId, "alice"))).toEqual({ _tag: "NotPending", state: "approved" })

    const [row] = await query("SELECT * FROM cert_renewal_requests")
    const approvedFor = new Date(row.expiresAt as Date).getTime() - new Date(row.approvedAt as Date).getTime()
    expect(approvedFor).toBe(10 * 60_000)
    expect(await auditTypes()).toContain("cert.renewal_approved")
  })

  it("answers NotFound to another user and for an unknown id", async () => {
    await seed()
    const opened = await created()

    expect(await run(approveRequest(opened.requestId, "mallory"))).toEqual({ _tag: "NotFound" })
    expect(await run(denyRequest("nope", "alice"))).toEqual({ _tag: "NotFound" })
    expect((await collect(opened))._tag).toBe("Pending")
  })

  it("denies, and leaves nothing to collect", async () => {
    await seed()
    const opened = await created()

    expect(await run(denyRequest(opened.requestId, "alice"))).toEqual({ _tag: "Decided" })

    expect(await collect(opened)).toEqual({ _tag: "Gone", reason: "denied" })
    expect(await auditTypes()).toContain("cert.renewal_denied")
  })

  it("refuses a request past its expiry", async () => {
    await seed()
    const opened = await created()
    await expireRequests()

    expect(await run(approveRequest(opened.requestId, "alice"))).toEqual({ _tag: "NotPending", state: "expired" })
  })
})

describe("collectRenewal", () => {
  it("hands the successor out once and stores its row", async () => {
    await seed()
    const opened = await approved()

    const successor = issued(await collect(opened))

    expect(successor.privateKey).toContain("PRIVATE KEY")
    expect(await certRow(successor.serial)).toMatchObject({
      userId: "alice",
      email: "alice@example.com",
      label: "laptop",
      renewedFromSerial: SERIAL,
    })
    expect(await collect(opened)).toEqual({ _tag: "Gone", reason: "collected" })
    expect(await auditTypes()).toContain("cert.issued")
    expect((await certRow(SERIAL))?.revokedAt).toBeNull()
  })

  it("yields one successor to two concurrent collects", async () => {
    await seed()
    const opened = await approved()

    const outcomes = await Promise.all([collect(opened), collect(opened)])

    expect(outcomes.map((o) => o._tag).sort()).toEqual(["Gone", "Issued"])
    expect(await successorRows()).toHaveLength(1)
  })

  it("answers expired past the request's expiry", async () => {
    await seed()
    const opened = await approved()
    await expireRequests()

    expect(await collect(opened)).toEqual({ _tag: "Gone", reason: "expired" })
  })

  it("refuses a missing or wrong collect secret", async () => {
    await seed()
    const opened = await approved()

    expect(await collect({ ...opened, collectSecret: null })).toEqual({ _tag: "Unauthorized" })
    expect(await collect({ ...opened, collectSecret: "wrong" })).toEqual({ _tag: "Unauthorized" })
  })

  it("refuses another certificate of the same user", async () => {
    await seed()
    const opened = await approved()
    await storeCert({ serialNumber: "5e:6f" })

    expect(await collect(opened, as(certificate("5e:6f")))).toEqual({ _tag: "Unauthorized" })
  })

  it("answers cooldown when a renewal happened since the request", async () => {
    await seed()
    const opened = await approved()
    await storeCert({ serialNumber: "77:88", issuedAt: new Date(), renewedFromSerial: SERIAL })

    expect((await collect(opened))._tag).toBe("Cooldown")
  })

  /** Collect with the CA's revocations recorded, and the given fault injected. */
  async function collectWith(
    opened: { requestId: string; collectSecret: string },
    fault: { duringIssue?: string; storeFails?: boolean; revokeHangs?: boolean },
  ) {
    const revoked: string[] = []
    // `revokeCalled`, when given, is completed as the CA is asked to revoke, which then never answers.
    const collect = (revokeCalled?: Deferred.Deferred<void>) =>
      Effect.gen(function* () {
        const issuer = yield* CertPemIssuer
        const repo = yield* CertificateRepo
        const manager = yield* CertManager
        const sql = yield* SqlClient.SqlClient
        return yield* collectRenewal(old, opened.requestId, opened.collectSecret).pipe(
          Effect.provideService(CertPemIssuer, {
            issuePem: (email) =>
              issuer
                .issuePem(email)
                .pipe(
                  Effect.tap(() =>
                    (fault.duringIssue ? sql.unsafe(fault.duringIssue) : Effect.void).pipe(Effect.orDie),
                  ),
                ),
          }),
          Effect.provideService(CertificateRepo, {
            ...repo,
            store: fault.storeFails
              ? () => Effect.fail({ _tag: "CertificateRepoError", message: "disk full" } as never)
              : repo.store,
          }),
          Effect.provideService(CertManager, {
            ...manager,
            revokeCert: (serial) =>
              Effect.sync(() => void revoked.push(serial)).pipe(
                Effect.zipRight(
                  revokeCalled
                    ? Deferred.succeed(revokeCalled, undefined).pipe(Effect.zipRight(Effect.never))
                    : Effect.void,
                ),
              ),
          }),
        )
      })
    const outcome = await run(fault.revokeHangs ? withHungRevoke(collect) : collect())
    return { outcome, revoked }
  }

  /**
   * Runs a collect on the test clock whose revocation never answers: once the
   * CA is asked to revoke and the revoke's timeout is waiting, moves the clock
   * past 15 seconds.
   */
  const withHungRevoke = <A, E, R>(collect: (revokeCalled: Deferred.Deferred<void>) => Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      // The guard checks validity against the clock, which starts at 1970.
      yield* TestClock.setTime(Date.now())
      const revokeCalled = yield* Deferred.make<void>()
      const fiber = yield* Effect.fork(collect(revokeCalled))
      yield* Deferred.await(revokeCalled)
      while ((yield* TestClock.sleeps()).length === 0) yield* Effect.yieldNow()
      yield* TestClock.adjust("15 seconds")
      return yield* Fiber.join(fiber)
    }).pipe(Effect.provide(TestContext.TestContext))

  it("revokes the new serial and returns no key when the row cannot be stored", async () => {
    await seed()
    const opened = await approved()

    const { outcome, revoked } = await collectWith(opened, { storeFails: true })

    expect(outcome).toEqual({ _tag: "IssueFailed" })
    expect(revoked).toHaveLength(1)
    expect(await successorRows()).toHaveLength(0)
    const [row] = await query("SELECT * FROM cert_renewal_requests")
    expect(row.state).toBe("approved")
  })

  it.each([
    ["expires", "UPDATE user_certificates SET expires_at = NOW() - INTERVAL '1 second'"],
    ["is being revoked", "UPDATE user_certificates SET revoke_state = 'pending'"],
  ])("revokes the successor when the predecessor %s during issuance", async (_case, statement) => {
    await seed()
    const opened = await approved()

    const { outcome, revoked } = await collectWith(opened, { duringIssue: statement })

    expect(outcome).toEqual({ _tag: "Unauthorized" })
    expect(revoked).toHaveLength(1)
    expect(await successorRows()).toHaveLength(0)
  })

  it("gives up on a hung revocation of a discarded successor after 15 seconds", async () => {
    await seed()
    const opened = await approved()

    const { outcome, revoked } = await collectWith(opened, { storeFails: true, revokeHangs: true })

    expect(outcome).toEqual({ _tag: "IssueFailed" })
    expect(revoked).toHaveLength(1)
  })

  it("leaves the request approved when the CA refuses to issue", async () => {
    await seed()
    const opened = await approved()

    const outcome = await run(
      collectRenewal(old, opened.requestId, opened.collectSecret).pipe(
        Effect.provideService(CertPemIssuer, {
          issuePem: () => Effect.fail(new CertManagerError({ message: "vault down" })),
        }),
      ),
    )

    expect(outcome).toEqual({ _tag: "IssueFailed" })
    expect((await collect(opened))._tag).toBe("Issued")
  })
})

describe("confirmRenewal", () => {
  it("revokes the predecessor once, then answers that it is revoked", async () => {
    await seed()
    const { credentials } = await renewed()

    expect(await run(confirmRenewal(credentials))).toEqual({ _tag: "Revoked" })
    const first = await certRow(SERIAL)
    expect(first?.revokedAt).not.toBeNull()
    expect(await run(confirmRenewal(credentials))).toEqual({ _tag: "Revoked" })
    expect((await certRow(SERIAL))?.revokedAt).toBe(first?.revokedAt)
    expect((await auditTypes()).filter((type) => type === "cert.revoked")).toHaveLength(1)
  })

  it("is refused with the old certificate", async () => {
    await seed()
    await renewed()

    expect(await run(confirmRenewal(old))).toEqual({ _tag: "Unauthorized" })
    expect((await certRow(SERIAL))?.revokedAt).toBeNull()
  })

  it("is refused with a revoked successor, and leaves the predecessor alone", async () => {
    await seed()
    const { successor, credentials } = await renewed()
    await query(`UPDATE user_certificates SET revoked_at = NOW() WHERE serial_number = '${successor.serial}'`)

    expect(await run(confirmRenewal(credentials))).toEqual({ _tag: "Unauthorized" })
    expect(await certRow(SERIAL)).toMatchObject({ revokedAt: null, revokeState: null })
  })

  it("answers revocation_pending when the CA cannot revoke", async () => {
    await seed()
    const { credentials } = await renewed()

    const outcome = await run(
      Effect.gen(function* () {
        const manager = yield* CertManager
        return yield* confirmRenewal(credentials).pipe(
          Effect.provideService(CertManager, {
            ...manager,
            revokeCert: () => Effect.fail(new CertManagerError({ message: "vault down" })),
          }),
        )
      }),
    )

    expect(outcome).toEqual({ _tag: "RevocationPending" })
    expect(await certRow(SERIAL)).toMatchObject({ revokedAt: null, revokeState: "failed" })
  })

  it("answers that an expired predecessor needs no revocation, and does not mark it revoked", async () => {
    await seed()
    const { credentials } = await renewed()
    await query(
      `UPDATE user_certificates SET expires_at = NOW() - INTERVAL '1 second' WHERE serial_number = '${SERIAL}'`,
    )

    expect(await run(confirmRenewal(credentials))).toEqual({ _tag: "Expired" })
    expect(await certRow(SERIAL)).toMatchObject({ revokedAt: null, revokeState: null })
  })

  it("keeps the retry state of a revocation the sweeper gave up on", async () => {
    await seed()
    const { credentials } = await renewed()
    await query(
      `UPDATE user_certificates SET revoke_state = 'failed', revoke_attempts = 9, revoke_next_at = NULL WHERE serial_number = '${SERIAL}'`,
    )
    const before = await auditTypes()

    expect(await run(confirmRenewal(credentials))).toEqual({ _tag: "RevocationPending" })
    const [row] = await query(
      `SELECT revoke_state, revoke_attempts, revoke_next_at FROM user_certificates WHERE serial_number = '${SERIAL}'`,
    )
    expect(row).toMatchObject({ revokeState: "failed", revokeAttempts: 9, revokeNextAt: null })
    expect(await auditTypes()).toEqual(before)
  })
})
