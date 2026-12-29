import { Effect, Layer } from "effect"
import {
  InviteRepo,
  InviteError,
  type Invite,
  type Revocation,
  inviteStatus,
} from "~/shared/services/InviteRepo.server"
import { UserManager, type ManagedUser } from "~/shared/services/UserManager.server"
import { CertManager } from "~/slices/certificates/CertManager.server"
import { EmailService } from "~/shared/services/EmailService.server"
import { PreferencesRepo } from "~/shared/services/PreferencesRepo.server"
import { CertificateRepo } from "~/shared/services/CertificateRepo.server"
import { CertRevealRepo } from "~/shared/services/CertRevealRepo.server"
import { AuditService } from "~/shared/governance/AuditService.server"

export const mockAudit = Layer.succeed(AuditService, {
  emit: () => Effect.void,
  query: () => Effect.succeed([]),
} as any)

// --- Mock helpers ---

export function makeInvite(overrides: Partial<Invite> = {}): Invite {
  // status is derived from the merged flags exactly as the repo does,
  // unless a test overrides it explicitly.
  const base = {
    id: "inv-1",
    token: "tok-inv-1",
    tokenHash: "abc123",
    email: "alice@example.com",
    groups: JSON.stringify([1, 2]),
    groupNames: JSON.stringify(["friends", "family"]),
    invitedBy: "admin",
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

// Mock layers

export const mockInviteRepo = (store: Map<string, Invite> = new Map(), revocations: Revocation[] = []) =>
  Layer.succeed(InviteRepo, {
    create: (input) =>
      Effect.sync(() => {
        const id = `inv-${store.size + 1}`
        const token = `tok-${id}`
        const openToken = `open-${id}`
        const invite = makeInvite({
          id,
          token,
          openToken,
          email: input.email,
          groups: JSON.stringify(input.groups),
          groupNames: JSON.stringify(input.groupNames),
          invitedBy: input.invitedBy,
        })
        store.set(id, invite)
        return { id, token, openToken, expiresAt: "2099-01-01T00:00:00.000Z" }
      }),
    findById: (id) => Effect.sync(() => store.get(id) ?? null),
    findByTokenHash: (_hash) => Effect.sync(() => null),
    recordOpen: (openToken, userAgent) =>
      Effect.sync(() => {
        const invite = [...store.values()].find((i) => i.openToken === openToken)
        if (invite)
          store.set(invite.id, {
            ...invite,
            firstOpenedAt: invite.firstOpenedAt ?? new Date().toISOString(),
            lastOpenedAt: new Date().toISOString(),
            openCount: invite.openCount + 1,
            lastOpenUserAgent: userAgent,
          })
      }),
    recordClick: (tokenHash, userAgent) =>
      Effect.sync(() => {
        const invite = [...store.values()].find((i) => i.tokenHash === tokenHash)
        if (invite)
          store.set(invite.id, {
            ...invite,
            firstClickedAt: invite.firstClickedAt ?? new Date().toISOString(),
            lastClickedAt: new Date().toISOString(),
            clickCount: invite.clickCount + 1,
            lastClickUserAgent: userAgent,
          })
      }),
    setMessageId: (id, messageId) =>
      Effect.sync(() => {
        const invite = store.get(id)
        if (invite) store.set(id, { ...invite, messageId })
      }),
    findByMessageId: (messageId) =>
      Effect.sync(() => [...store.values()].find((i) => i.messageId === messageId) ?? null),
    findLatestByEmail: (email) =>
      Effect.sync(() => [...store.values()].filter((i) => i.email === email).at(-1) ?? null),
    recordDelivery: (id, input) =>
      Effect.sync(() => {
        const invite = store.get(id)
        if (invite)
          store.set(id, {
            ...invite,
            deliveryStatus: input.status,
            deliveredAt: input.status === "delivered" ? (invite.deliveredAt ?? input.at) : invite.deliveredAt,
            bouncedAt: input.status === "bounced" ? (invite.bouncedAt ?? input.at) : invite.bouncedAt,
            lastDeliveryEventAt: input.at,
            deliveryDetail: input.detail,
          })
      }),
    consumeByToken: (rawToken) =>
      Effect.sync(() => {
        const id = rawToken.replace("tok-", "")
        const invite = store.get(id)
        if (!invite) throw new InviteError({ message: "not found" })
        const consumed = { ...invite, usedAt: new Date().toISOString() }
        store.set(id, consumed)
        return consumed
      }),
    releaseById: (id) =>
      Effect.sync(() => {
        const inv = store.get(id)
        if (inv && inv.usedBy === null) store.set(id, { ...inv, usedAt: null })
      }),
    markUsedBy: (id, username) =>
      Effect.sync(() => {
        const invite = store.get(id)
        if (invite) store.set(id, { ...invite, usedBy: username })
      }),
    findPending: () => Effect.sync(() => [...store.values()].filter((i) => !i.usedAt)),
    incrementAttempt: () => Effect.void,
    incrementAttemptById: () => Effect.void,
    consumeById: (id) =>
      Effect.sync(() => {
        const invite = store.get(id)
        if (!invite || invite.usedAt) throw new InviteError({ message: "not found" })
        const consumed = { ...invite, usedAt: new Date().toISOString() }
        store.set(id, consumed)
        return consumed
      }),
    markCertIssued: (id) =>
      Effect.sync(() => {
        const invite = store.get(id)
        if (invite) store.set(id, { ...invite, certIssued: true })
      }),
    markPRCreated: (id, prNumber) =>
      Effect.sync(() => {
        const invite = store.get(id)
        if (invite) store.set(id, { ...invite, prCreated: true, prNumber })
      }),
    markPRMerged: (id) =>
      Effect.sync(() => {
        const invite = store.get(id)
        if (invite) store.set(id, { ...invite, prMerged: true })
      }),
    markEmailSent: (id) =>
      Effect.sync(() => {
        const invite = store.get(id)
        if (invite) store.set(id, { ...invite, emailSent: true })
      }),
    findAwaitingMerge: () =>
      Effect.sync(() =>
        [...store.values()].filter(
          (i) => i.prCreated && !i.emailSent && i.prNumber != null && !i.usedAt && !i.failedAt,
        ),
      ),
    revoke: () => Effect.void,
    deleteById: (id) =>
      Effect.sync(() => {
        store.delete(id)
      }),
    recordReconcileError: (id, error) =>
      Effect.sync(() => {
        const invite = store.get(id)
        if (invite)
          store.set(id, {
            ...invite,
            reconcileAttempts: invite.reconcileAttempts + 1,
            lastReconcileAt: new Date().toISOString(),
            lastError: error,
          })
      }),
    markFailed: (id, error) =>
      Effect.sync(() => {
        const invite = store.get(id)
        if (invite) store.set(id, { ...invite, failedAt: new Date().toISOString(), lastError: error })
      }),
    clearReconcileError: (id) =>
      Effect.sync(() => {
        const invite = store.get(id)
        if (invite)
          store.set(id, { ...invite, reconcileAttempts: 0, lastReconcileAt: null, lastError: null, failedAt: null })
      }),
    findFailed: () => Effect.sync(() => [...store.values()].filter((i) => i.failedAt != null && !i.usedAt)),
    setCertUsername: (id, username) =>
      Effect.sync(() => {
        const invite = store.get(id)
        if (invite) store.set(id, { ...invite, certUsername: username })
      }),
    markCertVerified: (id) =>
      Effect.sync(() => {
        const invite = store.get(id)
        if (invite) store.set(id, { ...invite, certVerified: true, certVerifiedAt: new Date().toISOString() })
      }),
    findAwaitingCertVerification: () =>
      Effect.sync(() =>
        [...store.values()].filter(
          (i) => i.emailSent && !i.certVerified && i.certUsername != null && !i.usedAt && !i.failedAt,
        ),
      ),
    recordRevocation: (email, username, revokedBy, reason?) =>
      Effect.sync(() => {
        revocations.push({
          id: `rev-${revocations.length + 1}`,
          email,
          username,
          reason: reason ?? null,
          revokedAt: new Date().toISOString(),
          revokedBy,
        })
      }),
    findRevocations: () => Effect.sync(() => revocations),
    deleteRevocation: (id) =>
      Effect.sync(() => {
        const idx = revocations.findIndex((r) => r.id === id)
        if (idx >= 0) revocations.splice(idx, 1)
      }),
    findRevocationByEmail: (email) => Effect.sync(() => revocations.find((r) => r.email === email) ?? null),
    markRevoking: (id) =>
      Effect.sync(() => {
        const invite = store.get(id)
        if (invite) store.set(id, { ...invite, usedAt: new Date().toISOString(), usedBy: "__revoking__" })
      }),
    markRevertPRCreated: (id, prNumber) =>
      Effect.sync(() => {
        const invite = store.get(id)
        if (invite) store.set(id, { ...invite, revertPrNumber: prNumber })
      }),
    markRevertPRMerged: (id) =>
      Effect.sync(() => {
        const invite = store.get(id)
        if (invite) store.set(id, { ...invite, revertPrMerged: true, usedBy: "__revoked__" })
      }),
    findAwaitingRevertMerge: () =>
      Effect.sync(() =>
        [...store.values()].filter((i) => i.usedBy === "__revoking__" && i.revertPrNumber != null && !i.revertPrMerged),
      ),
  })

export const mockUserManager = (calls: { method: string; args: unknown[] }[] = [], users: ManagedUser[] = []) =>
  Layer.succeed(UserManager, {
    getUsers: Effect.succeed(users),
    getGroups: Effect.succeed([]),
    createUser: (input) =>
      Effect.sync(() => {
        calls.push({ method: "createUser", args: [input] })
      }),
    setUserPassword: (userId, password) =>
      Effect.sync(() => {
        calls.push({ method: "setUserPassword", args: [userId, password] })
      }),
    addUserToGroup: (userId, groupId) =>
      Effect.sync(() => {
        calls.push({ method: "addUserToGroup", args: [userId, groupId] })
      }),
    deleteUser: (userId) =>
      Effect.sync(() => {
        calls.push({ method: "deleteUser", args: [userId] })
      }),
  })

export const mockCertManager = (calls: { method: string; args: unknown[] }[] = []) =>
  Layer.succeed(CertManager, {
    issueCertAndP12: (_email, _id) => {
      calls.push({ method: "issueCertAndP12", args: [_email, _id] })
      return Effect.succeed({
        p12Buffer: Buffer.from("fake"),
        password: "pass",
        serialNumber: "aa:bb:cc:dd",
        notAfter: new Date(Date.now() + 90 * 24 * 3600_000),
      })
    },
    getP12Password: () => Effect.succeed("pass"),
    getP12: () => Effect.succeed(Buffer.from("fake")),
    consumeP12Password: () => Effect.succeed("pass"),
    deleteP12Secret: (id) => {
      calls.push({ method: "deleteP12Secret", args: [id] })
      return Effect.void
    },
    checkCertProcessed: () => Effect.succeed(false),
    deleteCertByUsername: (username) => {
      calls.push({ method: "deleteCertByUsername", args: [username] })
      return Effect.void
    },
    revokeCert: (serialNumber) => {
      calls.push({ method: "revokeCert", args: [serialNumber] })
      return Effect.void
    },
  })

export const mockCertificateRepo = (calls: { method: string; args: unknown[] }[] = []) =>
  Layer.succeed(CertificateRepo, {
    store: (cert) => {
      calls.push({ method: "store", args: [cert] })
      return Effect.void
    },
    setLabel: (_serial, _username, _label) => Effect.succeed(1),
    setClaimedPlatform: () => Effect.void,
    listDueRevocations: () => Effect.succeed([]),
    listValid: () => Effect.succeed([]),
    listUnrevoked: () => Effect.succeed([]),
    listRecentNewDevices: () => Effect.succeed([]),
    findLatestRenewalOf: () => Effect.succeed(null),
    listAllByUsernames: () => Effect.succeed({}),
    findBySerial: () => Effect.succeed(null),
    markRevokePending: (_serial, _username?) => {
      calls.push({ method: "markRevokePending", args: [_serial, _username] })
      return Effect.succeed(1)
    },
    markRevokeCompleted: (serial) => {
      calls.push({ method: "markRevokeCompleted", args: [serial] })
      return Effect.succeed(true)
    },
    markRevokeFailed: (serial, error) => {
      calls.push({ method: "markRevokeFailed", args: [serial, error] })
      return Effect.succeed(1)
    },
    markRevokeAbandoned: () => Effect.succeed(20),
    revokeAllForUser: (_username) => {
      calls.push({ method: "revokeAllForUser", args: [_username] })
      return Effect.succeed([])
    },
    findBySerialCanonical: () => Effect.succeed(null),
    setUserId: (inviteId, userId) => {
      calls.push({ method: "setUserId", args: [inviteId, userId] })
      return Effect.void
    },
    updateUsername: (oldUsername, newUsername) => {
      calls.push({ method: "updateUsername", args: [oldUsername, newUsername] })
      return Effect.void
    },
  })

export const mockEmailService = (calls: { method: string; args: unknown[] }[] = []) =>
  Layer.succeed(EmailService, {
    sendInviteEmail: (email, token, invitedBy, locale, _openToken, inviteId) => {
      calls.push({ method: "sendInviteEmail", args: [email, token, invitedBy, locale] })
      return Effect.succeed(`<invite-${inviteId ?? "x"}@test>`)
    },
    sendCertRenewalEmail: (email, locale, revealToken) => {
      calls.push({ method: "sendCertRenewalEmail", args: [email, locale, revealToken] })
      return Effect.void
    },
    sendRecoveryNotificationEmail: () => Effect.void,
    sendNotificationEmail: () => Effect.void,
  })

export const mockPreferencesRepo = () =>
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

export const mockCertRevealRepo = (calls: { method: string; args: unknown[] }[] = []) =>
  Layer.succeed(CertRevealRepo, {
    create: (...args) => {
      calls.push({ method: "create", args })
      return Effect.succeed({ id: "reveal-id", token: "reveal-tok" })
    },
    findByTokenHash: (...args) => {
      calls.push({ method: "findByTokenHash", args })
      return Effect.succeed(null)
    },
    markRevealed: (...args) => {
      calls.push({ method: "markRevealed", args })
      return Effect.void
    },
    findLatestLive: () => Effect.succeed(null),
    findBySerial: () => Effect.succeed(null),
    listUnopenedSerials: () => Effect.succeed([]),
  })
