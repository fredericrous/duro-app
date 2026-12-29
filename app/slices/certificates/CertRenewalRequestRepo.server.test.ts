// @vitest-environment node
import { afterAll, beforeEach, describe, expect, it } from "vitest"
import { Effect, ManagedRuntime } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { makeTestDbLayer } from "~/shared/db/client.server"
import { CertRenewalRequestRepo, CertRenewalRequestRepoLive } from "./CertRenewalRequestRepo.server"
import { Layer } from "effect"

const runtime = ManagedRuntime.make(CertRenewalRequestRepoLive.pipe(Layer.provideMerge(makeTestDbLayer())))

const NOW = new Date("2026-03-01T10:00:00.000Z")
const inMinutes = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)

const request = (id: string, createdAt = NOW) => ({
  id,
  predecessorSerial: "aa:bb",
  userId: "alice",
  requesterIp: null,
  userCode: "BCDFGH",
  collectSecretHash: "hash",
  createdAt,
  expiresAt: new Date(createdAt.getTime() + 10 * 60_000),
})

const withRepo = <A, E>(use: (repo: typeof CertRenewalRequestRepo.Service) => Effect.Effect<A, E>) =>
  runtime.runPromise(Effect.flatMap(CertRenewalRequestRepo, use))

beforeEach(async () => {
  await runtime.runPromise(
    Effect.flatMap(SqlClient.SqlClient, (sql) => sql`DELETE FROM cert_renewal_requests`.pipe(Effect.asVoid)),
  )
})

afterAll(async () => {
  await runtime.dispose()
})

describe("CertRenewalRequestRepo", () => {
  it("refuses a second live request and names the live one's expiry", async () => {
    await withRepo((repo) => repo.create(request("r1")))

    const second = await withRepo((repo) => repo.create(request("r2", inMinutes(1))))

    expect(second).toEqual({ _tag: "AlreadyLive", expiresAt: inMinutes(10) })
  })

  it("lets an expired request be replaced", async () => {
    await withRepo((repo) => repo.create(request("r1")))

    const later = await withRepo((repo) => repo.create(request("r2", inMinutes(11))))

    expect(later).toEqual({ _tag: "Created" })
    expect((await withRepo((repo) => repo.findById("r1")))?.state).toBe("expired")
  })

  it("decides only a pending, unexpired request of its owner", async () => {
    await withRepo((repo) => repo.create(request("r1")))
    const decision = {
      id: "r1",
      userId: "alice",
      state: "approved",
      now: inMinutes(1),
      expiresAt: inMinutes(11),
    } as const

    expect(await withRepo((repo) => repo.decide({ ...decision, userId: "mallory" }))).toBe(false)
    expect(await withRepo((repo) => repo.decide({ ...decision, now: inMinutes(10) }))).toBe(false)
    expect(await withRepo((repo) => repo.decide(decision))).toBe(true)
    expect(await withRepo((repo) => repo.decide(decision))).toBe(false)
    expect(await withRepo((repo) => repo.findById("r1"))).toMatchObject({
      state: "approved",
      approvedAt: inMinutes(1),
      expiresAt: inMinutes(11),
    })
  })
})
