// @vitest-environment node
import { describe, expect } from "vitest"
import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { makeTestDbLayer } from "~/shared/db/client.server"
import { CertRevealRepo, CertRevealRepoLive } from "./CertRevealRepo.server"
import { hashToken } from "~/shared/crypto.server"

const TestLayer = CertRevealRepoLive.pipe(Layer.provideMerge(makeTestDbLayer()))

const input = (over: Partial<Parameters<typeof CertRevealRepo.Service.create>[0]> = {}) => ({
  renewalId: "renew-1",
  email: "daddy@example.com",
  username: "daddy",
  expiresAt: new Date(Date.now() + 60_000),
  ...over,
})

describe("CertRevealRepo", () => {
  it.layer(TestLayer)("create → findByTokenHash round-trip", (it) => {
    it.effect("returns a raw token; only its hash is stored and looked up by hash", () =>
      Effect.gen(function* () {
        const repo = yield* CertRevealRepo
        const { id, token } = yield* repo.create(input())

        expect(id).toMatch(/^[0-9a-f-]{36}$/i)
        expect(token.length).toBeGreaterThan(20)

        // Looking up by the RAW token must miss — we only persist the hash.
        expect(yield* repo.findByTokenHash(token)).toBeNull()

        const row = yield* repo.findByTokenHash(hashToken(token))
        expect(row).not.toBeNull()
        expect(row!.id).toBe(id)
        expect(row!.renewalId).toBe("renew-1")
        expect(row!.email).toBe("daddy@example.com")
        expect(row!.username).toBe("daddy")
        expect(row!.revealedAt).toBeNull()
      }),
    )
  })

  it.layer(TestLayer)("markRevealed", (it) => {
    it.effect("stamps revealed_at once and is idempotent", () =>
      Effect.gen(function* () {
        const repo = yield* CertRevealRepo
        const { id, token } = yield* repo.create(input({ renewalId: "renew-2" }))

        yield* repo.markRevealed(id)
        const after = yield* repo.findByTokenHash(hashToken(token))
        expect(after!.revealedAt).not.toBeNull()
        const firstStamp = after!.revealedAt

        // Idempotent — a second call does not move the timestamp (guarded by
        // `revealed_at IS NULL`).
        yield* repo.markRevealed(id)
        const again = yield* repo.findByTokenHash(hashToken(token))
        expect(again!.revealedAt).toEqual(firstStamp)
      }),
    )
  })

  it.layer(TestLayer)("renewal lineage", (it) => {
    it.effect("carries the superseded serial, defaulting to null", () =>
      Effect.gen(function* () {
        const repo = yield* CertRevealRepo
        // The reveal token is what tells the reveal handler which cert to
        // revoke, so the serial has to survive the round-trip on its own.
        const renewal = yield* repo.create(input({ renewalId: "renew-4", renewedFromSerial: "SN-OLD" }))
        const plain = yield* repo.create(input({ renewalId: "renew-5" }))

        expect((yield* repo.findByTokenHash(hashToken(renewal.token)))!.renewedFromSerial).toBe("SN-OLD")
        expect((yield* repo.findByTokenHash(hashToken(plain.token)))!.renewedFromSerial).toBeNull()
      }),
    )
  })

  it.layer(TestLayer)("timestamps", (it) => {
    it.effect("every finder returns ISO-8601 strings; revealedAt is null until revealed", () =>
      Effect.gen(function* () {
        const repo = yield* CertRevealRepo
        const expiresAt = new Date(Date.now() + 60_000)
        const { id, token } = yield* repo.create(
          input({ renewalId: "renew-6", username: "iso", serialNumber: "SN-ISO", expiresAt }),
        )
        const findAll = Effect.all([
          repo.findByTokenHash(hashToken(token)),
          repo.findLatestLive("iso"),
          repo.findBySerial("SN-ISO"),
        ])

        for (const row of yield* findAll) {
          expect(row!.expiresAt).toBe(expiresAt.toISOString())
          expect(row!.createdAt).toBe(new Date(row!.createdAt).toISOString())
          expect(row!.revealedAt).toBeNull()
        }

        yield* repo.markRevealed(id)
        for (const row of yield* findAll) {
          expect(row!.revealedAt).toBe(new Date(row!.revealedAt!).toISOString())
        }
      }),
    )
  })

  it.layer(TestLayer)("expiry", (it) => {
    it.effect("an expired token is still found (caller enforces expiry, not the repo)", () =>
      Effect.gen(function* () {
        const repo = yield* CertRevealRepo
        const { token } = yield* repo.create(input({ renewalId: "renew-3", expiresAt: new Date(Date.now() - 1000) }))

        const row = yield* repo.findByTokenHash(hashToken(token))
        expect(row).not.toBeNull()
        expect(new Date(row!.expiresAt).getTime()).toBeLessThan(Date.now())
      }),
    )
  })

  it.layer(TestLayer)("listUnopenedSerials", (it) => {
    it.effect("names each of the user's serials with no revealed row once, expired rows included", () =>
      Effect.gen(function* () {
        const repo = yield* CertRevealRepo
        yield* repo.create(input({ serialNumber: "aa", expiresAt: new Date(Date.now() - 60_000) }))
        yield* repo.create(input({ serialNumber: "aa" }))
        yield* repo.create(input({ serialNumber: "bb" }))
        const opened = yield* repo.create(input({ serialNumber: "bb" }))
        yield* repo.markRevealed(opened.id)
        yield* repo.create(input({ serialNumber: null }))
        yield* repo.create(input({ serialNumber: "cc", username: "alice" }))

        expect(yield* repo.listUnopenedSerials("daddy")).toEqual(["aa"])
      }),
    )
  })
})
