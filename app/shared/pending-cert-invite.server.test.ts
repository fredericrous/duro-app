// @vitest-environment node
import { describe, expect } from "vitest"
import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { resolvePendingCertInvite } from "./pending-cert-invite.server"
import { type Invite } from "~/shared/services/InviteRepo.server"
import { CertificateRepo } from "~/shared/services/CertificateRepo.server"
import { ClientCaTrust, clientCaTrustOf } from "~/shared/services/ClientCaTrust.server"
import { makeInvite, mockInviteRepo } from "~/test/invite-mocks"

describe("resolvePendingCertInvite", () => {
  /** The issuer check, stubbed with the verdict on whether the pki-client CA signed it. */
  const trustLayer = (verdict: "issued" | "not-issued") =>
    Layer.succeed(
      ClientCaTrust,
      clientCaTrustOf(() => Effect.succeed(verdict)),
    )
  const trusted = trustLayer("issued")

  const lookups = { count: 0 }
  const certLayer = (cert: { inviteId: string | null; userId: string | null; revokedAt: string | null } | null) =>
    Layer.succeed(CertificateRepo, {
      store: () => Effect.void,
      setLabel: () => Effect.succeed(0),
      setClaimedPlatform: () => Effect.void,
      listValid: () => Effect.succeed([]),
      listUnrevoked: () => Effect.succeed([]),
      listRecentNewDevices: () => Effect.succeed([]),
      findLatestRenewalOf: () => Effect.succeed(null),
      listAllByUsernames: () => Effect.succeed({}),
      findBySerial: () => Effect.succeed(null),
      findBySerialCanonical: () =>
        Effect.sync(() => {
          lookups.count++
          return cert ? ({ serialNumber: "0a:1b", ...cert } as never) : null
        }),
      markRevokePending: () => Effect.succeed(0),
      markRevokeCompleted: () => Effect.succeed(true),
      markRevokeFailed: () => Effect.succeed(1),
      markRevokeAbandoned: () => Effect.succeed(20),
      revokeAllForUser: () => Effect.succeed([]),
      setUserId: () => Effect.void,
      updateUsername: () => Effect.void,
    } as never)

  const xfccPem = readFileSync(
    fileURLToPath(new URL("../test/fixtures/client-cert-fixture.pem", import.meta.url)),
    "utf8",
  )
  const xfccOf = `Cert="${encodeURIComponent(xfccPem)}"`

  it.effect("classifies a cert with no account as pending", () => {
    const store = new Map<string, Invite>()
    store.set("inv-9", makeInvite({ id: "inv-9" }))
    const layer = Layer.mergeAll(
      mockInviteRepo(store),
      certLayer({ inviteId: "inv-9", userId: null, revokedAt: null }),
      trusted,
    )
    return resolvePendingCertInvite(xfccOf).pipe(
      Effect.tap((resolution) =>
        Effect.sync(() =>
          expect(resolution).toEqual({ kind: "pending", inviteId: "inv-9", email: "alice@example.com" }),
        ),
      ),
      Effect.provide(layer),
    )
  })

  it.effect("classifies a cert already tied to a user as has_account", () => {
    const layer = Layer.mergeAll(
      mockInviteRepo(new Map()),
      certLayer({ inviteId: "inv-9", userId: "alice", revokedAt: null }),
      trusted,
    )
    return resolvePendingCertInvite(xfccOf).pipe(
      Effect.tap((resolution) => Effect.sync(() => expect(resolution.kind).toBe("has_account"))),
      Effect.provide(layer),
    )
  })

  it.effect("returns no_cert when the header is absent", () =>
    resolvePendingCertInvite(null).pipe(
      Effect.tap((resolution) => Effect.sync(() => expect(resolution.kind).toBe("no_cert"))),
      Effect.provide(Layer.mergeAll(mockInviteRepo(new Map()), certLayer(null), trusted)),
    ),
  )

  it.effect("refuses a certificate the pki-client CA did not sign, before any serial lookup", () => {
    // The break-glass CA (or any other root in the listener's bundle) must never
    // resolve as an invite, even when its serial collides with a pending one.
    const store = new Map<string, Invite>()
    store.set("inv-9", makeInvite({ id: "inv-9" }))
    const layer = Layer.mergeAll(
      mockInviteRepo(store),
      certLayer({ inviteId: "inv-9", userId: null, revokedAt: null }),
      trustLayer("not-issued"),
    )
    return Effect.gen(function* () {
      lookups.count = 0
      const resolution = yield* resolvePendingCertInvite(xfccOf)
      expect(resolution.kind).toBe("invalid")
      expect(lookups.count).toBe(0)
    }).pipe(Effect.provide(layer))
  })

  it.effect("still resolves the same certificate once the issuer is proven", () => {
    const store = new Map<string, Invite>()
    store.set("inv-9", makeInvite({ id: "inv-9" }))
    const layer = Layer.mergeAll(
      mockInviteRepo(store),
      certLayer({ inviteId: "inv-9", userId: null, revokedAt: null }),
      trusted,
    )
    return Effect.gen(function* () {
      lookups.count = 0
      const resolution = yield* resolvePendingCertInvite(xfccOf)
      expect(resolution.kind).toBe("pending")
      expect(lookups.count).toBe(1)
    }).pipe(Effect.provide(layer))
  })
})
