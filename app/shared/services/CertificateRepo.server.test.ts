// @vitest-environment node
import { describe, expect } from "vitest"
import { it } from "@effect/vitest"
import { Cause, Effect, Exit, Layer, Option } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { makeTestDbLayer } from "~/shared/db/client.server"
import {
  CertificateRepo,
  CertificateRepoLive,
  MAX_REVOKE_ATTEMPTS,
  type StoreCertInput,
} from "./CertificateRepo.server"

const TestLayer = CertificateRepoLive.pipe(Layer.provideMerge(makeTestDbLayer()))

const inDays = (days: number): Date => new Date(Date.now() + days * 86400 * 1000)

const sample = (overrides: Partial<StoreCertInput> = {}): StoreCertInput => ({
  username: "alice",
  email: "alice@example.com",
  serialNumber: "SN-0001",
  issuedAt: new Date("2026-01-01T00:00:00Z"),
  expiresAt: inDays(30),
  ...overrides,
})

describe("CertificateRepo — store / findBySerial", () => {
  it.layer(TestLayer)("store inserts a cert that findBySerial can resolve", (it) => {
    it.effect("round-trip", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo

        yield* repo.store(sample({ serialNumber: "SN-A", username: "alice" }))
        const found = yield* repo.findBySerial("SN-A")

        expect(found?.username).toBe("alice")
        expect(found?.email).toBe("alice@example.com")
        expect(found?.revokedAt).toBeNull()
      }),
    )
  })

  it.layer(TestLayer)("findBySerial returns null when the serial is unknown", (it) => {
    it.effect("missing serial → null", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        const found = yield* repo.findBySerial("nope")
        expect(found).toBeNull()
      }),
    )
  })
})

describe("CertificateRepo — listValid", () => {
  it.layer(TestLayer)("listValid returns active, non-expired certs for the user", (it) => {
    it.effect("active + expired + revoked → only the active row surfaces", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo

        yield* repo.store(sample({ serialNumber: "SN-ACTIVE", username: "bob", expiresAt: inDays(30) }))
        // Expired
        yield* repo.store(sample({ serialNumber: "SN-EXPIRED", username: "bob", expiresAt: inDays(-1) }))
        // Revoke-completed (revoked_at set) — listValid should drop it
        yield* repo.store(sample({ serialNumber: "SN-REVOKED", username: "bob", expiresAt: inDays(30) }))
        yield* repo.markRevokeCompleted("SN-REVOKED")

        const valid = yield* repo.listValid("bob")
        expect(valid.map((c) => c.serialNumber)).toEqual(["SN-ACTIVE"])
      }),
    )
  })

  it.layer(TestLayer)("listValid returns empty when the user has no certs", (it) => {
    it.effect("nobody → []", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        const valid = yield* repo.listValid("nobody")
        expect(valid).toEqual([])
      }),
    )
  })
})

describe("CertificateRepo — listAllByUsernames", () => {
  it.layer(TestLayer)("groups rows by username", (it) => {
    it.effect("multi-user batch read", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo

        yield* repo.store(sample({ serialNumber: "SN-A1", username: "alice" }))
        yield* repo.store(sample({ serialNumber: "SN-A2", username: "alice" }))
        yield* repo.store(sample({ serialNumber: "SN-B1", username: "bob" }))

        const grouped = yield* repo.listAllByUsernames(["alice", "bob", "carol"])
        expect(grouped.alice).toHaveLength(2)
        expect(grouped.bob).toHaveLength(1)
        // carol has no certs — key not present
        expect(grouped.carol).toBeUndefined()
      }),
    )
  })

  it.layer(TestLayer)("returns {} when called with an empty username list", (it) => {
    it.effect("short-circuit on empty input", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        const grouped = yield* repo.listAllByUsernames([])
        expect(grouped).toEqual({})
      }),
    )
  })
})

describe("CertificateRepo — revoke state transitions", () => {
  it.layer(TestLayer)("markRevokePending without username updates any matching cert", (it) => {
    it.effect("revoke_state set on the row", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-P", username: "alice" }))

        yield* repo.markRevokePending("SN-P")

        const found = yield* repo.findBySerial("SN-P")
        expect(found?.revokeState).toBe("pending")
        expect(found?.revokedAt).toBeNull() // not yet finalised
      }),
    )
  })

  it.layer(TestLayer)("markRevokePending with mismatched username is a no-op (ownership guard)", (it) => {
    it.effect("wrong owner can't trigger revocation", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-OWN", username: "alice" }))

        yield* repo.markRevokePending("SN-OWN", "mallory")

        const found = yield* repo.findBySerial("SN-OWN")
        expect(found?.revokeState).toBeNull()
      }),
    )
  })

  it.layer(TestLayer)("markRevokePending leaves an expired row untouched", (it) => {
    it.effect("returns 0 and does not re-arm", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-EXP", username: "alice", expiresAt: inDays(-1) }))
        expect(yield* repo.markRevokePending("SN-EXP")).toBe(0)
        expect(yield* repo.markRevokePending("SN-EXP", "alice")).toBe(0)
        expect((yield* repo.findBySerial("SN-EXP"))?.revokeState).toBeNull()
      }),
    )
  })

  it.layer(TestLayer)("markRevokeCompleted sets revoked_at and clears revoke_error", (it) => {
    it.effect("terminal completed state", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-C", username: "alice" }))
        yield* repo.markRevokeFailed("SN-C", "transient backend error")

        yield* repo.markRevokeCompleted("SN-C")

        const found = yield* repo.findBySerial("SN-C")
        expect(found?.revokeState).toBe("completed")
        expect(found?.revokedAt).not.toBeNull()
        expect(found?.revokeError).toBeNull()
      }),
    )
  })

  it.layer(TestLayer)("markRevokeFailed records the error string", (it) => {
    it.effect("failed branch surfaces error", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-F", username: "alice" }))

        yield* repo.markRevokeFailed("SN-F", "vault 503")

        const found = yield* repo.findBySerial("SN-F")
        expect(found?.revokeState).toBe("failed")
        expect(found?.revokeError).toBe("vault 503")
      }),
    )
  })
})

describe("CertificateRepo — revokeAllForUser", () => {
  it.layer(TestLayer)("returns active serials and marks them pending", (it) => {
    it.effect("returns only currently-valid serials, leaves expired/revoked alone", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-V1", username: "alice", expiresAt: inDays(30) }))
        yield* repo.store(sample({ serialNumber: "SN-V2", username: "alice", expiresAt: inDays(30) }))
        yield* repo.store(sample({ serialNumber: "SN-EXP", username: "alice", expiresAt: inDays(-1) }))

        const serials = yield* repo.revokeAllForUser("alice")
        expect(serials.sort()).toEqual(["SN-V1", "SN-V2"])

        const v1 = yield* repo.findBySerial("SN-V1")
        expect(v1?.revokeState).toBe("pending")
      }),
    )
  })

  it.layer(TestLayer)("leaves already-expired unrevoked rows untouched", (it) => {
    it.effect("expired row is not marked pending", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-X1", username: "carol", expiresAt: inDays(-3) }))
        yield* repo.store(sample({ serialNumber: "SN-X2", username: "carol", expiresAt: inDays(30) }))

        yield* repo.revokeAllForUser("carol")

        expect((yield* repo.findBySerial("SN-X1"))?.revokeState).toBeNull()
        expect((yield* repo.findBySerial("SN-X2"))?.revokeState).toBe("pending")
      }),
    )
  })

  it.layer(TestLayer)("returns empty array when user has no active certs", (it) => {
    it.effect("nothing to revoke", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        const serials = yield* repo.revokeAllForUser("ghost")
        expect(serials).toEqual([])
      }),
    )
  })
})

describe("CertificateRepo — setUserId / updateUsername", () => {
  it.layer(TestLayer)("setUserId stamps userId on rows matching the invite", (it) => {
    it.effect("invite-issued cert later linked to user", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-INV", username: "alice", inviteId: "inv-1" }))

        yield* repo.setUserId("inv-1", "user-42")

        const found = yield* repo.findBySerial("SN-INV")
        expect(found?.userId).toBe("user-42")
      }),
    )
  })

  it.layer(TestLayer)("updateUsername rewrites the username on every matching row", (it) => {
    it.effect("rename propagates", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-OLD-1", username: "old" }))
        yield* repo.store(sample({ serialNumber: "SN-OLD-2", username: "old" }))
        yield* repo.store(sample({ serialNumber: "SN-OTHER", username: "carol" }))

        yield* repo.updateUsername("old", "new")

        const renamed = yield* repo.findBySerial("SN-OLD-1")
        expect(renamed?.username).toBe("new")
        const untouched = yield* repo.findBySerial("SN-OTHER")
        expect(untouched?.username).toBe("carol")
      }),
    )
  })
})

describe("CertificateRepo — device label", () => {
  it.layer(TestLayer)("store persists a label; setLabel renames and clears it", (it) => {
    it.effect("label round-trip", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo

        yield* repo.store(sample({ serialNumber: "SN-L1", username: "alice", label: "MacBook" }))
        expect((yield* repo.findBySerial("SN-L1"))?.label).toBe("MacBook")

        const renamed = yield* repo.setLabel("SN-L1", "alice", "MacBook Pro")
        expect(renamed).toBe(1)
        expect((yield* repo.findBySerial("SN-L1"))?.label).toBe("MacBook Pro")

        yield* repo.setLabel("SN-L1", "alice", null)
        expect((yield* repo.findBySerial("SN-L1"))?.label).toBeNull()
      }),
    )
  })

  it.layer(TestLayer)("store without a label leaves it null", (it) => {
    it.effect("defaults to null", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-L0", username: "alice" }))
        expect((yield* repo.findBySerial("SN-L0"))?.label).toBeNull()
      }),
    )
  })

  it.layer(TestLayer)("setLabel is ownership-enforced", (it) => {
    it.effect("a different user cannot rename your device", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-L2", username: "alice", label: "Phone" }))

        const affected = yield* repo.setLabel("SN-L2", "mallory", "pwned")

        expect(affected).toBe(0)
        expect((yield* repo.findBySerial("SN-L2"))?.label).toBe("Phone")
      }),
    )
  })
})

describe("CertificateRepo — renewal lineage", () => {
  it.layer(TestLayer)("store round-trips renewed_from_serial", (it) => {
    it.effect("lineage survives the insert", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-OLD", username: "alice" }))
        yield* repo.store(sample({ serialNumber: "SN-NEW", username: "alice", renewedFromSerial: "SN-OLD" }))

        expect((yield* repo.findBySerial("SN-NEW"))?.renewedFromSerial).toBe("SN-OLD")
        expect((yield* repo.findBySerial("SN-OLD"))?.renewedFromSerial).toBeNull()
      }),
    )
  })

  it.layer(TestLayer)("findLatestRenewalOf returns the newest successor", (it) => {
    it.effect("newest wins", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-R0", username: "alice" }))
        yield* repo.store(
          sample({
            serialNumber: "SN-R1",
            username: "alice",
            renewedFromSerial: "SN-R0",
            issuedAt: new Date("2026-01-01T00:00:00Z"),
          }),
        )
        yield* repo.store(
          sample({
            serialNumber: "SN-R2",
            username: "alice",
            renewedFromSerial: "SN-R0",
            issuedAt: new Date("2026-02-01T00:00:00Z"),
          }),
        )

        expect((yield* repo.findLatestRenewalOf("SN-R0"))?.serialNumber).toBe("SN-R2")
        expect(yield* repo.findLatestRenewalOf("SN-R2")).toBeNull()
      }),
    )
  })

  it.layer(TestLayer)("findLatestRenewalOf still sees a revoked successor", (it) => {
    it.effect("revoking the replacement does not reopen the rate limit", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-V0", username: "alice" }))
        yield* repo.store(sample({ serialNumber: "SN-V1", username: "alice", renewedFromSerial: "SN-V0" }))
        yield* repo.markRevokeCompleted("SN-V1")

        expect((yield* repo.findLatestRenewalOf("SN-V0"))?.serialNumber).toBe("SN-V1")
      }),
    )
  })
})

describe("CertificateRepo — listUnrevoked", () => {
  it.layer(TestLayer)("keeps expired certs and drops revoked ones", (it) => {
    it.effect("an expired device stays visible so it can be renewed", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-U-OK", username: "carol", expiresAt: inDays(30) }))
        yield* repo.store(sample({ serialNumber: "SN-U-EXP", username: "carol", expiresAt: inDays(-1) }))
        yield* repo.store(sample({ serialNumber: "SN-U-REV", username: "carol", expiresAt: inDays(30) }))
        yield* repo.markRevokeCompleted("SN-U-REV")
        yield* repo.store(sample({ serialNumber: "SN-U-OTHER", username: "dave" }))

        const serials = (yield* repo.listUnrevoked("carol")).map((c) => c.serialNumber).sort()
        expect(serials).toEqual(["SN-U-EXP", "SN-U-OK"])
      }),
    )
  })
})

describe("CertificateRepo — markRevokePending affected count", () => {
  it.layer(TestLayer)("reports the row it updated", (it) => {
    it.effect("count drives the user-facing 'Certificate not found' check", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-CNT", username: "alice" }))

        expect(yield* repo.markRevokePending("SN-CNT", "alice")).toBe(1)
        expect(yield* repo.markRevokePending("SN-MISSING", "alice")).toBe(0)
      }),
    )
  })
})

describe("CertificateRepo — findBySerialCanonical", () => {
  it.layer(TestLayer)("matches regardless of separators, case, and leading-zero padding", (it) => {
    it.effect("vault colon-hex stored, parsed forms all resolve", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        // Vault stores lowercase colon-hex with an ASN.1 leading-zero byte.
        yield* repo.store(sample({ serialNumber: "0a:1b:2c:3d:4e:5f", username: "carol" }))

        // canonicalSerial(...) of each representation is "a1b2c3d4e5f".
        const found = yield* repo.findBySerialCanonical("a1b2c3d4e5f")
        expect(found?.username).toBe("carol")
      }),
    )
  })

  it.layer(TestLayer)("resolves a bare-hex stored serial too", (it) => {
    it.effect("no-colon stored form", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "0A1B2C3D4E5F", username: "dave" }))
        const found = yield* repo.findBySerialCanonical("a1b2c3d4e5f")
        expect(found?.username).toBe("dave")
      }),
    )
  })

  it.layer(TestLayer)("returns null for an unknown canonical serial", (it) => {
    it.effect("miss → null", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        const found = yield* repo.findBySerialCanonical("deadbeef")
        expect(found).toBeNull()
      }),
    )
  })
})

describe("CertificateRepo — revoke retry bookkeeping", () => {
  it.layer(TestLayer)("markRevokeFailed counts attempts and pushes revoke_next_at out", (it) => {
    it.effect("backoff", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        const sql = yield* SqlClient.SqlClient
        yield* repo.store(sample({ serialNumber: "SN-B", username: "dave" }))

        yield* repo.markRevokeFailed("SN-B", "vault 503")
        yield* repo.markRevokeFailed("SN-B", "vault 503")

        const [row] = yield* sql<{ revokeAttempts: number; inFuture: boolean }>`
          SELECT revoke_attempts, revoke_next_at > NOW() AS in_future FROM user_certificates WHERE serial_number = 'SN-B'`
        expect(Number(row.revokeAttempts)).toBe(2)
        expect(row.inFuture).toBe(true)
        expect((yield* repo.listDueRevocations(10)).map((c) => c.serialNumber)).not.toContain("SN-B")
      }),
    )
  })
})

describe("CertificateRepo — revocation due list", () => {
  it.layer(TestLayer)("listDueRevocations skips an expired unrevoked row", (it) => {
    it.effect("expired row is not due", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-LIVE", username: "erin", expiresAt: inDays(30) }))
        yield* repo.store(sample({ serialNumber: "SN-STALE", username: "erin", expiresAt: inDays(-1) }))
        yield* repo.markRevokeFailed("SN-LIVE", "vault 503")
        yield* repo.markRevokeFailed("SN-STALE", "vault 503")
        const sql = yield* SqlClient.SqlClient
        yield* sql`UPDATE user_certificates SET revoke_next_at = NOW() - INTERVAL '1 minute'`

        expect((yield* repo.listDueRevocations(10)).map((c) => c.serialNumber)).toEqual(["SN-LIVE"])
      }),
    )
  })

  it.layer(TestLayer)("markRevokeAbandoned takes the row out of the due list", (it) => {
    it.effect("attempts jump to the cap", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-GONE", username: "frank" }))

        const attempts = yield* repo.markRevokeAbandoned("SN-GONE", "403 denied")

        expect(attempts).toBe(MAX_REVOKE_ATTEMPTS)
        expect((yield* repo.listDueRevocations(10)).map((c) => c.serialNumber)).not.toContain("SN-GONE")
      }),
    )
  })

  it.layer(TestLayer)("a person's revoke request re-arms an abandoned row", (it) => {
    it.effect("markRevokePending and revokeAllForUser reset the attempts", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        const sql = yield* SqlClient.SqlClient
        yield* repo.store(sample({ serialNumber: "SN-ONE", username: "hugo" }))
        yield* repo.store(sample({ serialNumber: "SN-ALL", username: "ines" }))
        yield* repo.markRevokeAbandoned("SN-ONE", "vault 503")
        yield* repo.markRevokeAbandoned("SN-ALL", "vault 503")
        expect(yield* repo.listDueRevocations(10)).toEqual([])

        yield* repo.markRevokePending("SN-ONE")
        yield* repo.revokeAllForUser("ines")

        const rows = yield* sql<{ serialNumber: string; revokeAttempts: number; revokeState: string }>`
          SELECT serial_number, revoke_attempts, revoke_state FROM user_certificates ORDER BY serial_number`
        expect(rows.map((r) => [r.serialNumber, Number(r.revokeAttempts), r.revokeState])).toEqual([
          ["SN-ALL", 0, "pending"],
          ["SN-ONE", 0, "pending"],
        ])
        // Not due for the pending mark's two minutes, due once they pass.
        expect(yield* repo.listDueRevocations(10)).toEqual([])
        yield* sql`UPDATE user_certificates SET revoke_next_at = NOW() - INTERVAL '1 minute'`
        expect((yield* repo.listDueRevocations(10)).map((c) => c.serialNumber).sort()).toEqual(["SN-ALL", "SN-ONE"])
      }),
    )
  })

  it.layer(TestLayer)("a completed row stays completed", (it) => {
    it.effect("completed and failed marks only touch unrevoked rows", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-FIN", username: "gina" }))

        expect(yield* repo.markRevokeCompleted("SN-FIN")).toBe(true)
        expect(yield* repo.markRevokeCompleted("SN-FIN")).toBe(false)
        expect(yield* repo.markRevokeFailed("SN-FIN", "late failure")).toBe(0)

        const row = yield* repo.findBySerial("SN-FIN")
        expect(row?.revokeState).toBe("completed")
        expect(row?.revokeError).toBeNull()
      }),
    )
  })
})

describe("CertificateRepo — dates leave the repo as ISO strings", () => {
  const issuedAt = new Date("2026-01-01T00:00:00.000Z")
  const expiresAt = new Date("2027-01-01T12:34:56.789Z")

  it.layer(TestLayer)("a real row's timestamps are strings, not the driver's Date", (it) => {
    it.effect("issuedAt, expiresAt and revokedAt on every read path", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store(sample({ serialNumber: "SN-ISO", username: "iris", issuedAt, expiresAt }))

        const live = yield* repo.findBySerial("SN-ISO")
        expect(typeof live?.issuedAt).toBe("string")
        expect(typeof live?.expiresAt).toBe("string")
        expect(live?.issuedAt).toBe(issuedAt.toISOString())
        expect(live?.expiresAt).toBe(expiresAt.toISOString())
        expect(live?.revokedAt).toBeNull()

        const [valid] = yield* repo.listValid("iris")
        expect(valid?.issuedAt).toBe(issuedAt.toISOString())
        expect(valid?.expiresAt).toBe(expiresAt.toISOString())

        yield* repo.markRevokeCompleted("SN-ISO")

        const revoked = yield* repo.findBySerial("SN-ISO")
        const revokedAt = revoked?.revokedAt
        expect(typeof revokedAt).toBe("string")
        // Set by NOW(): no fixed instant, so it must round-trip as ISO-8601.
        expect(new Date(revokedAt as string).toISOString()).toBe(revokedAt)

        const byUser = yield* repo.listAllByUsernames(["iris"])
        const listed = byUser.iris?.[0]
        expect(listed?.issuedAt).toBe(issuedAt.toISOString())
        expect(listed?.expiresAt).toBe(expiresAt.toISOString())
        expect(listed?.revokedAt).toBe(revokedAt)
      }),
    )
  })
})

describe("CertificateRepo — revoke_state mapping", () => {
  it.layer(TestLayer)("an unknown stored revoke_state is a defect", (it) => {
    it.effect("findBySerial dies and names the value", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        const sql = yield* SqlClient.SqlClient

        yield* repo.store(sample({ serialNumber: "SN-BOGUS" }))
        yield* sql`UPDATE user_certificates SET revoke_state = 'bogus' WHERE serial_number = 'SN-BOGUS'`
        const exit = yield* Effect.exit(repo.findBySerial("SN-BOGUS"))

        expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain("unknown revoke_state: bogus")
      }),
    )
  })
})

describe("CertificateRepo — every column reaches UserCertificate", () => {
  // `sql<CertificateDbRow>` is an unchecked assertion: only a read of a real
  // row shows that each field is read under the column's name.
  it.layer(TestLayer)("findBySerial maps every nullable column", (it) => {
    it.effect("a row with every column set reads back whole", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        const sql = yield* SqlClient.SqlClient
        const issuedAt = new Date("2026-01-01T00:00:00Z")
        const expiresAt = new Date("2027-01-01T00:00:00Z")

        yield* repo.store(
          sample({
            serialNumber: "SN-FULL",
            inviteId: "inv-1",
            userId: "usr-1",
            label: "Work laptop",
            renewedFromSerial: "SN-OLD",
            issuedAt,
            expiresAt,
          }),
        )
        yield* repo.setClaimedPlatform("SN-FULL", "Mac")
        yield* sql`UPDATE user_certificates
                   SET revoke_state = 'completed', revoke_error = 'refused once',
                       revoked_at = '2026-06-01T00:00:00Z'
                   WHERE serial_number = 'SN-FULL'`
        const found = yield* repo.findBySerial("SN-FULL")

        expect(found).toEqual({
          id: expect.any(String),
          inviteId: "inv-1",
          userId: "usr-1",
          username: "alice",
          email: "alice@example.com",
          label: "Work laptop",
          claimedPlatform: "Mac",
          serialNumber: "SN-FULL",
          issuedAt: issuedAt.toISOString(),
          expiresAt: expiresAt.toISOString(),
          revokedAt: "2026-06-01T00:00:00.000Z",
          revokeState: "completed",
          revokeError: "refused once",
          renewedFromSerial: "SN-OLD",
        })
      }),
    )
  })
})

describe("CertificateRepo — one bad row in the due list", () => {
  // Decided (ticket floral-slate): the whole read dies rather than skipping the
  // row, since a row the mapper cannot read is a bug. `infinity` is one value
  // the due-list WHERE admits that `toIso` cannot turn into an ISO string.
  it.layer(TestLayer)("listDueRevocations dies on a row toRow cannot map", (it) => {
    it.effect("a due row issued at infinity dies the whole read", () =>
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        const sql = yield* SqlClient.SqlClient

        yield* repo.store(sample({ serialNumber: "SN-DUE-OK" }))
        yield* repo.store(sample({ serialNumber: "SN-DUE-BAD" }))
        yield* sql`UPDATE user_certificates SET revoke_state = 'pending', revoke_next_at = NULL`
        yield* sql`UPDATE user_certificates SET issued_at = 'infinity' WHERE serial_number = 'SN-DUE-BAD'`
        const exit = yield* Effect.exit(repo.listDueRevocations(10))

        expect(Exit.isFailure(exit)).toBe(true)
        const defect = Exit.isFailure(exit) ? Option.getOrUndefined(Cause.dieOption(exit.cause)) : undefined
        expect(defect).toBeInstanceOf(Error)
        expect((defect as Error).message).toContain("user_certificates row SN-DUE-BAD cannot be mapped")
        expect((defect as Error).cause).toBeInstanceOf(RangeError)
      }),
    )
  })
})
