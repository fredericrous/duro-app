// @vitest-environment node
import { describe, expect } from "vitest"
import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { submitBootstrapInviteWithCallerToken, submitBootstrapInviteAuto } from "./bootstrap.server"
import { InviteRepo, type Invite, inviteStatus } from "~/shared/services/InviteRepo.server"
import { UserManager } from "~/shared/services/UserManager.server"
import { CertManager } from "~/slices/certificates/CertManager.server"
import { CertificateRepo } from "~/shared/services/CertificateRepo.server"
import { CertRevealRepo } from "~/shared/services/CertRevealRepo.server"
import { EmailService, EmailError } from "~/shared/services/EmailService.server"
import { PreferencesRepo } from "~/shared/services/PreferencesRepo.server"
import { AuditService } from "~/shared/governance/AuditService.server"

const mockAudit = Layer.succeed(AuditService, {
  emit: () => Effect.void,
  query: () => Effect.succeed([]),
} as any)

// ---------------------------------------------------------------------------
// Lightweight mocks (mirroring invite.server.test.ts)
// ---------------------------------------------------------------------------

function makeInvite(overrides: Partial<Invite> = {}): Invite {
  // status is derived from the merged flags exactly as the repo does,
  // unless a test overrides it explicitly.
  const base = {
    id: "inv-1",
    token: "tok-inv-1",
    tokenHash: "abc",
    email: "alice@example.com",
    groups: JSON.stringify([1]),
    groupNames: JSON.stringify(["lldap_admin"]),
    invitedBy: "bootstrap",
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
    usedAt: null,
    usedBy: null,
    certIssued: false,
    prCreated: false,
    prNumber: null,
    prMerged: false,
    emailSent: false,
    attempts: 0,
    lastAttemptAt: null,
    reconcileAttempts: 0,
    lastReconcileAt: null,
    lastError: null,
    failedAt: null,
    certUsername: null,
    certVerified: false,
    certVerifiedAt: null,
    revertPrNumber: null,
    revertPrMerged: false,
    locale: "en",
    openToken: "open-inv-1",
    firstOpenedAt: null,
    lastOpenedAt: null,
    openCount: 0,
    lastOpenUserAgent: null,
    firstClickedAt: null,
    lastClickedAt: null,
    clickCount: 0,
    lastClickUserAgent: null,
    messageId: null,
    deliveryStatus: null,
    deliveredAt: null,
    bouncedAt: null,
    lastDeliveryEventAt: null,
    deliveryDetail: null,
    ...overrides,
  }
  return { ...base, status: overrides.status ?? inviteStatus(base) }
}

const mockInviteRepo = (store = new Map<string, Invite>()) =>
  Layer.succeed(InviteRepo, {
    create: (input) =>
      Effect.sync(() => {
        const id = `inv-${store.size + 1}`
        const token = `tok-${id}`
        const openToken = `open-${id}`
        const inv = makeInvite({
          id,
          token,
          openToken,
          email: input.email,
          groups: JSON.stringify(input.groups),
          groupNames: JSON.stringify(input.groupNames),
          invitedBy: input.invitedBy,
        })
        store.set(id, inv)
        return { id, token, openToken, expiresAt: "2099-01-01T00:00:00.000Z" }
      }),
    findById: (id) => Effect.sync(() => store.get(id) ?? null),
    findByTokenHash: () => Effect.sync(() => null),
    recordOpen: (openToken, userAgent) =>
      Effect.sync(() => {
        const inv = [...store.values()].find((i) => i.openToken === openToken)
        if (inv)
          store.set(inv.id, {
            ...inv,
            firstOpenedAt: inv.firstOpenedAt ?? new Date().toISOString(),
            lastOpenedAt: new Date().toISOString(),
            openCount: inv.openCount + 1,
            lastOpenUserAgent: userAgent,
          })
      }),
    recordClick: (tokenHash, userAgent) =>
      Effect.sync(() => {
        const inv = [...store.values()].find((i) => i.tokenHash === tokenHash)
        if (inv)
          store.set(inv.id, {
            ...inv,
            firstClickedAt: inv.firstClickedAt ?? new Date().toISOString(),
            lastClickedAt: new Date().toISOString(),
            clickCount: inv.clickCount + 1,
            lastClickUserAgent: userAgent,
          })
      }),
    setMessageId: (id, messageId) =>
      Effect.sync(() => {
        const inv = store.get(id)
        if (inv) store.set(id, { ...inv, messageId })
      }),
    findByMessageId: (messageId) =>
      Effect.sync(() => [...store.values()].find((i) => i.messageId === messageId) ?? null),
    findLatestByEmail: (email) =>
      Effect.sync(() => [...store.values()].filter((i) => i.email === email).at(-1) ?? null),
    recordDelivery: (id, input) =>
      Effect.sync(() => {
        const inv = store.get(id)
        if (inv)
          store.set(id, {
            ...inv,
            deliveryStatus: input.status,
            deliveredAt: input.status === "delivered" ? (inv.deliveredAt ?? input.at) : inv.deliveredAt,
            bouncedAt: input.status === "bounced" ? (inv.bouncedAt ?? input.at) : inv.bouncedAt,
            lastDeliveryEventAt: input.at,
            deliveryDetail: input.detail,
          })
      }),
    consumeByToken: () => Effect.sync(() => makeInvite()),
    releaseById: (id) =>
      Effect.sync(() => {
        const inv = store.get(id)
        if (inv && inv.usedBy === null) store.set(id, { ...inv, usedAt: null })
      }),
    markUsedBy: () => Effect.void,
    findPending: () => Effect.sync(() => [...store.values()].filter((i) => !i.usedAt && !i.failedAt)),
    incrementAttempt: () => Effect.void,
    incrementAttemptById: () => Effect.void,
    consumeById: () => Effect.sync(() => makeInvite()),
    markCertIssued: (id) =>
      Effect.sync(() => {
        const inv = store.get(id)
        if (inv) store.set(id, { ...inv, certIssued: true })
      }),
    markPRCreated: () => Effect.void,
    markPRMerged: () => Effect.void,
    markEmailSent: (id) =>
      Effect.sync(() => {
        const inv = store.get(id)
        if (inv) store.set(id, { ...inv, emailSent: true })
      }),
    findAwaitingMerge: () => Effect.succeed([]),
    revoke: () => Effect.void,
    deleteById: () => Effect.void,
    recordReconcileError: () => Effect.void,
    markFailed: (id, error) =>
      Effect.sync(() => {
        const inv = store.get(id)
        if (inv) store.set(id, { ...inv, failedAt: new Date().toISOString(), lastError: error })
      }),
    clearReconcileError: () => Effect.void,
    findFailed: () => Effect.sync(() => [...store.values()].filter((i) => i.failedAt != null && !i.usedAt)),
    setCertUsername: (id, username) =>
      Effect.sync(() => {
        const inv = store.get(id)
        if (inv) store.set(id, { ...inv, certUsername: username })
      }),
    markCertVerified: () => Effect.void,
    findAwaitingCertVerification: () => Effect.succeed([]),
    recordRevocation: () => Effect.void,
    findRevocations: () => Effect.succeed([]),
    deleteRevocation: () => Effect.void,
    findRevocationByEmail: () => Effect.succeed(null),
    markRevoking: () => Effect.void,
    markRevertPRCreated: () => Effect.void,
    markRevertPRMerged: () => Effect.void,
    findAwaitingRevertMerge: () => Effect.succeed([]),
  })

const mockUserManager = (
  opts: {
    users?: { id: string; email: string; displayName: string; creationDate: string }[]
    groups?: { id: number; displayName: string }[]
  } = {},
) =>
  Layer.succeed(UserManager, {
    getUsers: Effect.succeed(opts.users ?? []),
    getGroups: Effect.succeed(opts.groups ?? [{ id: 1, displayName: "lldap_admin" }]),
    createUser: () => Effect.void,
    setUserPassword: () => Effect.void,
    addUserToGroup: () => Effect.void,
    deleteUser: () => Effect.void,
  })

const mockCertManager = () =>
  Layer.succeed(CertManager, {
    issueCertAndP12: () =>
      Effect.succeed({
        p12Buffer: Buffer.from("fake"),
        password: "pw",
        serialNumber: "aa:bb",
        notAfter: new Date(Date.now() + 90 * 86400_000),
      }),
    getP12Password: () => Effect.succeed("pw"),
    getP12: () => Effect.succeed(Buffer.from("fake")),
    consumeP12Password: () => Effect.succeed("pw"),
    deleteP12Secret: () => Effect.void,
    checkCertProcessed: () => Effect.succeed(false),
    deleteCertByUsername: () => Effect.void,
    revokeCert: () => Effect.void,
  })

const mockCertificateRepo = () =>
  Layer.succeed(CertificateRepo, {
    store: () => Effect.void,
    setLabel: () => Effect.succeed(1),
    setClaimedPlatform: () => Effect.void,
    listDueRevocations: () => Effect.succeed([]),
    listValid: () => Effect.succeed([]),
    listUnrevoked: () => Effect.succeed([]),
    listRecentNewDevices: () => Effect.succeed([]),
    findLatestRenewalOf: () => Effect.succeed(null),
    listAllByUsernames: () => Effect.succeed({}),
    findBySerial: () => Effect.succeed(null),
    markRevokePending: () => Effect.succeed(1),
    markRevokeCompleted: () => Effect.succeed(true),
    markRevokeFailed: () => Effect.succeed(1),
    markRevokeAbandoned: () => Effect.succeed(20),
    revokeAllForUser: () => Effect.succeed([]),
    findBySerialCanonical: () => Effect.succeed(null),
    setUserId: () => Effect.void,
    updateUsername: () => Effect.void,
  })

const mockPreferencesRepo = () =>
  Layer.succeed(PreferencesRepo, {
    getLocale: () => Effect.succeed("en"),
    getStoredLocale: () => Effect.succeed(null),
    setLocale: () => Effect.void,
    getLastCertRenewal: () => Effect.succeed({ at: null, renewalId: null }),
    setCertRenewal: () => Effect.void,
    clearCertRenewalId: () => Effect.void,
    getDisplayPrefs: () => Effect.succeed({ timezone: null, timeFormat: null }),
    setDisplayPrefs: () => Effect.void,
    getTheme: () => Effect.succeed(null),
    getLinkTargetMode: () => Effect.succeed("same_tab" as const),
    setLinkTargetMode: () => Effect.void,
    setTheme: () => Effect.void,
  })

const mockEmailService = (sendShouldFail = false) =>
  Layer.succeed(EmailService, {
    sendInviteEmail: () =>
      sendShouldFail ? Effect.fail(new EmailError({ message: "SMTP down" })) : Effect.succeed("<invite-test@test>"),
    sendCertRenewalEmail: () => Effect.void,
    sendRecoveryNotificationEmail: () => Effect.void,
    sendNotificationEmail: () => Effect.void,
  })

const mockCertRevealRepo = () =>
  Layer.succeed(CertRevealRepo, {
    create: () => Effect.succeed({ id: "reveal-test", token: "reveal-token-test" }),
    findByTokenHash: () => Effect.succeed(null),
    markRevealed: () => Effect.void,
    findLatestLive: () => Effect.succeed(null),
    findBySerial: () => Effect.succeed(null),
    listUnopenedSerials: () => Effect.succeed([]),
  })

type AllLayersOpts = {
  sendShouldFail?: boolean
  users?: { id: string; email: string; displayName: string; creationDate: string }[]
}

const allLayers = (store: Map<string, Invite>, opts: AllLayersOpts = {}) =>
  Layer.mergeAll(
    mockInviteRepo(store),
    mockUserManager({ users: opts.users }),
    mockCertManager(),
    mockCertificateRepo(),
    mockEmailService(opts.sendShouldFail),
    mockPreferencesRepo(),
    mockCertRevealRepo(),
    mockAudit,
  )

// ---------------------------------------------------------------------------
// Vault HTTP doubles
// ---------------------------------------------------------------------------

interface FakeVaultState {
  secret: { token: string; expires_at: number } | null
  loginCalls: number
  readCalls: number
  deleteCalls: number
}

function makeFakeVault(initial: FakeVaultState["secret"]): {
  state: FakeVaultState
  fetchImpl: typeof fetch
  readSaToken: () => Promise<string>
} {
  const state: FakeVaultState = { secret: initial, loginCalls: 0, readCalls: 0, deleteCalls: 0 }

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
    const method = (init?.method ?? "GET").toUpperCase()

    if (url.endsWith("/v1/auth/kubernetes/login")) {
      state.loginCalls++
      return new Response(JSON.stringify({ auth: { client_token: "fake-vault-token" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }

    if (url.endsWith("/v1/secret/data/duro/bootstrap-token") && method === "GET") {
      state.readCalls++
      if (!state.secret) {
        return new Response(JSON.stringify({ errors: ["not found"] }), { status: 404 })
      }
      return new Response(JSON.stringify({ data: { data: state.secret } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }

    if (url.endsWith("/v1/secret/metadata/duro/bootstrap-token") && method === "DELETE") {
      state.deleteCalls++
      state.secret = null
      return new Response(null, { status: 204 })
    }

    return new Response(JSON.stringify({ errors: ["unexpected url"] }), { status: 500 })
  }

  return { state, fetchImpl, readSaToken: async () => "fake-sa-token" }
}

const VAULT_ADDR = "http://vault.test"

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("submitBootstrapInviteAuto", () => {
  it.effect("happy path: creates invite, deletes Vault token", () => {
    const store = new Map<string, Invite>()
    const vault = makeFakeVault({ token: "vault-token", expires_at: Date.now() + 60_000 })

    return submitBootstrapInviteAuto(
      { email: "alice@example.com" },
      { vaultAddr: VAULT_ADDR, fetchImpl: vault.fetchImpl, readSaToken: vault.readSaToken },
    ).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          expect(result.email).toBe("alice@example.com")
          expect(result.token).toMatch(/^tok-inv-/)
          expect(store.size).toBe(1)
          expect(vault.state.deleteCalls).toBe(1)
          expect(vault.state.secret).toBeNull()
        }),
      ),
      Effect.provide(allLayers(store)),
    )
  })

  it.effect("token expired: fails, Vault token NOT deleted", () => {
    const store = new Map<string, Invite>()
    const vault = makeFakeVault({ token: "vault-token", expires_at: Date.now() - 1000 })

    return submitBootstrapInviteAuto(
      { email: "alice@example.com" },
      { vaultAddr: VAULT_ADDR, fetchImpl: vault.fetchImpl, readSaToken: vault.readSaToken },
    ).pipe(
      Effect.flip,
      Effect.tap((err) =>
        Effect.sync(() => {
          expect(err.code).toBe("token_expired")
          expect(vault.state.deleteCalls).toBe(0)
          expect(vault.state.secret).not.toBeNull()
          expect(store.size).toBe(0)
        }),
      ),
      Effect.provide(allLayers(store)),
    )
  })

  it.effect("queueInvite failure (SMTP): fails, Vault token NOT deleted", () => {
    const store = new Map<string, Invite>()
    const vault = makeFakeVault({ token: "vault-token", expires_at: Date.now() + 60_000 })

    return submitBootstrapInviteAuto(
      { email: "alice@example.com" },
      { vaultAddr: VAULT_ADDR, fetchImpl: vault.fetchImpl, readSaToken: vault.readSaToken },
    ).pipe(
      Effect.flip,
      Effect.tap((err) =>
        Effect.sync(() => {
          expect(err.code).toBe("queue_failed")
          expect(vault.state.deleteCalls).toBe(0)
          expect(vault.state.secret).not.toBeNull()
        }),
      ),
      Effect.provide(allLayers(store, { sendShouldFail: true })),
    )
  })

  it.effect("email already in LLDAP: re-sends mTLS cert, deletes Vault token, creates no invite", () => {
    const store = new Map<string, Invite>()
    const vault = makeFakeVault({ token: "vault-token", expires_at: Date.now() + 60_000 })

    return submitBootstrapInviteAuto(
      { email: "alice@example.com" },
      { vaultAddr: VAULT_ADDR, fetchImpl: vault.fetchImpl, readSaToken: vault.readSaToken },
    ).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          expect(result.email).toBe("alice@example.com")
          expect(result.resent).toBe(true)
          // No new invite row — the existing account is kept as-is.
          expect(store.size).toBe(0)
          // Re-send succeeded, so the one-time Vault token is consumed.
          expect(vault.state.deleteCalls).toBe(1)
          expect(vault.state.secret).toBeNull()
        }),
      ),
      Effect.provide(
        allLayers(store, {
          users: [{ id: "alice", email: "alice@example.com", displayName: "Alice", creationDate: "2025-01-01" }],
        }),
      ),
    )
  })

  it.effect("no token in Vault: returns no_token", () => {
    const store = new Map<string, Invite>()
    const vault = makeFakeVault(null)

    return submitBootstrapInviteAuto(
      { email: "alice@example.com" },
      { vaultAddr: VAULT_ADDR, fetchImpl: vault.fetchImpl, readSaToken: vault.readSaToken },
    ).pipe(
      Effect.flip,
      Effect.tap((err) =>
        Effect.sync(() => {
          expect(err.code).toBe("no_token")
        }),
      ),
      Effect.provide(allLayers(store)),
    )
  })
})

describe("submitBootstrapInviteWithCallerToken", () => {
  it.effect("token mismatch: fails, Vault token NOT deleted", () => {
    const store = new Map<string, Invite>()
    const vault = makeFakeVault({ token: "vault-token", expires_at: Date.now() + 60_000 })

    return submitBootstrapInviteWithCallerToken(
      { token: "WRONG", email: "alice@example.com" },
      { vaultAddr: VAULT_ADDR, fetchImpl: vault.fetchImpl, readSaToken: vault.readSaToken },
    ).pipe(
      Effect.flip,
      Effect.tap((err) =>
        Effect.sync(() => {
          expect(err.code).toBe("token_mismatch")
          expect(vault.state.deleteCalls).toBe(0)
          expect(vault.state.secret).not.toBeNull()
          expect(store.size).toBe(0)
        }),
      ),
      Effect.provide(allLayers(store)),
    )
  })

  it.effect("matching token: creates invite, deletes Vault token", () => {
    const store = new Map<string, Invite>()
    const vault = makeFakeVault({ token: "vault-token", expires_at: Date.now() + 60_000 })

    return submitBootstrapInviteWithCallerToken(
      { token: "vault-token", email: "alice@example.com" },
      { vaultAddr: VAULT_ADDR, fetchImpl: vault.fetchImpl, readSaToken: vault.readSaToken },
    ).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          expect(result.email).toBe("alice@example.com")
          expect(vault.state.deleteCalls).toBe(1)
          expect(vault.state.secret).toBeNull()
        }),
      ),
      Effect.provide(allLayers(store)),
    )
  })
})

describe("bootstrap mutex", () => {
  it.effect("rejects a concurrent submit with bootstrap_in_progress", () => {
    const store = new Map<string, Invite>()
    const vault = makeFakeVault({ token: "vault-token", expires_at: Date.now() + 60_000 })
    const deps = { vaultAddr: VAULT_ADDR, fetchImpl: vault.fetchImpl, readSaToken: vault.readSaToken }

    const first = submitBootstrapInviteAuto({ email: "alice@example.com" }, deps)
    const second = submitBootstrapInviteAuto({ email: "bob@example.com" }, deps)

    return Effect.all([first.pipe(Effect.either), second.pipe(Effect.either)], { concurrency: 2 }).pipe(
      Effect.tap((results) =>
        Effect.sync(() => {
          const errs = results.flatMap((r) => (r._tag === "Left" ? [r.left] : []))
          // Exactly one of the two must hit the in-progress branch; the other succeeds.
          expect(errs.length).toBe(1)
          expect(errs[0].code).toBe("bootstrap_in_progress")
        }),
      ),
      Effect.provide(allLayers(store)),
    )
  })
})
