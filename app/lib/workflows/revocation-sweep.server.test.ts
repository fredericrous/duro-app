// @vitest-environment node
import { describe, it, expect, beforeEach } from "vitest"
import { Effect } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { CertificateRepo, MAX_REVOKE_ATTEMPTS } from "~/lib/services/CertificateRepo.server"
import { CertManager, CertManagerError } from "~/lib/services/CertManager.server"
import { sweepRevocations } from "./revocation-sweep.server"
import { revokeSerialForUser } from "./cert-revocation.server"
import { testRunEffect, truncateAll } from "~/test/test-runtime"

const run = <A>(e: Effect.Effect<A, any, any>) => testRunEffect(e as Effect.Effect<A, unknown, never>)

const seed = (serialNumber: string) =>
  Effect.gen(function* () {
    const repo = yield* CertificateRepo
    yield* repo.store({
      username: "alice",
      email: "alice@example.com",
      serialNumber,
      issuedAt: new Date(),
      expiresAt: new Date(Date.now() + 90 * 86_400_000),
    })
  })

const read = (serialNumber: string) =>
  Effect.gen(function* () {
    const repo = yield* CertificateRepo
    return yield* repo.findBySerial(serialNumber)
  })

beforeEach(async () => {
  await truncateAll()
})

describe("sweepRevocations", () => {
  it("completes a failed row and a pending row with NULL revoke_next_at, leaving a future one alone", async () => {
    await run(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        const sql = yield* SqlClient.SqlClient
        yield* seed("SN-FAILED")
        yield* seed("SN-ORPHAN")
        yield* seed("SN-LATER")
        yield* repo.markRevokeFailed("SN-FAILED", "vault down")
        yield* sql`UPDATE user_certificates SET revoke_next_at = NOW() - INTERVAL '1 minute' WHERE serial_number = 'SN-FAILED'`
        yield* sql`UPDATE user_certificates SET revoke_state = 'pending', revoke_next_at = NULL WHERE serial_number = 'SN-ORPHAN'`
        yield* repo.markRevokePending("SN-LATER") // revoke_next_at = now + 2 min
      }),
    )

    const attempted = await run(sweepRevocations)

    expect(attempted).toBe(2)
    for (const serial of ["SN-FAILED", "SN-ORPHAN"]) {
      const row = await run(read(serial))
      expect(row?.revokeState).toBe("completed")
      expect(row?.revokedAt).not.toBeNull()
    }
    const later = await run(read("SN-LATER"))
    expect(later?.revokeState).toBe("pending")
    expect(later?.revokedAt).toBeNull()
  })
})

/** A Vault that is down: every revoke fails with a retryable error. */
const vaultDown = CertManager.of({
  revokeCert: () => Effect.fail(new CertManagerError({ message: "vault 503" })),
  issueCertAndP12: () => Effect.die("not used by revocation"),
  getP12Password: () => Effect.die("not used by revocation"),
  getP12: () => Effect.die("not used by revocation"),
  consumeP12Password: () => Effect.die("not used by revocation"),
  deleteP12Secret: () => Effect.die("not used by revocation"),
  checkCertProcessed: () => Effect.die("not used by revocation"),
  deleteCertByUsername: () => Effect.die("not used by revocation"),
})

const attemptsOf = (serialNumber: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{
      revokeAttempts: number
    }>`SELECT revoke_attempts FROM user_certificates WHERE serial_number = ${serialNumber}`
    return Number(rows[0]?.revokeAttempts)
  })

const dueSerials = Effect.gen(function* () {
  const repo = yield* CertificateRepo
  return (yield* repo.listDueRevocations(10)).map((cert) => cert.serialNumber)
})

describe("re-arming an abandoned revocation", () => {
  it("a person's retry that fails again goes back to the sweeper, which completes it", async () => {
    await run(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* seed("SN-STUCK")
        yield* repo.markRevokeAbandoned("SN-STUCK", "vault 503")
      }),
    )
    expect(await run(dueSerials)).not.toContain("SN-STUCK")

    // The retry: the pending mark a person's revoke makes, then the inline CA
    // call, which fails transiently again.
    const outcome = await run(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.markRevokePending("SN-STUCK")
        return yield* revokeSerialForUser("SN-STUCK", { actorId: "admin-principal", path: "admin" }).pipe(
          Effect.provideService(CertManager, vaultDown),
        )
      }),
    )
    expect(outcome._tag).toBe("RevokeFailed")
    const rearmed = await run(read("SN-STUCK"))
    expect(rearmed?.revokeState).toBe("failed")
    const attempts = await run(attemptsOf("SN-STUCK"))
    expect(attempts).toBe(1)
    expect(attempts).toBeLessThan(MAX_REVOKE_ATTEMPTS)

    // Its backoff elapses; the sweeper (with a working CA) takes it.
    await run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`UPDATE user_certificates SET revoke_next_at = NOW() - INTERVAL '1 minute' WHERE serial_number = 'SN-STUCK'`
      }),
    )
    expect(await run(dueSerials)).toContain("SN-STUCK")
    expect(await run(sweepRevocations)).toBe(1)
    const done = await run(read("SN-STUCK"))
    expect(done?.revokeState).toBe("completed")
    expect(done?.revokedAt).not.toBeNull()
  })
})
