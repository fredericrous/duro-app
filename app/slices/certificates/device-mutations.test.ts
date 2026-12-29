// @vitest-environment node
import { describe, it, expect, beforeEach } from "vitest"
import { Effect, HashMap, Logger, LogLevel } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import {
  emailOnlyWhileRevoked,
  parseSettingsMutation,
  handleSettingsMutation,
  type SettingsMutation,
} from "./device-mutations"
import { CertificateRepo, CertificateRepoError, type UserCertificate } from "~/shared/services/CertificateRepo.server"
import { CertRevealRepo } from "~/shared/services/CertRevealRepo.server"
import { EmailService } from "~/shared/services/EmailService.server"
import type { AuthInfo } from "~/shared/auth.server"
import { truncateAll, testRunEffect } from "~/test/test-runtime"
import { AuditServiceLive } from "~/shared/governance/AuditService.server"
import { PrincipalRepo } from "~/shared/governance/PrincipalRepo.server"
import { CertManager, CertManagerError } from "./CertManager.server"

// The principal row behind `auth.sub`: its UUID is the audit actor.
const seedPrincipal = () =>
  testRunEffect(
    Effect.gen(function* () {
      const principals = yield* PrincipalRepo
      return yield* principals.ensureUser(auth.sub!, "Test Display", "test@example.com")
    }),
  )

const auth: AuthInfo = { sub: "testuser-sub", user: "testuser", email: "test@example.com", groups: ["users"] }

beforeEach(async () => {
  await truncateAll()
})

describe("parseSettingsMutation", () => {
  it("parses issueCert (no delivery → email, the historical flow)", () => {
    const fd = new FormData()
    fd.append("intent", "issueCert")
    const result = parseSettingsMutation(fd, auth)
    expect(result).toEqual({ intent: "issueCert", delivery: "email", auth })
  })

  it("parses issueCert with link delivery (the QR flow)", () => {
    const fd = new FormData()
    fd.append("intent", "issueCert")
    fd.append("delivery", "link")
    const result = parseSettingsMutation(fd, auth)
    expect(result).toEqual({ intent: "issueCert", delivery: "link", auth })
  })

  it("parses emailRevealLink with its token, and rejects it without one", () => {
    const fd = new FormData()
    fd.append("intent", "emailRevealLink")
    fd.append("revealToken", "tok-abc")
    expect(parseSettingsMutation(fd, auth)).toEqual({ intent: "emailRevealLink", revealToken: "tok-abc", auth })

    const bare = new FormData()
    bare.append("intent", "emailRevealLink")
    expect(parseSettingsMutation(bare, auth)).toEqual({ error: "Missing reveal token" })
  })

  it("issueCert ignores a stray label field — naming happens at claim time", () => {
    const fd = new FormData()
    fd.append("intent", "issueCert")
    fd.append("label", "MacBook Pro")
    const result = parseSettingsMutation(fd, auth)
    expect(result).toEqual({ intent: "issueCert", delivery: "email", auth })
  })

  it("parses showClaimLink (no fields — the server finds the waiting setup)", () => {
    const fd = new FormData()
    fd.append("intent", "showClaimLink")
    expect(parseSettingsMutation(fd, auth)).toEqual({ intent: "showClaimLink", delivery: "link", auth })
    fd.append("delivery", "email")
    expect(parseSettingsMutation(fd, auth)).toEqual({ intent: "showClaimLink", delivery: "email", auth })
  })

  it("parses revokeCert with serialNumber", () => {
    const fd = new FormData()
    fd.append("intent", "revokeCert")
    fd.append("serialNumber", "abc-123")
    const result = parseSettingsMutation(fd, auth)
    expect(result).toEqual({ intent: "revokeCert", serialNumber: "abc-123", auth })
  })

  it("returns error for revokeCert without serialNumber", () => {
    const fd = new FormData()
    fd.append("intent", "revokeCert")
    const result = parseSettingsMutation(fd, auth)
    expect(result).toEqual({ error: "Missing serial number" })
  })

  it("parses renameCert with serialNumber and label", () => {
    const fd = new FormData()
    fd.append("intent", "renameCert")
    fd.append("serialNumber", "abc-123")
    fd.append("label", "Work laptop")
    const result = parseSettingsMutation(fd, auth)
    expect(result).toEqual({ intent: "renameCert", serialNumber: "abc-123", label: "Work laptop", auth })
  })

  it("renameCert with a blank label clears it (null)", () => {
    const fd = new FormData()
    fd.append("intent", "renameCert")
    fd.append("serialNumber", "abc-123")
    fd.append("label", "   ")
    const result = parseSettingsMutation(fd, auth)
    expect(result).toEqual({ intent: "renameCert", serialNumber: "abc-123", label: null, auth })
  })

  it("parses saveDisplayPrefs, mapping the AUTO sentinel to null", () => {
    const fd = new FormData()
    fd.append("intent", "saveDisplayPrefs")
    fd.append("timezone", "Europe/Paris")
    fd.append("timeFormat", "auto")
    const result = parseSettingsMutation(fd, auth)
    expect(result).toEqual({ intent: "saveDisplayPrefs", timezone: "Europe/Paris", timeFormat: null, auth })
  })

  it("rejects saveDisplayPrefs with an unknown timezone", () => {
    const fd = new FormData()
    fd.append("intent", "saveDisplayPrefs")
    fd.append("timezone", "Mars/Olympus")
    fd.append("timeFormat", "24")
    const result = parseSettingsMutation(fd, auth)
    expect(result).toEqual({ error: "Invalid display preferences" })
  })

  it.each(["auto", "same_tab", "new_tab"])("parses saveLinkTargetMode %j", (mode) => {
    const fd = new FormData()
    fd.append("intent", "saveLinkTargetMode")
    fd.append("mode", mode)
    expect(parseSettingsMutation(fd, auth)).toEqual({ intent: "saveLinkTargetMode", mode, auth })
  })

  it.each(["true", "false", "on", "", "sideways"])("rejects saveLinkTargetMode %j", (mode) => {
    // "true"/"false" was the previous release's encoding — a stale bundle must
    // be rejected loudly, not coerced into a wrong-but-plausible mode.
    const fd = new FormData()
    fd.append("intent", "saveLinkTargetMode")
    fd.append("mode", mode)
    expect(parseSettingsMutation(fd, auth)).toEqual({ error: "Invalid link-target preference" })
  })

  it("rejects saveLinkTargetMode when the field is missing entirely", () => {
    const fd = new FormData()
    fd.append("intent", "saveLinkTargetMode")
    expect(parseSettingsMutation(fd, auth)).toEqual({ error: "Invalid link-target preference" })
  })

  it("rejects an unknown intent instead of falling through to saveLocale", () => {
    // The old catch-all turned a retired intent from a stale bundle into a
    // baffling "Missing locale".
    const fd = new FormData()
    fd.append("intent", "saveOpenInNewTab")
    fd.append("openInNewTab", "true")
    expect(parseSettingsMutation(fd, auth)).toEqual({ error: "Unsupported action" })
  })

  it("parses saveTheme with a valid theme", () => {
    const fd = new FormData()
    fd.append("intent", "saveTheme")
    fd.append("theme", "light")
    expect(parseSettingsMutation(fd, auth)).toEqual({ intent: "saveTheme", theme: "light", auth })
  })

  it("parses saveTheme with the system preference", () => {
    const fd = new FormData()
    fd.append("intent", "saveTheme")
    fd.append("theme", "system")
    expect(parseSettingsMutation(fd, auth)).toEqual({ intent: "saveTheme", theme: "system", auth })
  })

  it("rejects saveTheme with an unknown theme", () => {
    const fd = new FormData()
    fd.append("intent", "saveTheme")
    fd.append("theme", "neon")
    expect(parseSettingsMutation(fd, auth)).toEqual({ error: "Invalid theme" })
  })

  it("parses saveLocale as default", () => {
    const fd = new FormData()
    fd.append("locale", "fr")
    const result = parseSettingsMutation(fd, auth)
    expect(result).toEqual({ intent: "saveLocale", locale: "fr", auth })
  })

  it("returns error for missing locale", () => {
    const fd = new FormData()
    const result = parseSettingsMutation(fd, auth)
    expect(result).toEqual({ error: "Missing locale" })
  })
})

// =============================================================================
// handleSettingsMutation — happy paths via real PGlite + dev-layer services
// =============================================================================

describe("handleSettingsMutation", () => {
  it("saveLocale persists the new locale to preferences and returns a redirect marker", async () => {
    const result = await testRunEffect(
      handleSettingsMutation({ intent: "saveLocale", locale: "fr", auth }) as unknown as Effect.Effect<
        unknown,
        unknown,
        never
      >,
    )
    expect(result).toMatchObject({ _redirect: "/settings" })

    // The locale row should now exist in the preferences table.
    const rows = await testRunEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql<{ locale: string | null }>`
          SELECT locale FROM user_preferences WHERE username = ${auth.user!}`
      }) as Effect.Effect<Array<{ locale: string | null }>, never, never>,
    )
    expect(rows[0]?.locale).toBe("fr")
  })

  it("saveLocale rejects an unsupported language", async () => {
    const result = await testRunEffect(
      handleSettingsMutation({ intent: "saveLocale", locale: "xx", auth }) as unknown as Effect.Effect<
        unknown,
        unknown,
        never
      >,
    )
    expect(result).toEqual({ error: "Invalid language" })
  })

  it("revokeCert answers 403 and changes nothing when the sub has no principal", async () => {
    await testRunEffect(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store({
          username: auth.user!,
          email: auth.email!,
          serialNumber: "SN-NO-PRINCIPAL",
          issuedAt: new Date(),
          expiresAt: new Date(Date.now() + 86_400_000),
        })
      }),
    )
    for (const unidentified of [auth, { ...auth, sub: null }]) {
      const refusal = await testRunEffect(
        handleSettingsMutation({
          intent: "revokeCert",
          serialNumber: "SN-NO-PRINCIPAL",
          auth: unidentified,
        }) as unknown as Effect.Effect<unknown, unknown, never>,
      )
      expect(refusal).toBeInstanceOf(Response)
      expect((refusal as Response).status).toBe(403)
    }
    const cert = await testRunEffect(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        return yield* repo.findBySerial("SN-NO-PRINCIPAL")
      }) as Effect.Effect<UserCertificate | null, never, never>,
    )
    expect(cert?.revokeState).not.toBe("pending")
    expect(cert?.revokedAt).toBeNull()
  })

  it("revokeCert records the principal UUID, not the username or sub, as the audit actor", async () => {
    const principal = await seedPrincipal()
    await testRunEffect(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store({
          username: auth.user!,
          email: auth.email!,
          serialNumber: "SN-SELF",
          issuedAt: new Date(),
          expiresAt: new Date(Date.now() + 86_400_000),
        })
      }),
    )
    const settingsOutcome = await testRunEffect(
      (
        handleSettingsMutation({ intent: "revokeCert", serialNumber: "SN-SELF", auth }) as unknown as Effect.Effect<
          unknown,
          unknown,
          never
        >
      ).pipe(Effect.provide(AuditServiceLive)),
    )
    expect(settingsOutcome).toEqual({ certRevoked: true })
    expect(principal.id).not.toBe(auth.sub)
    expect(principal.id).not.toBe(auth.user)
    const rows = await testRunEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql<{ eventType: string; actorId: string | null }>`
          SELECT event_type, actor_id FROM audit_events WHERE event_type = 'cert.revoked'`
      }) as Effect.Effect<Array<{ eventType: string; actorId: string | null }>, never, never>,
    )
    expect(rows).toEqual([{ eventType: "cert.revoked", actorId: principal.id }])
  })

  it("revokeCert on an abandoned revocation re-arms it and audits who did, even when the CA fails again", async () => {
    const principal = await seedPrincipal()
    await testRunEffect(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store({
          username: auth.user!,
          email: auth.email!,
          serialNumber: "SN-STUCK",
          issuedAt: new Date(),
          expiresAt: new Date(Date.now() + 86_400_000),
        })
        yield* repo.markRevokeAbandoned("SN-STUCK", "vault 503")
      }),
    )
    const vaultDown = CertManager.of({
      revokeCert: () => Effect.fail(new CertManagerError({ message: "vault 503" })),
    } as unknown as Parameters<typeof CertManager.of>[0])

    const outcome = await testRunEffect(
      (
        handleSettingsMutation({ intent: "revokeCert", serialNumber: "SN-STUCK", auth }) as unknown as Effect.Effect<
          unknown,
          unknown,
          never
        >
      ).pipe(Effect.provideService(CertManager, vaultDown), Effect.provide(AuditServiceLive)),
    )

    // The CA's raw error stays server-side; the device page says it will be retried.
    expect(outcome).toEqual({ retrying: true })
    const state = await testRunEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const certs = yield* sql<{ revokeState: string; revokeAttempts: number }>`
          SELECT revoke_state, revoke_attempts FROM user_certificates WHERE serial_number = 'SN-STUCK'`
        const events = yield* sql<{ eventType: string; actorId: string | null; metadata: unknown }>`
          SELECT event_type, actor_id, metadata FROM audit_events WHERE target_id = 'SN-STUCK'`
        return { certs, events }
      }) as Effect.Effect<
        {
          certs: Array<{ revokeState: string; revokeAttempts: number }>
          events: Array<{ eventType: string; actorId: string | null; metadata: unknown }>
        },
        never,
        never
      >,
    )
    expect(state.certs.map((c) => [c.revokeState, Number(c.revokeAttempts)])).toEqual([["failed", 1]])
    expect(state.events.map((e) => [e.eventType, e.actorId])).toEqual([["cert.revocation_rearmed", principal.id]])
  })

  it("revokeCert the CA refuses permanently promises no retry: the row is abandoned", async () => {
    await seedPrincipal()
    await testRunEffect(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store({
          username: auth.user!,
          email: auth.email!,
          serialNumber: "SN-REFUSED",
          issuedAt: new Date(),
          expiresAt: new Date(Date.now() + 86_400_000),
        })
      }),
    )
    const vaultRefuses = CertManager.of({
      revokeCert: () => Effect.fail(new CertManagerError({ message: "vault 400", permanent: true })),
    } as unknown as Parameters<typeof CertManager.of>[0])

    const refusal = await testRunEffect(
      (
        handleSettingsMutation({ intent: "revokeCert", serialNumber: "SN-REFUSED", auth }) as unknown as Effect.Effect<
          unknown,
          unknown,
          never
        >
      ).pipe(Effect.provideService(CertManager, vaultRefuses), Effect.provide(AuditServiceLive)),
    )

    // The sweeper skips an abandoned row, so "it will be retried" would be false.
    expect(refusal).toEqual({ certError: "abandoned" })
    expect(refusal).not.toHaveProperty("retrying")
  })

  it("revokeCert on an expired abandoned revocation is refused with no re-arm and no CA call", async () => {
    await seedPrincipal()
    await testRunEffect(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store({
          username: auth.user!,
          email: auth.email!,
          serialNumber: "SN-EXPIRED",
          issuedAt: new Date(Date.now() - 2 * 86_400_000),
          expiresAt: new Date(Date.now() - 86_400_000),
        })
        yield* repo.markRevokeAbandoned("SN-EXPIRED", "vault 503")
      }),
    )
    const revokeCalls: string[] = []
    const vault = CertManager.of({
      revokeCert: (serial: string) => Effect.sync(() => void revokeCalls.push(serial)),
    } as unknown as Parameters<typeof CertManager.of>[0])

    const refusal = await testRunEffect(
      (
        handleSettingsMutation({ intent: "revokeCert", serialNumber: "SN-EXPIRED", auth }) as unknown as Effect.Effect<
          unknown,
          unknown,
          never
        >
      ).pipe(Effect.provideService(CertManager, vault), Effect.provide(AuditServiceLive)),
    )

    expect(refusal).toEqual({ certError: "expired" })
    expect(revokeCalls).toEqual([])
    const events = await testRunEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql<{ eventType: string }>`
          SELECT event_type FROM audit_events WHERE target_id = 'SN-EXPIRED'`
      }) as Effect.Effect<Array<{ eventType: string }>, never, never>,
    )
    expect(events).toEqual([])
  })

  it("revokeCert on an expired cert never marked is refused as expired, with no CA call", async () => {
    await seedPrincipal()
    await testRunEffect(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store({
          username: auth.user!,
          email: auth.email!,
          serialNumber: "SN-EXPIRED-PLAIN",
          issuedAt: new Date(Date.now() - 2 * 86_400_000),
          expiresAt: new Date(Date.now() - 86_400_000),
        })
      }),
    )
    const revokeCalls: string[] = []
    const vault = CertManager.of({
      revokeCert: (serial: string) => Effect.sync(() => void revokeCalls.push(serial)),
    } as unknown as Parameters<typeof CertManager.of>[0])

    const refusal = await testRunEffect(
      (
        handleSettingsMutation({
          intent: "revokeCert",
          serialNumber: "SN-EXPIRED-PLAIN",
          auth,
        }) as unknown as Effect.Effect<unknown, unknown, never>
      ).pipe(Effect.provideService(CertManager, vault), Effect.provide(AuditServiceLive)),
    )

    expect(refusal).toEqual({ certError: "expired" })
    expect(revokeCalls).toEqual([])
    const events = await testRunEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql<{ eventType: string }>`
          SELECT event_type FROM audit_events WHERE target_id = 'SN-EXPIRED-PLAIN'`
      }) as Effect.Effect<Array<{ eventType: string }>, never, never>,
    )
    expect(events).toEqual([])
  })

  it("revokeCert on another user's expired abandoned revocation answers as an unknown serial", async () => {
    await seedPrincipal()
    await testRunEffect(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store({
          username: "someone-else",
          email: "someone-else@example.com",
          serialNumber: "SN-OTHERS",
          issuedAt: new Date(Date.now() - 2 * 86_400_000),
          expiresAt: new Date(Date.now() - 86_400_000),
        })
        yield* repo.markRevokeAbandoned("SN-OTHERS", "vault 503")
      }),
    )
    const revokeCalls: string[] = []
    const vault = CertManager.of({
      revokeCert: (serial: string) => Effect.sync(() => void revokeCalls.push(serial)),
    } as unknown as Parameters<typeof CertManager.of>[0])

    const unknownSerialAnswer = await testRunEffect(
      (
        handleSettingsMutation({ intent: "revokeCert", serialNumber: "SN-OTHERS", auth }) as unknown as Effect.Effect<
          unknown,
          unknown,
          never
        >
      ).pipe(Effect.provideService(CertManager, vault), Effect.provide(AuditServiceLive)),
    )

    expect(unknownSerialAnswer).toEqual({ certError: "notFound" })
    expect(revokeCalls).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Renewal
// ---------------------------------------------------------------------------

describe("parseSettingsMutation — renewCert", () => {
  it("parses renewCert with serialNumber", () => {
    const fd = new FormData()
    fd.append("intent", "renewCert")
    fd.append("serialNumber", "abc-123")
    expect(parseSettingsMutation(fd, auth)).toEqual({
      intent: "renewCert",
      serialNumber: "abc-123",
      delivery: "email",
      auth,
    })
  })

  it("returns error for renewCert without serialNumber", () => {
    const fd = new FormData()
    fd.append("intent", "renewCert")
    expect(parseSettingsMutation(fd, auth)).toEqual({ error: "Missing serial number" })
  })

  it("ignores a label submitted with renewCert — the device name comes from the old cert", () => {
    const fd = new FormData()
    fd.append("intent", "renewCert")
    fd.append("serialNumber", "abc-123")
    fd.append("label", "attacker supplied")
    expect(parseSettingsMutation(fd, auth)).toEqual({
      intent: "renewCert",
      serialNumber: "abc-123",
      delivery: "email",
      auth,
    })
  })
})

describe("handleSettingsMutation — renewCert", () => {
  const seedCert = (over: {
    serialNumber: string
    username?: string
    label?: string | null
    issuedAt?: Date
    renewedFromSerial?: string
  }) =>
    testRunEffect(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store({
          username: over.username ?? auth.user!,
          email: "test@example.com",
          label: over.label ?? null,
          serialNumber: over.serialNumber,
          renewedFromSerial: over.renewedFromSerial ?? null,
          issuedAt: over.issuedAt ?? new Date(Date.now() - 60 * 86_400_000),
          expiresAt: new Date(Date.now() + 5 * 86_400_000),
        })
      }) as Effect.Effect<void, never, never>,
    )

  const renew = (serialNumber: string, delivery: "email" | "link" = "email") =>
    testRunEffect(
      handleSettingsMutation({
        intent: "renewCert",
        serialNumber,
        delivery,
        auth,
      }) as unknown as Effect.Effect<unknown, unknown, never>,
    )

  const certsFor = (username: string) =>
    testRunEffect(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        return yield* repo.listUnrevoked(username)
      }) as Effect.Effect<UserCertificate[], never, never>,
    )

  it("issues a replacement carrying the old device's name and lineage", async () => {
    await seedCert({ serialNumber: "SN-RENEW", label: "MacBook Pro" })

    expect(await renew("SN-RENEW")).toMatchObject({ certSent: true })

    const replacement = (await certsFor(auth.user!)).find((c) => c.renewedFromSerial === "SN-RENEW")
    expect(replacement).toBeDefined()
    expect(replacement!.label).toBe("MacBook Pro")
  })

  it("does not spend a new-device slot", async () => {
    // Rescuing an expiring device must not block adding a different one, so
    // exercise the real consequence: three renewals still leave the budget free.
    for (const sn of ["SN-B1", "SN-B2", "SN-B3"]) {
      await seedCert({ serialNumber: sn })
      await renew(sn)
    }
    expect(
      await testRunEffect(
        handleSettingsMutation({ intent: "issueCert", delivery: "link", auth }) as unknown as Effect.Effect<
          unknown,
          unknown,
          never
        >,
      ),
    ).toMatchObject({ certLinkReady: true })
  })

  describe("a device presenting its revoked certificate: links by email only", () => {
    const run = (m: Parameters<typeof handleSettingsMutation>[0]) =>
      testRunEffect(handleSettingsMutation(m) as unknown as Effect.Effect<unknown, unknown, never>)

    it("turns link delivery into email for issuing and for showing the link again", () => {
      expect(emailOnlyWhileRevoked({ intent: "issueCert", delivery: "link", auth })).toEqual({
        intent: "issueCert",
        delivery: "email",
        auth,
      })
      expect(emailOnlyWhileRevoked({ intent: "showClaimLink", delivery: "link", auth })).toEqual({
        intent: "showClaimLink",
        delivery: "email",
        auth,
      })
      const rename = { intent: "renameCert" as const, serialNumber: "SN", label: "x", auth }
      expect(emailOnlyWhileRevoked(rename)).toBe(rename)
    })

    it("issues by email: the answer carries no link", async () => {
      const issued = await run(emailOnlyWhileRevoked({ intent: "issueCert", delivery: "link", auth }))
      expect(issued).toEqual({ certSent: true })
    })

    it("re-sends a waiting setup by email: the answer carries no link", async () => {
      expect(await run({ intent: "issueCert", delivery: "link", auth })).toMatchObject({ certLinkReady: true })
      await ageRevealRows()
      const shown = await run(emailOnlyWhileRevoked({ intent: "showClaimLink", delivery: "link", auth }))
      expect(shown).toEqual({ certSent: true })
    })

    /** The link was minted a while ago: past the one-a-minute resend interval. */
    const ageRevealRows = () =>
      testRunEffect(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* sql`UPDATE cert_reveal_tokens SET created_at = now() - interval '5 minutes'`
        }) as Effect.Effect<void, never, never>,
      )

    it("mints and mails no other link within a minute: a repeat is told to wait, never that it was sent", async () => {
      await run({ intent: "issueCert", delivery: "link", auth })
      const tooSoon = await run({ intent: "showClaimLink", delivery: "email", auth })
      expect(tooSoon).toEqual({ certError: "resendTooSoon" })
      expect(tooSoon).not.toHaveProperty("certSent")
      const count = () =>
        testRunEffect(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient
            const rows = yield* sql`SELECT count(*)::int AS n FROM cert_reveal_tokens`
            return (rows[0] as { n: number }).n
          }) as Effect.Effect<number, never, never>,
        )
      expect(await count()).toBe(1) // nothing was minted
    })

    it("checks the email address before it replaces the waiting link", async () => {
      await run({ intent: "issueCert", delivery: "link", auth })
      await ageRevealRows()
      const noEmail = { ...auth, email: null }
      const shown = await run({ intent: "showClaimLink", delivery: "email", auth: noEmail })
      expect(shown).toEqual({ certError: "noEmail" })
      const rows = await testRunEffect(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          return yield* sql`SELECT count(*)::int AS n FROM cert_reveal_tokens`
        }) as Effect.Effect<ReadonlyArray<{ n: number }>, never, never>,
      )
      expect(rows[0]!.n).toBe(1) // the waiting link was not replaced
    })
  })

  it("issueCert with link delivery returns the claim link instead of emailing", async () => {
    const result = await testRunEffect(
      handleSettingsMutation({ intent: "issueCert", delivery: "link", auth }) as unknown as Effect.Effect<
        unknown,
        unknown,
        never
      >,
    )
    expect(result).toMatchObject({ certLinkReady: true })
    const r = result as { revealToken: string; expiresAt: string; claimUrl: string }
    expect(r.revealToken.length).toBeGreaterThan(20)
    expect(new Date(r.expiresAt).getTime()).toBeGreaterThan(Date.now())
    // The claim URL rides the public (join) edge the email uses — never the
    // mTLS-gated host the admin happens to be browsing.
    expect(r.claimUrl).toBe(`https://join.daddyshome.fr/cert/${r.revealToken}`)
  })

  describe("the rolling new-device budget", () => {
    const issue = () =>
      testRunEffect(
        handleSettingsMutation({ intent: "issueCert", delivery: "link", auth }) as unknown as Effect.Effect<
          unknown,
          unknown,
          never
        >,
      )

    it("allows a burst of three, then rate-limits the fourth", async () => {
      // The case a 1/day limit turned into a three-day chore: one person
      // arriving with a phone, a laptop and a tablet.
      for (let i = 0; i < 3; i++) expect(await issue()).toMatchObject({ certLinkReady: true })

      const fourth = (await issue()) as { rateLimited?: true; nextAvailable?: string }
      expect(fourth.rateLimited).toBe(true)
      expect(new Date(fourth.nextAvailable!).getTime()).toBeGreaterThan(Date.now())
    })

    it("frees a slot as soon as one of today's devices is revoked", async () => {
      for (let i = 0; i < 3; i++) await issue()
      expect(await issue()).toMatchObject({ rateLimited: true })

      const [first] = await certsFor(auth.user!)
      await seedPrincipal()
      await testRunEffect(
        handleSettingsMutation({
          intent: "revokeCert",
          serialNumber: first.serialNumber,
          auth,
        }) as unknown as Effect.Effect<unknown, unknown, never>,
      )

      // No refund bookkeeping — the revoked cert simply stops occupying a slot.
      expect(await issue()).toMatchObject({ certLinkReady: true })
    })

    it("does not count devices set up more than a day ago", async () => {
      const old = new Date(Date.now() - 25 * 60 * 60 * 1000)
      for (const sn of ["SN-OLD-1", "SN-OLD-2", "SN-OLD-3"]) await seedCert({ serialNumber: sn, issuedAt: old })
      expect(await issue()).toMatchObject({ certLinkReady: true })
    })

    it("does not count renewals — replacing a device never uses a new-device slot", async () => {
      await seedCert({ serialNumber: "SN-BASE", issuedAt: new Date() })
      for (let i = 0; i < 3; i++) {
        await seedCert({ serialNumber: `SN-RENEW-${i}`, issuedAt: new Date(), renewedFromSerial: "SN-BASE" })
      }
      expect(await issue()).toMatchObject({ certLinkReady: true })
    })

    it("counts per user — another account's devices do not consume yours", async () => {
      for (const sn of ["SN-M1", "SN-M2", "SN-M3"]) {
        await seedCert({ serialNumber: sn, username: "mallory", issuedAt: new Date() })
      }
      expect(await issue()).toMatchObject({ certLinkReady: true })
    })
  })

  it("rate-limits a device renewed within the last 24h", async () => {
    await seedCert({ serialNumber: "SN-TWICE" })
    await renew("SN-TWICE")

    const second = await renew("SN-TWICE")
    expect(second).toMatchObject({ rateLimited: true })
  })

  it("rate-limits a certificate that is itself less than a day old", async () => {
    // This is what bounds a renewal chain: the replacement has no successor of
    // its own, so without this it could be renewed again immediately.
    await seedCert({ serialNumber: "SN-FRESH", issuedAt: new Date(Date.now() - 60 * 60 * 1000) })
    expect(await renew("SN-FRESH")).toMatchObject({ rateLimited: true })
  })

  it("refuses an unknown serial", async () => {
    expect(await renew("SN-NOPE")).toEqual({ certError: "notFound" })
  })

  it("refuses another user's serial without issuing anything", async () => {
    await seedCert({ serialNumber: "SN-MALLORY", username: "mallory" })

    expect(await renew("SN-MALLORY")).toEqual({ certError: "notFound" })
    // No existence oracle, and no cert minted for the caller either.
    expect(await certsFor(auth.user!)).toHaveLength(0)
    expect(await certsFor("mallory")).toHaveLength(1)
  })

  it("refuses an already-revoked serial", async () => {
    await seedCert({ serialNumber: "SN-DEAD" })
    await testRunEffect(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.markRevokeCompleted("SN-DEAD")
      }) as Effect.Effect<void, never, never>,
    )

    expect(await renew("SN-DEAD")).toEqual({ certError: "notFound" })
  })

  describe("a certificate whose revocation is under way", () => {
    const mark = (serialNumber: string, state: "pending" | "failed", username?: string) =>
      testRunEffect(
        Effect.gen(function* () {
          const repo = yield* CertificateRepo
          yield* repo.markRevokePending(serialNumber, username)
          if (state === "failed") yield* repo.markRevokeFailed(serialNumber, "vault unreachable")
        }) as Effect.Effect<void, never, never>,
      )

    for (const state of ["pending", "failed"] as const) {
      for (const delivery of ["email", "link"] as const) {
        it(`refuses a ${state} revocation (${delivery} delivery) and issues nothing`, async () => {
          await seedCert({ serialNumber: "SN-GOING" })
          await mark("SN-GOING", state)

          expect(await renew("SN-GOING", delivery)).toEqual({ certError: "revoking" })
          expect(await certsFor(auth.user!)).toHaveLength(1)
        })
      }
    }

    it("refuses before the cooldown: a fresh cert being revoked is not told to wait", async () => {
      await seedCert({ serialNumber: "SN-FRESHGOING", issuedAt: new Date(Date.now() - 60 * 60 * 1000) })
      await mark("SN-FRESHGOING", "pending")

      expect(await renew("SN-FRESHGOING")).toEqual({ certError: "revoking" })
    })

    it("still answers notFound for another user's cert being revoked", async () => {
      await seedCert({ serialNumber: "SN-MALLORY-GOING", username: "mallory" })
      await mark("SN-MALLORY-GOING", "pending", "mallory")

      expect(await renew("SN-MALLORY-GOING")).toEqual({ certError: "notFound" })
    })
  })
})

/** Runs a mutation and keeps every error-level log line, annotations included. */
const runCapturingErrors = async <R>(
  mutation: SettingsMutation,
  provide: (effect: Effect.Effect<unknown, unknown, unknown>) => Effect.Effect<unknown, unknown, R> = (effect) =>
    effect as Effect.Effect<unknown, unknown, R>,
) => {
  const errorLogs: string[] = []
  const capture = Logger.replace(
    Logger.defaultLogger,
    Logger.make(({ logLevel, message, annotations }) => {
      if (logLevel === LogLevel.Error) errorLogs.push(`${String(message)} ${[...HashMap.values(annotations)]}`)
    }),
  )
  const answer = await testRunEffect(
    provide(handleSettingsMutation(mutation)).pipe(Effect.provide(capture), Effect.provide(AuditServiceLive)),
  )
  return { answer, errorLogs }
}

describe("handleSettingsMutation — refusals", () => {
  const noEmail = { ...auth, email: null }

  it.each<[string, SettingsMutation, string]>([
    ["issuing with no address", { intent: "issueCert", delivery: "email", auth: noEmail }, "noEmail"],
    [
      "renewing with no address",
      { intent: "renewCert", serialNumber: "SN", delivery: "email", auth: noEmail },
      "noEmail",
    ],
    ["mailing an unknown link", { intent: "emailRevealLink", revealToken: "nope", auth }, "linkNotFound"],
    ["showing a link with none waiting", { intent: "showClaimLink", delivery: "link", auth }, "noPendingSetup"],
    ["renaming an unknown serial", { intent: "renameCert", serialNumber: "SN-NOPE", label: "x", auth }, "notFound"],
  ])("%s answers its code", async (_name, mutation, code) => {
    const { answer } = await runCapturingErrors(mutation)
    expect(answer).toEqual({ certError: code })
  })

  it.each([
    ["an unknown serial", "SN-NOPE"],
    ["another user's serial", "SN-FOREIGN"],
  ])("revoking %s answers notFound and logs no error", async (_name, serialNumber) => {
    await seedPrincipal()
    await testRunEffect(
      Effect.gen(function* () {
        const repo = yield* CertificateRepo
        yield* repo.store({
          username: "someone-else",
          email: "someone-else@example.com",
          serialNumber: "SN-FOREIGN",
          issuedAt: new Date(),
          expiresAt: new Date(Date.now() + 86_400_000),
        })
      }),
    )
    const { answer, errorLogs } = await runCapturingErrors({ intent: "revokeCert", serialNumber, auth })
    expect(answer).toEqual({ certError: "notFound" })
    expect(errorLogs).toEqual([])
  })
})

describe("handleSettingsMutation — unexpected failures", () => {
  const RAW = "pg: connection refused at 10.0.0.5"
  const SERIAL = "SN-LOGGED-1"
  /** A service whose every call fails the way the real ones do: the raw error wrapped as the cause. */
  const wrapped = new CertificateRepoError({ message: "query failed", cause: new Error(RAW) })
  const broken = new Proxy({}, { get: () => () => Effect.fail(wrapped) }) as never
  const brokenCertificates = (effect: Effect.Effect<unknown, unknown, unknown>) =>
    effect.pipe(Effect.provideService(CertificateRepo, broken))
  const brokenEmail = (effect: Effect.Effect<unknown, unknown, unknown>) =>
    effect.pipe(Effect.provideService(EmailService, broken))
  const brokenReveals = (effect: Effect.Effect<unknown, unknown, unknown>) =>
    effect.pipe(Effect.provideService(CertRevealRepo, broken))

  it.each<[string, SettingsMutation, typeof brokenCertificates]>([
    ["issueFailed", { intent: "issueCert", delivery: "email", auth }, brokenEmail],
    ["sendLinkFailed", { intent: "emailRevealLink", revealToken: "tok", auth }, brokenReveals],
    ["showLinkFailed", { intent: "showClaimLink", delivery: "link", auth }, brokenReveals],
    ["renewFailed", { intent: "renewCert", serialNumber: SERIAL, delivery: "email", auth }, brokenCertificates],
    ["revokeFailed", { intent: "revokeCert", serialNumber: SERIAL, auth }, brokenCertificates],
    ["renameFailed", { intent: "renameCert", serialNumber: SERIAL, label: "x", auth }, brokenCertificates],
  ])("answers %s without the raw text and logs the cause once", async (code, mutation, provide) => {
    await seedPrincipal()
    const { answer, errorLogs } = await runCapturingErrors(mutation, provide)
    expect(answer).toEqual({ certError: code })
    expect(errorLogs).toHaveLength(1)
    expect(errorLogs[0]).toContain(RAW)
    expect(errorLogs[0]).toContain(auth.user)
    if ("serialNumber" in mutation) expect(errorLogs[0]).toContain(mutation.serialNumber)
  })
})
