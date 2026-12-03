// @vitest-environment node
import { describe, expect, it, beforeEach } from "vitest"
import { it as effectIt } from "@effect/vitest"
import { Deferred, Effect, Fiber, Layer, Ref, TestClock } from "effect"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { ClientCaTrust, clientCaTrustOf } from "~/lib/services/ClientCaTrust.server"
import { CertificateRepo, CertificateRepoError } from "~/lib/services/CertificateRepo.server"
import { CertRevealRepo } from "~/lib/services/CertRevealRepo.server"
import { CertManager } from "~/lib/services/CertManager.server"
import {
  consumeReveal,
  findPendingClaim,
  nameDeviceFromReveal,
  presentedMatchesCert,
  reissueClaimLink,
  resolveReveal,
} from "./cert-reveal.server"
import { hashToken } from "~/lib/crypto.server"
import { testRunEffect, truncateAll } from "~/test/test-runtime"

/**
 * Seed a cert plus a reveal token for a freshly issued replacement, the state
 * the world is in between "user clicked Renew" and "user opened the email".
 */
const seedRenewal = (opts: { oldSerial: string | null; username?: string }) =>
  Effect.gen(function* () {
    const certRepo = yield* CertificateRepo
    const revealRepo = yield* CertRevealRepo
    const cert = yield* CertManager
    const username = opts.username ?? "alice"
    const email = `${username}@example.com`

    if (opts.oldSerial) {
      yield* certRepo.store({
        username,
        email,
        serialNumber: opts.oldSerial,
        issuedAt: new Date(Date.now() - 60 * 86_400_000),
        expiresAt: new Date(Date.now() + 5 * 86_400_000),
      })
    }

    // Mint a real p12 + password so the reveal resolves to "ok".
    const renewalId = `renewal-${opts.oldSerial ?? "new"}`
    yield* cert.issueCertAndP12(email, renewalId)
    const { token } = yield* revealRepo.create({
      renewalId,
      email,
      username,
      expiresAt: new Date(Date.now() + 86_400_000),
      renewedFromSerial: opts.oldSerial,
    })
    return token
  })

const readCert = (serialNumber: string) =>
  Effect.gen(function* () {
    const repo = yield* CertificateRepo
    return yield* repo.findBySerial(serialNumber)
  })

beforeEach(async () => {
  await truncateAll()
})

describe("consumeReveal", () => {
  it("revokes the superseded cert once the replacement is in the user's hands", async () => {
    const token = await testRunEffect(seedRenewal({ oldSerial: "SN-PREV" }))

    expect((await testRunEffect(consumeReveal(token))).consumed).toBe(true)

    const old = await testRunEffect(readCert("SN-PREV"))
    expect(old?.revokeState).toBe("completed")
    expect(old?.revokedAt).not.toBeNull()
  })

  it("leaves other certs alone when the issuance was not a renewal", async () => {
    await testRunEffect(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store({
          username: "alice",
          email: "alice@example.com",
          serialNumber: "SN-UNRELATED",
          issuedAt: new Date(),
          expiresAt: new Date(Date.now() + 90 * 86_400_000),
        })
      }),
    )
    const token = await testRunEffect(seedRenewal({ oldSerial: null }))

    expect((await testRunEffect(consumeReveal(token))).consumed).toBe(true)
    expect((await testRunEffect(readCert("SN-UNRELATED")))?.revokedAt).toBeNull()
  })

  it("stamps the reveal so the hand-over is auditable", async () => {
    const token = await testRunEffect(seedRenewal({ oldSerial: null }))
    await testRunEffect(consumeReveal(token))

    const row = await testRunEffect(
      Effect.gen(function* () {
        const repo = yield* CertRevealRepo
        return yield* repo.findByTokenHash(hashToken(token))
      }),
    )
    expect(row?.revealedAt).not.toBeNull()
  })

  it("reports nothing revealed for an unknown token", async () => {
    expect((await testRunEffect(consumeReveal("not-a-real-token"))).consumed).toBe(false)
  })

  it("still hands over the password when revoking the old cert fails", async () => {
    const token = await testRunEffect(seedRenewal({ oldSerial: "SN-STUCK" }))

    // Losing a revocation is recoverable; losing the password is not — it
    // exists nowhere else once consumed.
    const revealed = await testRunEffect(
      consumeReveal(token).pipe(
        Effect.provideService(CertManager, {
          getP12Password: () => Effect.succeed("hunter2"),
          getP12: () => Effect.succeed(Buffer.from("p12")),
          consumeP12Password: () => Effect.void,
          revokeCert: () => Effect.fail(new Error("vault down")),
        } as never),
      ),
    )

    expect(revealed.consumed).toBe(true)
    expect(revealed.password).not.toBeNull()
    const old = await testRunEffect(readCert("SN-STUCK"))
    expect(old?.revokeState).toBe("failed")
    expect(old?.revokedAt).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Claim-time device naming (the QR flow's second half)
// ---------------------------------------------------------------------------

/** Seed a NEW-device reveal (no predecessor) whose row carries the serial. */
const seedNamedable = (opts: { serial?: string | null; username?: string } = {}) =>
  Effect.gen(function* () {
    const certRepo = yield* CertificateRepo
    const revealRepo = yield* CertRevealRepo
    const cert = yield* CertManager
    const username = opts.username ?? "alice"
    const email = `${username}@example.com`
    const serial = opts.serial === undefined ? "SN-QR-1" : opts.serial

    if (serial) {
      yield* certRepo.store({
        username,
        email,
        serialNumber: serial,
        issuedAt: new Date(),
        expiresAt: new Date(Date.now() + 365 * 86_400_000),
      })
    }
    const renewalId = `renewal-qr-${serial ?? "none"}`
    yield* cert.issueCertAndP12(email, renewalId)
    const { token } = yield* revealRepo.create({
      renewalId,
      email,
      username,
      expiresAt: new Date(Date.now() + 86_400_000),
      serialNumber: serial,
    })
    return { token, serial }
  })

describe("nameDeviceFromReveal", () => {
  beforeEach(async () => {
    await truncateAll()
  })

  it("names the cert while the token is live, trimming and capping the label", async () => {
    const { token, serial } = await testRunEffect(seedNamedable() as Effect.Effect<any, unknown, never>)
    const result = await testRunEffect(
      nameDeviceFromReveal(token, `  Pixel 9  ${"x".repeat(100)}`) as Effect.Effect<any, unknown, never>,
    )
    expect(result.named).toBe(true)
    expect(result.label.length).toBeLessThanOrEqual(64)
    const cert = await testRunEffect(readCert(serial!) as Effect.Effect<any, unknown, never>)
    expect(cert!.label).toBe(result.label)
  })

  it("still names after the password was revealed (natural setup order)", async () => {
    const { token, serial } = await testRunEffect(seedNamedable() as Effect.Effect<any, unknown, never>)
    await testRunEffect(consumeReveal(token) as Effect.Effect<unknown, unknown, never>)
    const result = await testRunEffect(nameDeviceFromReveal(token, "Pixel 9") as Effect.Effect<any, unknown, never>)
    expect(result).toMatchObject({ named: true, label: "Pixel 9" })
    const cert = await testRunEffect(readCert(serial!) as Effect.Effect<any, unknown, never>)
    expect(cert!.label).toBe("Pixel 9")
  })

  it("refuses an invalid token and an empty label", async () => {
    expect(
      await testRunEffect(nameDeviceFromReveal("nope", "Pixel") as Effect.Effect<any, unknown, never>),
    ).toMatchObject({ named: false, reason: "invalid" })
    const { token } = await testRunEffect(seedNamedable() as Effect.Effect<any, unknown, never>)
    expect(await testRunEffect(nameDeviceFromReveal(token, "   ") as Effect.Effect<any, unknown, never>)).toMatchObject(
      { named: false, reason: "empty" },
    )
  })

  it("refuses rows minted before the serial column (unnameable, not a crash)", async () => {
    const { token } = await testRunEffect(seedNamedable({ serial: null }) as Effect.Effect<any, unknown, never>)
    expect(
      await testRunEffect(nameDeviceFromReveal(token, "Pixel") as Effect.Effect<any, unknown, never>),
    ).toMatchObject({ named: false, reason: "unnameable" })
  })
})

describe("claimed platform capture", () => {
  const IPHONE_UA =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
  const MAC_UA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"

  beforeEach(async () => {
    await truncateAll()
  })

  it("records the claiming device's kind from the UA when naming, in its own column", async () => {
    const { token, serial } = await testRunEffect(seedNamedable() as Effect.Effect<any, unknown, never>)
    await testRunEffect(nameDeviceFromReveal(token, "perso", IPHONE_UA) as Effect.Effect<any, unknown, never>)
    const cert = await testRunEffect(readCert(serial!) as Effect.Effect<any, unknown, never>)
    // The label is the user's word; the platform is the server's observation.
    expect(cert?.label).toBe("perso")
    expect(cert?.claimedPlatform).toBe("iPhone")
  })

  it("records the platform on reveal even when the user never names the device", async () => {
    const { token, serial } = await testRunEffect(seedNamedable() as Effect.Effect<any, unknown, never>)
    expect((await testRunEffect(consumeReveal(token, IPHONE_UA) as Effect.Effect<any, unknown, never>)).consumed).toBe(
      true,
    )
    const cert = await testRunEffect(readCert(serial!) as Effect.Effect<any, unknown, never>)
    expect(cert?.claimedPlatform).toBe("iPhone")
  })

  it("keeps the FIRST observation — a later visit cannot rewrite what claimed the cert", async () => {
    const { token, serial } = await testRunEffect(seedNamedable() as Effect.Effect<any, unknown, never>)
    expect((await testRunEffect(consumeReveal(token, IPHONE_UA) as Effect.Effect<any, unknown, never>)).consumed).toBe(
      true,
    )
    // Naming later from a different browser must not overwrite the platform.
    await testRunEffect(nameDeviceFromReveal(token, "perso", MAC_UA) as Effect.Effect<any, unknown, never>)
    const cert = await testRunEffect(readCert(serial!) as Effect.Effect<any, unknown, never>)
    expect(cert?.label).toBe("perso")
    expect(cert?.claimedPlatform).toBe("iPhone")
  })

  it("stores nothing when the UA says nothing recognisable", async () => {
    const { token, serial } = await testRunEffect(seedNamedable() as Effect.Effect<any, unknown, never>)
    await testRunEffect(nameDeviceFromReveal(token, "mystery box", "curl/8.6.0") as Effect.Effect<any, unknown, never>)
    const cert = await testRunEffect(readCert(serial!) as Effect.Effect<any, unknown, never>)
    expect(cert?.claimedPlatform).toBeNull()
  })
})

describe("consumeReveal — disclosure is burn-scoped", () => {
  beforeEach(async () => {
    await truncateAll()
  })

  it("hands the password out exactly once: with the burn, never again", async () => {
    const { token } = await testRunEffect(seedNamedable() as Effect.Effect<any, unknown, never>)
    const first = await testRunEffect(consumeReveal(token))
    expect(first.consumed).toBe(true)
    expect(typeof first.password).toBe("string")
    expect((first.password as string).length).toBeGreaterThan(0)

    // Second consume: already burned — no password, not even a hint.
    const second = await testRunEffect(consumeReveal(token))
    expect(second.consumed).toBe(false)
    expect(second.password).toBeNull()
  })
})

describe("resuming an interrupted device setup", () => {
  beforeEach(async () => {
    await truncateAll()
  })

  it("reports a pending claim while the password is unburned, and hands back a working link", async () => {
    const { token } = await testRunEffect(seedNamedable() as Effect.Effect<any, unknown, never>)

    const pending = await testRunEffect(findPendingClaim("alice") as Effect.Effect<any, unknown, never>)
    expect(pending).not.toBeNull()

    const reissued = await testRunEffect(reissueClaimLink("alice") as Effect.Effect<any, unknown, never>)
    expect(reissued).not.toBeNull()
    // A DIFFERENT token (the original is stored only as a hash and is
    // unrecoverable) that nonetheless resolves to the same live certificate.
    expect(reissued.token).not.toBe(token)
    const resolved = await testRunEffect(resolveReveal(reissued.token) as Effect.Effect<any, unknown, never>)
    expect(resolved.state).toBe("ok")
    // ...and it does NOT extend the window the credential was granted for.
    expect(reissued.expiresAt).toBe(pending.expiresAt)
  })

  it("stops offering the setup once the password has been burned", async () => {
    const { token } = await testRunEffect(seedNamedable() as Effect.Effect<any, unknown, never>)
    await testRunEffect(consumeReveal(token) as Effect.Effect<any, unknown, never>)

    // The link can no longer finish the job, so it is not offered as resumable.
    expect(await testRunEffect(findPendingClaim("alice") as Effect.Effect<any, unknown, never>)).toBeNull()
    expect(await testRunEffect(reissueClaimLink("alice") as Effect.Effect<any, unknown, never>)).toBeNull()
  })

  it("never leaks another user's pending setup", async () => {
    await testRunEffect(seedNamedable({ username: "alice" }) as Effect.Effect<any, unknown, never>)
    expect(await testRunEffect(findPendingClaim("mallory") as Effect.Effect<any, unknown, never>)).toBeNull()
    expect(await testRunEffect(reissueClaimLink("mallory") as Effect.Effect<any, unknown, never>)).toBeNull()
  })
})

describe("a revoked setup stops being resumable", () => {
  beforeEach(async () => {
    await truncateAll()
  })

  it("drops the pending claim once its certificate is revoked", async () => {
    const { serial } = await testRunEffect(seedNamedable() as Effect.Effect<any, unknown, never>)
    expect(await testRunEffect(findPendingClaim("alice") as Effect.Effect<any, unknown, never>)).not.toBeNull()

    await testRunEffect(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.markRevokePending(serial!, "alice")
        yield* repo.markRevokeCompleted(serial!)
      }) as Effect.Effect<any, unknown, never>,
    )

    // Offering it would hand out a link that downloads a dead certificate.
    expect(await testRunEffect(findPendingClaim("alice") as Effect.Effect<any, unknown, never>)).toBeNull()
    expect(await testRunEffect(reissueClaimLink("alice") as Effect.Effect<any, unknown, never>)).toBeNull()
  })
})

describe("consumeReveal — a metadata failure never costs the password", () => {
  const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"

  it("still hands over the password when recording the claiming platform fails", async () => {
    const { token } = await testRunEffect(seedNamedable() as Effect.Effect<any, unknown, never>)

    const revealed = await testRunEffect(
      consumeReveal(token, IPHONE_UA).pipe(
        Effect.provideServiceEffect(
          CertificateRepo,
          Effect.map(CertificateRepo, (repo) => ({
            ...repo,
            setClaimedPlatform: () => Effect.fail(new CertificateRepoError({ message: "db down" })),
          })),
        ),
      ) as Effect.Effect<any, unknown, never>,
    )

    expect(revealed.consumed).toBe(true)
    expect(revealed.password).not.toBeNull()
  })

  it("also names the device when recording the platform fails", async () => {
    const { token, serial } = await testRunEffect(seedNamedable() as Effect.Effect<any, unknown, never>)

    const named = await testRunEffect(
      nameDeviceFromReveal(token, "perso", IPHONE_UA).pipe(
        Effect.provideServiceEffect(
          CertificateRepo,
          Effect.map(CertificateRepo, (repo) => ({
            ...repo,
            setClaimedPlatform: () => Effect.die(new RangeError("bad row")),
          })),
        ),
      ) as Effect.Effect<any, unknown, never>,
    )

    expect(named.named).toBe(true)
    const cert = await testRunEffect(readCert(serial!) as Effect.Effect<any, unknown, never>)
    expect(cert?.label).toBe("perso")
  })
})

describe("presentedMatchesCert", () => {
  // The fixture certificate canonicalizes to serial "a1b2c3d4e5f".
  const PEM = readFileSync(
    fileURLToPath(new URL("../../test/fixtures/client-cert-fixture.pem", import.meta.url)),
    "utf8",
  )
  const XFCC = `Cert="${encodeURIComponent(PEM)}"`
  const WANT = "0a:1b:2c:3d:4e:5f"

  const trust = (verdict: "issued" | "not-issued" | "unknown") =>
    Layer.succeed(
      ClientCaTrust,
      clientCaTrustOf(() => Effect.succeed(verdict)),
    )
  const repo = (row: { revokedAt: string | null } | null | Effect.Effect<never, CertificateRepoError>) =>
    Layer.succeed(CertificateRepo, {
      findBySerialCanonical: () => (Effect.isEffect(row) ? row : Effect.succeed(row)),
    } as never)
  const check = (
    xfcc: string | null,
    expected: string | null,
    ca: "issued" | "not-issued" | "unknown" = "issued",
    row: Parameters<typeof repo>[0] = { revokedAt: null },
  ) =>
    testRunEffect(
      presentedMatchesCert(xfcc, expected).pipe(Effect.provide(Layer.mergeAll(repo(row), trust(ca)))) as Effect.Effect<
        boolean | null,
        never,
        never
      >,
    )

  it("is true for the expected, CA-signed, unrevoked certificate (any serial spelling)", async () => {
    expect(await check(XFCC, WANT)).toBe(true)
    expect(await check(XFCC, "A1B2C3D4E5F")).toBe(true)
  })

  it("is false for another certificate, which the old revoked one is", async () => {
    expect(await check(XFCC, "0f:ff:ff")).toBe(false)
  })

  it("is false when the expected certificate itself has been revoked, or another CA signed it", async () => {
    expect(await check(XFCC, WANT, "issued", { revokedAt: "2026-09-23T16:22:23.000Z" })).toBe(false)
    expect(await check(XFCC, WANT, "not-issued")).toBe(false)
  })

  it("is null when nothing can be told: no certificate, no expectation, CA unknown, lookup failed", async () => {
    expect(await check(null, WANT)).toBeNull()
    expect(await check('Cert="not-a-pem"', WANT)).toBeNull()
    expect(await check(XFCC, null)).toBeNull()
    expect(await check(XFCC, "")).toBeNull()
    expect(await check(XFCC, WANT, "unknown")).toBeNull()
    expect(await check(XFCC, WANT, "issued", Effect.fail(new CertificateRepoError({ message: "db down" })))).toBeNull()
  })

  effectIt.effect("is null, without waiting, when the CA check outlasts 300 ms, and the check still finishes", () =>
    Effect.gen(function* () {
      const caAnswers = yield* Deferred.make<void>()
      const finished = yield* Ref.make(false)
      const slowCa = Layer.succeed(
        ClientCaTrust,
        clientCaTrustOf(() =>
          Deferred.await(caAnswers).pipe(Effect.zipRight(Ref.set(finished, true)), Effect.as("issued" as const)),
        ),
      )
      const run = presentedMatchesCert(XFCC, WANT).pipe(
        Effect.provide(Layer.mergeAll(repo({ revokedAt: null }), slowCa)),
      )

      const first = yield* Effect.fork(run)
      yield* TestClock.adjust("300 millis")
      expect(yield* Fiber.join(first)).toBeNull()

      yield* Deferred.succeed(caAnswers, undefined)
      yield* Effect.yieldNow()
      expect(yield* Ref.get(finished)).toBe(true)
    }),
  )

  it("is true when the replacement's row was never stored (storing it is best-effort)", async () => {
    expect(await check(XFCC, WANT, "issued", null)).toBe(true)
  })
})
