// @vitest-environment node
import { afterAll, beforeEach, describe, expect, it } from "vitest"
import { it as effectIt } from "@effect/vitest"
import { Cause, type Context, Deferred, Effect, Fiber, Layer, Logger, Option, Ref, TestClock } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { disposeTestRuntime, seedTestDb, testRunEffect, truncateAll } from "~/test/test-runtime"
import { ClientCaTrust, clientCaTrustOf } from "~/shared/services/ClientCaTrust.server"
import { CertificateRepo, CertificateRepoError, type UserCertificate } from "~/shared/services/CertificateRepo.server"
import { CertRevealRepo, CertRevealRepoError } from "~/shared/services/CertRevealRepo.server"
import {
  emailOnly,
  isRestricted,
  presentedCertStatus,
  presentedRevokedCert,
  presentedRevokedNotice,
  type PresentedRevokedNotice,
} from "./presented-cert.server"

// The fixture cert canonicalizes to serial "a1b2c3d4e5f"; Vault stores it in colon form.
const FIXTURE_PEM = readFileSync(
  fileURLToPath(new URL("../../test/fixtures/client-cert-fixture.pem", import.meta.url)),
  "utf8",
)
const XFCC = `Cert="${encodeURIComponent(FIXTURE_PEM)}"`
const STORED_SERIAL = "0a:1b:2c:3d:4e:5f"
const REVOKED_AT = "2026-09-23T16:22:23.000Z"

const seedCert = (opts: { username?: string; revokedAt?: string | null; label?: string | null } = {}) =>
  seedTestDb(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const expires = new Date(Date.now() + 30 * 86400_000).toISOString()
      yield* sql`INSERT INTO user_certificates (id, username, email, serial_number, issued_at, expires_at, revoked_at, label)
                 VALUES ('cert-1', ${opts.username ?? "daddy"}, 'daddy@example.com', ${STORED_SERIAL},
                         ${new Date().toISOString()}, ${expires},
                         ${opts.revokedAt === undefined ? REVOKED_AT : opts.revokedAt}, ${opts.label ?? null})`
    }) as Effect.Effect<void, never, never>,
  )

/** The issuer check, stubbed: the pki-client CA signed every certificate, or none. */
const signedByClientCa = Layer.succeed(
  ClientCaTrust,
  clientCaTrustOf(() => Effect.succeed("issued")),
)
const signedByAnotherCa = Layer.succeed(
  ClientCaTrust,
  clientCaTrustOf(() => Effect.succeed("not-issued")),
)
/** No CA could be obtained (Vault down, nothing cached): not the same as another CA. */
const noCaAvailable = Layer.succeed(
  ClientCaTrust,
  clientCaTrustOf(() => Effect.succeed("unknown")),
)

const run = <A>(effect: Effect.Effect<A, never, CertificateRepo | ClientCaTrust | CertRevealRepo>) =>
  testRunEffect(effect)

beforeEach(async () => {
  await truncateAll()
})

afterAll(async () => {
  await disposeTestRuntime()
})

describe("presentedRevokedCert (PGlite)", () => {
  it("is Some for the owner's revoked cert", async () => {
    await seedCert({ label: "iPhone" })
    const hit = await run(presentedRevokedCert(XFCC, "daddy"))
    expect(hit).toEqual(Option.some({ serial: "a1b2c3d4e5f", revokedAt: expect.any(String), label: "iPhone" }))
    expect(Option.getOrThrow(hit).revokedAt).toBe(REVOKED_AT)
  })

  it("is None with no header, an unparsable header, or no signed-in user", async () => {
    await seedCert()
    expect(await run(presentedRevokedCert(null, "daddy"))).toEqual(Option.none())
    expect(await run(presentedRevokedCert('Cert="not-a-pem"', "daddy"))).toEqual(Option.none())
    expect(await run(presentedRevokedCert(XFCC, null))).toEqual(Option.none())
  })

  it("is None for an unrevoked cert", async () => {
    await seedCert({ revokedAt: null })
    expect(await run(presentedRevokedCert(XFCC, "daddy"))).toEqual(Option.none())
  })

  it("is None for another user's revoked cert", async () => {
    await seedCert({ username: "alice" })
    expect(await run(presentedRevokedCert(XFCC, "daddy"))).toEqual(Option.none())
  })

  it("is None for a serial duro does not know", async () => {
    expect(await run(presentedRevokedCert(XFCC, "daddy"))).toEqual(Option.none())
  })

  it("is None for a cert the pki-client CA did not sign", async () => {
    await seedCert()
    expect(await run(presentedRevokedCert(XFCC, "daddy").pipe(Effect.provide(signedByAnotherCa)))).toEqual(
      Option.none(),
    )
  })

  it("maps to the loader-data shape: an object on a hit, null otherwise", async () => {
    await seedCert({ label: null })
    const notice = await run(presentedRevokedNotice(XFCC, "daddy"))
    expect(notice).toEqual({ revokedAt: expect.any(String), label: null, replacedBy: null })
    expect(await run(presentedRevokedNotice(null, "daddy"))).toBeNull()
  })
})

describe("presentedRevokedCert (stubbed services)", () => {
  /** A repo that answers `findBySerialCanonical` with `answer`; nothing else is used. */
  const repoLayer = (answer: Effect.Effect<unknown, CertificateRepoError>) =>
    Layer.succeed(CertificateRepo, { findBySerialCanonical: () => answer } as never)
  const ownedRevoked = Effect.succeed({
    username: "daddy",
    revokedAt: REVOKED_AT,
    label: null,
    serialNumber: STORED_SERIAL,
  })

  effectIt.effect("is None when the repo fails", () =>
    presentedRevokedCert(XFCC, "daddy").pipe(
      Effect.tap((hit) => Effect.sync(() => expect(hit).toEqual(Option.none()))),
      Effect.provide(
        Layer.mergeAll(repoLayer(Effect.fail(new CertificateRepoError({ message: "db down" }))), signedByClientCa),
      ),
    ),
  )

  effectIt.effect("is None when a dependency dies (a defect, not a typed failure)", () =>
    presentedRevokedCert(XFCC, "daddy").pipe(
      Effect.tap((hit) => Effect.sync(() => expect(hit).toEqual(Option.none()))),
      Effect.provide(Layer.mergeAll(repoLayer(Effect.die(new RangeError("bad row"))), signedByClientCa)),
    ),
  )

  /** Runs the check with a logger that records each line's level and message. */
  const statusWithLogs = (layer: Layer.Layer<CertificateRepo | ClientCaTrust>) =>
    Effect.gen(function* () {
      const lines: Array<{ level: string; message: string; payload: string }> = []
      const capture = Logger.make(({ logLevel, message }) => {
        const parts: ReadonlyArray<unknown> = Array.isArray(message) ? message : [message]
        lines.push({ level: logLevel._tag, message: String(parts[0]), payload: JSON.stringify(parts) })
      })
      const status = yield* presentedCertStatus(XFCC, "daddy").pipe(
        Effect.provide(Layer.merge(layer, Logger.replace(Logger.defaultLogger, capture))),
      )
      return { status, lines }
    })

  effectIt.effect("logs a defect at Error, not as a lookup failure", () =>
    statusWithLogs(Layer.mergeAll(repoLayer(Effect.die(new RangeError("bad row"))), signedByClientCa)).pipe(
      Effect.tap(({ status, lines }) =>
        Effect.sync(() => {
          expect(status).toEqual({ _tag: "Unavailable" })
          expect(lines.map((l) => l.level)).toEqual(["Error"])
          expect(lines[0].message).toContain("check died (a defect)")
          // The pretty cause rides along, so the log says what died.
          expect(lines[0].payload).toContain("bad row")
        }),
      ),
    ),
  )

  effectIt.effect("logs a CA check that dies at Error", () =>
    statusWithLogs(
      Layer.mergeAll(
        repoLayer(ownedRevoked),
        Layer.succeed(
          ClientCaTrust,
          clientCaTrustOf(() => Effect.die(new Error("vault client blew up"))),
        ),
      ),
    ).pipe(
      Effect.tap(({ status, lines }) =>
        Effect.sync(() => {
          expect(status).toEqual({ _tag: "Unavailable" })
          expect(lines.map((l) => l.level)).toEqual(["Error"])
          expect(lines[0].payload).toContain("vault client blew up")
        }),
      ),
    ),
  )

  effectIt.effect("logs a cause that mixes a failure and a defect at Error", () =>
    statusWithLogs(
      Layer.mergeAll(
        repoLayer(
          Effect.failCause(
            Cause.sequential(Cause.fail(new CertificateRepoError({ message: "db down" })), Cause.die("bad row")),
          ),
        ),
        signedByClientCa,
      ),
    ).pipe(
      Effect.tap(({ status, lines }) =>
        Effect.sync(() => {
          expect(status).toEqual({ _tag: "Unavailable" })
          expect(lines.map((l) => l.level)).toEqual(["Error"])
        }),
      ),
    ),
  )

  effectIt.effect("logs a typed repo failure at Warning, never at Error", () =>
    statusWithLogs(
      Layer.mergeAll(repoLayer(Effect.fail(new CertificateRepoError({ message: "db down" }))), signedByClientCa),
    ).pipe(
      Effect.tap(({ status, lines }) =>
        Effect.sync(() => {
          expect(status).toEqual({ _tag: "Unavailable" })
          expect(lines.map((l) => l.level)).toEqual(["Warning"])
          expect(lines[0].message).toContain("certificate lookup failed")
        }),
      ),
    ),
  )

  effectIt.effect("a timed-out request does not cancel the CA check: it runs to its end", () =>
    // The CA check is where ClientCaTrustLive refreshes its cache from Vault.
    // A request that stops waiting after 300 ms must leave it running, or a
    // slow Vault would never warm the cache (the daemon fiber in the check).
    Effect.gen(function* () {
      const vaultAnswers = yield* Deferred.make<void>()
      const finished = yield* Ref.make(false)
      const slowTrust = Layer.succeed(
        ClientCaTrust,
        clientCaTrustOf(() =>
          Deferred.await(vaultAnswers).pipe(Effect.zipRight(Ref.set(finished, true)), Effect.as("issued" as const)),
        ),
      )
      const check = presentedRevokedCert(XFCC, "daddy").pipe(
        Effect.provide(Layer.mergeAll(repoLayer(ownedRevoked), slowTrust)),
      )

      const first = yield* Effect.fork(check)
      yield* TestClock.adjust("300 millis")
      expect(yield* Fiber.join(first)).toEqual(Option.none()) // the request gave up

      yield* Deferred.succeed(vaultAnswers, undefined) // Vault answers after it left
      yield* Effect.yieldNow()
      expect(yield* Ref.get(finished)).toBe(true) // the CA check was not interrupted
    }),
  )

  const statusWith = (repo: Effect.Effect<unknown, CertificateRepoError>, trust: Layer.Layer<ClientCaTrust>) =>
    presentedCertStatus(XFCC, "daddy").pipe(Effect.provide(Layer.mergeAll(repoLayer(repo), trust)))

  effectIt.effect("status: Revoked for a proven revoked certificate of the user", () =>
    Effect.gen(function* () {
      const status = yield* statusWith(ownedRevoked, signedByClientCa)
      expect(status._tag).toBe("Revoked")
      expect(isRestricted(status)).toBe(true)
      expect(emailOnly(status)).toBe(true)
    }),
  )

  effectIt.effect("status: NotRevoked when the CA did not sign it, and no email-only rule applies", () =>
    Effect.gen(function* () {
      const status = yield* statusWith(ownedRevoked, signedByAnotherCa)
      expect(status._tag).toBe("NotRevoked")
      expect(isRestricted(status)).toBe(false)
      expect(emailOnly(status)).toBe(false)
    }),
  )

  effectIt.effect("status: Unavailable when the lookup fails; not restricted, but email-only (fails closed)", () =>
    Effect.gen(function* () {
      const status = yield* statusWith(Effect.fail(new CertificateRepoError({ message: "db down" })), signedByClientCa)
      expect(status._tag).toBe("Unavailable")
      expect(isRestricted(status)).toBe(false)
      expect(emailOnly(status)).toBe(true)
    }),
  )

  effectIt.effect("status: Unavailable when the lookup itself runs out of time", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.fork(statusWith(Effect.never, signedByClientCa))
      yield* TestClock.adjust("1 second")
      expect((yield* Fiber.join(fiber))._tag).toBe("Unavailable")
    }),
  )

  effectIt.effect("status: Unproven when a revoked row was found but the CA check ran out of time", () =>
    Effect.gen(function* () {
      const neverAnswers = Layer.succeed(
        ClientCaTrust,
        clientCaTrustOf(() => Effect.never),
      )
      const fiber = yield* Effect.fork(statusWith(ownedRevoked, neverAnswers))
      yield* TestClock.adjust("1 second")
      const status = yield* Fiber.join(fiber)
      expect(status._tag).toBe("Unproven")
      expect(isRestricted(status)).toBe(true)
    }),
  )

  effectIt.effect("status: Unproven when there is no CA to ask (Vault down, nothing cached), not NotRevoked", () =>
    Effect.gen(function* () {
      const status = yield* statusWith(ownedRevoked, noCaAvailable)
      expect(status._tag).toBe("Unproven")
      expect(isRestricted(status)).toBe(true)
    }),
  )

  effectIt.effect("status: NotRevoked with no certificate presented", () =>
    Effect.gen(function* () {
      const status = yield* presentedCertStatus(null, "daddy").pipe(
        Effect.provide(Layer.mergeAll(repoLayer(ownedRevoked), signedByClientCa)),
      )
      expect(status._tag).toBe("NotRevoked")
    }),
  )

  effectIt.effect("is None within its 300 ms budget when the CA check never returns", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.fork(presentedRevokedCert(XFCC, "daddy"))
      yield* TestClock.adjust("1 second")
      const hit = yield* Fiber.join(fiber)
      expect(hit).toEqual(Option.none())
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          repoLayer(ownedRevoked),
          Layer.succeed(
            ClientCaTrust,
            clientCaTrustOf(() => Effect.never),
          ),
        ),
      ),
    ),
  )
})

const DAY_MS = 86400_000
const OTHER_SERIAL = "0f:ee:dd:cc"

/** A second certificate beside the presented one; active unless `opts` says otherwise. */
const seedOtherCert = (
  opts: {
    username?: string
    renewedFromSerial?: string
    revokedAt?: string
    revokeState?: "pending" | "failed"
    expiresInMs?: number
  } = {},
) =>
  seedTestDb(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const expires = new Date(Date.now() + (opts.expiresInMs ?? 30 * DAY_MS)).toISOString()
      yield* sql`INSERT INTO user_certificates
                   (id, username, email, serial_number, issued_at, expires_at, revoked_at, revoke_state, renewed_from_serial)
                 VALUES ('cert-2', ${opts.username ?? "daddy"}, 'daddy@example.com', ${OTHER_SERIAL},
                         ${new Date().toISOString()}, ${expires}, ${opts.revokedAt ?? null},
                         ${opts.revokeState ?? null}, ${opts.renewedFromSerial ?? null})`
    }),
  )

/** A claim link for the second certificate. */
const seedReveal = (id: string, opts: { revealed?: boolean; expiresInMs?: number } = {}) =>
  seedTestDb(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const expires = new Date(Date.now() + (opts.expiresInMs ?? DAY_MS)).toISOString()
      yield* sql`INSERT INTO cert_reveal_tokens
                   (id, token_hash, renewal_id, email, username, expires_at, revealed_at, serial_number)
                 VALUES (${id}, ${id}, 'renewal', 'daddy@example.com', 'daddy', ${expires},
                         ${opts.revealed ? new Date().toISOString() : null}, ${OTHER_SERIAL})`
    }),
  )

describe("presentedRevokedNotice: replacedBy (PGlite)", () => {
  beforeEach(async () => {
    await seedCert()
  })

  const replacedBy = async () => (await run(presentedRevokedNotice(XFCC, "daddy")))?.replacedBy

  it("is renewal for an active successor of the presented certificate, stored in colon form", async () => {
    await seedOtherCert({ renewedFromSerial: STORED_SERIAL })
    expect(await replacedBy()).toBe("renewal")
  })

  it("is renewal when the successor was revealed once, though its newer link was not", async () => {
    await seedOtherCert({ renewedFromSerial: STORED_SERIAL })
    await seedReveal("older", { revealed: true })
    await seedReveal("newer")
    expect(await replacedBy()).toBe("renewal")
  })

  it("is other for an active certificate that replaces something else", async () => {
    await seedOtherCert()
    expect(await replacedBy()).toBe("other")
  })

  it.each([
    ["expired", { expiresInMs: -DAY_MS }],
    ["revoked", { revokedAt: REVOKED_AT }],
    ["revocation pending", { revokeState: "pending" }],
    ["revocation failed", { revokeState: "failed" }],
    ["another user's", { username: "alice" }],
  ] as const)("is null when the only other certificate is %s", async (_, opts) => {
    await seedOtherCert({ renewedFromSerial: STORED_SERIAL, ...opts })
    expect(await replacedBy()).toBeNull()
  })

  it.each([
    ["live", DAY_MS],
    ["expired", -DAY_MS],
  ])("is null when the only other certificate's claim link, %s, was never opened", async (_, expiresInMs) => {
    await seedOtherCert({ renewedFromSerial: STORED_SERIAL })
    await seedReveal("unopened", { expiresInMs })
    expect(await replacedBy()).toBeNull()
  })
})

describe("presentedRevokedNotice: the replacement lookup not answering (stubbed services)", () => {
  type CertRepoService = Context.Tag.Service<typeof CertificateRepo>
  type RevealRepoService = Context.Tag.Service<typeof CertRevealRepo>
  const revokedCert: UserCertificate = {
    id: "cert-1",
    inviteId: null,
    userId: null,
    username: "daddy",
    email: "daddy@example.com",
    label: null,
    claimedPlatform: null,
    serialNumber: STORED_SERIAL,
    issuedAt: REVOKED_AT,
    expiresAt: REVOKED_AT,
    revokedAt: REVOKED_AT,
    revokeState: "completed",
    revokeError: null,
    renewedFromSerial: null,
  }
  /** Active and renewed from the revoked one: `renewal`, unless the lookup fails. */
  const successor: UserCertificate = {
    ...revokedCert,
    id: "cert-2",
    serialNumber: OTHER_SERIAL,
    revokedAt: null,
    revokeState: null,
    renewedFromSerial: STORED_SERIAL,
  }
  const stubs = (
    listValid: ReturnType<CertRepoService["listValid"]>,
    listUnopenedSerials: ReturnType<RevealRepoService["listUnopenedSerials"]> = Effect.succeed([]),
  ) => {
    const certRepo: Pick<CertRepoService, "findBySerialCanonical" | "listValid"> = {
      findBySerialCanonical: () => Effect.succeed(revokedCert),
      listValid: () => listValid,
    }
    const revealRepo: Pick<RevealRepoService, "listUnopenedSerials"> = {
      listUnopenedSerials: () => listUnopenedSerials,
    }
    return Layer.mergeAll(
      Layer.succeed(CertificateRepo, certRepo as CertRepoService),
      Layer.succeed(CertRevealRepo, revealRepo as RevealRepoService),
      signedByClientCa,
    )
  }

  const noticeWithLogs = (layer: Layer.Layer<CertificateRepo | CertRevealRepo | ClientCaTrust>) => {
    const levels: string[] = []
    const capture = Logger.make(({ logLevel }) => {
      levels.push(logLevel._tag)
    })
    return presentedRevokedNotice(XFCC, "daddy").pipe(
      Effect.map((notice) => ({ notice, levels })),
      Effect.provide(Layer.merge(layer, Logger.replace(Logger.defaultLogger, capture))),
    )
  }
  const unworded: PresentedRevokedNotice = { revokedAt: REVOKED_AT, label: null, replacedBy: null }

  effectIt.effect("listValid failing costs only the field, with one Warning", () =>
    Effect.gen(function* () {
      const failing = Effect.fail(new CertificateRepoError({ message: "db down" }))
      const { notice, levels } = yield* noticeWithLogs(stubs(failing))
      expect(notice).toEqual(unworded)
      expect(levels).toEqual(["Info", "Warning"])
    }),
  )

  effectIt.effect("listValid never answering costs only the field, with one Warning", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.fork(noticeWithLogs(stubs(Effect.never)))
      yield* TestClock.adjust("300 millis")
      const { notice, levels } = yield* Fiber.join(fiber)
      expect(notice).toEqual(unworded)
      expect(levels).toEqual(["Info", "Warning"])
    }),
  )

  effectIt.effect("listValid dying costs only the field, with one Error", () =>
    Effect.gen(function* () {
      const { notice, levels } = yield* noticeWithLogs(stubs(Effect.die(new RangeError("bad row"))))
      expect(notice).toEqual(unworded)
      expect(levels).toEqual(["Info", "Error"])
    }),
  )

  effectIt.effect("listUnopenedSerials failing costs only the field, with one Warning", () =>
    Effect.gen(function* () {
      const failing = Effect.fail(new CertRevealRepoError({ message: "db down" }))
      const { notice, levels } = yield* noticeWithLogs(stubs(Effect.succeed([successor]), failing))
      expect(notice).toEqual(unworded)
      expect(levels).toEqual(["Info", "Warning"])
    }),
  )
})
