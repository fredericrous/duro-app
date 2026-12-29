// @vitest-environment node
import { describe, expect } from "vitest"
import { it } from "@effect/vitest"
import { type Context, Effect, Layer } from "effect"
import { queueInvite, acceptInvite, acceptInviteById, revokeInvite, revokeUser } from "./invite.server"
import { InviteError, type Invite, type Revocation } from "~/shared/services/InviteRepo.server"
import { UserManager, UserManagerError, type ManagedUser } from "~/shared/services/UserManager.server"
import { EmailService, EmailError } from "~/shared/services/EmailService.server"
import { PreferencesRepo } from "~/shared/services/PreferencesRepo.server"
import { CertificateRepo } from "~/shared/services/CertificateRepo.server"
import { AuditService } from "~/shared/governance/AuditService.server"
import {
  mockAudit,
  makeInvite,
  mockInviteRepo,
  mockUserManager,
  mockCertManager,
  mockCertificateRepo,
  mockEmailService,
  mockPreferencesRepo,
} from "~/test/invite-mocks"

describe("queueInvite", () => {
  it.effect("fully revokes a stale failed invite before re-inviting (cleans up its Vault cert)", () => {
    const store = new Map<string, Invite>()
    // A previous invite for this email that failed after its cert was issued.
    store.set(
      "stale-1",
      makeInvite({
        id: "stale-1",
        email: "alice@example.com",
        certIssued: true,
        certUsername: "alice",
        failedAt: new Date().toISOString(),
      }),
    )
    const certCalls: { method: string; args: unknown[] }[] = []
    const certRepoCalls: { method: string; args: unknown[] }[] = []

    return queueInvite({
      email: "alice@example.com",
      groups: [1],
      groupNames: ["friends"],
      invitedBy: "admin",
    }).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          // The full revokeInvite cleanup ran on the stale invite — not just
          // inviteRepo.revoke (which would orphan the Vault P12 + serial).
          expect(certCalls.find((c) => c.method === "deleteP12Secret" && c.args[0] === "stale-1")).toBeDefined()
          expect(certCalls.find((c) => c.method === "deleteCertByUsername" && c.args[0] === "alice")).toBeDefined()
          expect(certRepoCalls.find((c) => c.method === "revokeAllForUser" && c.args[0] === "alice")).toBeDefined()
        }),
      ),
      Effect.provide(
        Layer.mergeAll(
          mockInviteRepo(store),
          mockCertManager(certCalls),
          mockEmailService(),
          mockCertificateRepo(certRepoCalls),
          mockUserManager(),
          mockPreferencesRepo(),
          mockAudit,
        ),
      ),
    )
  })

  it.effect("delivery:'link' issues the cert but sends no email, and returns the token + expiry", () => {
    const store = new Map<string, Invite>()
    const certCalls: { method: string; args: unknown[] }[] = []
    const emailCalls: { method: string; args: unknown[] }[] = []

    return queueInvite({
      email: "alice@example.com",
      groups: [1],
      groupNames: ["friends"],
      invitedBy: "admin",
      delivery: "link",
    }).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          // The admin hands the link over themselves — nothing must be mailed,
          // or the recipient gets two live paths to the same token.
          expect(emailCalls).toHaveLength(0)
          expect(result.success).toBe(true)
          expect(result.token).toBeTruthy()
          expect(result.expiresAt).toBeTruthy()
          // The cert is still minted up front, exactly as for an emailed invite.
          expect(certCalls.some((c) => c.method === "issueCertAndP12")).toBe(true)
        }),
      ),
      Effect.provide(
        Layer.mergeAll(
          mockInviteRepo(store),
          mockCertManager(certCalls),
          mockEmailService(emailCalls),
          mockCertificateRepo(),
          mockUserManager(),
          mockPreferencesRepo(),
          mockAudit,
        ),
      ),
    )
  })

  it.effect("creates an invite, issues cert, and sends email", () => {
    const store = new Map<string, Invite>()
    const certCalls: { method: string; args: unknown[] }[] = []
    const emailCalls: { method: string; args: unknown[] }[] = []

    return queueInvite({
      email: "alice@example.com",
      groups: [1, 2],
      groupNames: ["friends", "family"],
      invitedBy: "admin",
    }).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          expect(result.success).toBe(true)
          expect(result.message).toContain("alice@example.com")
          expect(store.size).toBe(1)

          const invite = [...store.values()][0]
          expect(invite.certIssued).toBe(true)
          expect(invite.emailSent).toBe(true)
          expect(invite.certUsername).toBe("alice")

          // Cert issued
          expect(certCalls.find((c) => c.method === "issueCertAndP12")).toBeDefined()

          // Email sent
          const emailCall = emailCalls.find((c) => c.method === "sendInviteEmail")
          expect(emailCall).toBeDefined()
          expect(emailCall!.args[0]).toBe("alice@example.com")
        }),
      ),
      Effect.provide(
        Layer.mergeAll(
          mockInviteRepo(store),
          mockCertManager(certCalls),
          mockEmailService(emailCalls),
          mockCertificateRepo(),
          mockUserManager(),
          mockPreferencesRepo(),
          mockAudit,
        ),
      ),
    )
  })

  it.effect("sends in the recipient's stored locale when one exists (overriding the caller)", () => {
    const store = new Map<string, Invite>()
    const emailCalls: { method: string; args: unknown[] }[] = []
    // The invited email already maps to a user who saved a French preference.
    const existing: ManagedUser = {
      id: "alice",
      email: "alice@example.com",
      displayName: "Alice",
      creationDate: "2026-01-01",
    }
    const prefsFr = Layer.succeed(PreferencesRepo, {
      getLocale: () => Effect.succeed("fr"),
      getStoredLocale: () => Effect.succeed("fr"),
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

    return queueInvite({
      email: "alice@example.com",
      groups: [1],
      groupNames: ["friends"],
      invitedBy: "admin",
      locale: "en", // caller asks for English…
    }).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          const call = emailCalls.find((c) => c.method === "sendInviteEmail")
          // …but the stored French preference wins.
          expect(call!.args[3]).toBe("fr")
        }),
      ),
      Effect.provide(
        Layer.mergeAll(
          mockInviteRepo(store),
          mockCertManager(),
          mockEmailService(emailCalls),
          mockCertificateRepo(),
          mockUserManager([], [existing]),
          prefsFr,
          mockAudit,
        ),
      ),
    )
  })

  it.effect("marks invite as failed when email sending fails", () => {
    const store = new Map<string, Invite>()
    const certCalls: { method: string; args: unknown[] }[] = []

    const failingEmail = Layer.succeed(EmailService, {
      sendInviteEmail: () => Effect.fail(new EmailError({ message: "SMTP down" })),
      // (typed as Effect<string>; the failure short-circuits before the value)
      sendCertRenewalEmail: () => Effect.void,
      sendRecoveryNotificationEmail: () => Effect.void,
      sendNotificationEmail: () => Effect.void,
    } as EmailService["Type"])

    return queueInvite({
      email: "alice@example.com",
      groups: [1, 2],
      groupNames: ["friends", "family"],
      invitedBy: "admin",
    }).pipe(
      Effect.flip,
      Effect.tap(() =>
        Effect.sync(() => {
          const invite = [...store.values()][0]
          expect(invite.certIssued).toBe(true)
          expect(invite.emailSent).toBe(false)
          expect(invite.failedAt).not.toBeNull()
          expect(invite.lastError).toBe("SMTP down")
        }),
      ),
      Effect.provide(
        Layer.mergeAll(
          mockInviteRepo(store),
          mockCertManager(certCalls),
          failingEmail,
          mockCertificateRepo(),
          mockUserManager(),
          mockPreferencesRepo(),
          mockAudit,
        ),
      ),
    )
  })
})

describe("acceptInvite", () => {
  it.effect("consumes the invite, creates user, sets password, and adds to groups", () => {
    const store = new Map<string, Invite>()
    store.set("inv-1", makeInvite())
    const userCalls: { method: string; args: unknown[] }[] = []
    const certCalls: { method: string; args: unknown[] }[] = []

    const layer = Layer.mergeAll(
      mockInviteRepo(store),
      mockUserManager(userCalls),
      mockCertManager(certCalls),
      mockCertificateRepo(),
    )

    return acceptInvite("tok-inv-1", {
      username: "alice",
      password: "s3cret",
    }).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          expect(result.success).toBe(true)

          // Invite consumed
          expect(store.get("inv-1")!.usedAt).not.toBeNull()
          expect(store.get("inv-1")!.usedBy).toBe("alice")

          // User management calls in order: createUser, setUserPassword, addUserToGroup x2
          expect(userCalls).toHaveLength(4)
          expect(userCalls[0].method).toBe("createUser")
          expect(userCalls[1].method).toBe("setUserPassword")
          expect(userCalls[1].args).toEqual(["alice", "s3cret"])
          expect(userCalls[2].method).toBe("addUserToGroup")
          expect(userCalls[2].args).toEqual(["alice", 1])
          expect(userCalls[3].method).toBe("addUserToGroup")
          expect(userCalls[3].args).toEqual(["alice", 2])
        }),
      ),
      Effect.provide(layer),
    )
  })

  it.effect("rolls back user when setUserPassword fails", () => {
    const store = new Map<string, Invite>()
    store.set("inv-1", makeInvite())
    const userCalls: { method: string; args: unknown[] }[] = []
    const certCalls: { method: string; args: unknown[] }[] = []

    const layer = Layer.mergeAll(
      mockInviteRepo(store),
      Layer.succeed(UserManager, {
        getUsers: Effect.succeed([]),
        getGroups: Effect.succeed([]),
        createUser: (input) =>
          Effect.sync(() => {
            userCalls.push({ method: "createUser", args: [input] })
          }),
        setUserPassword: () => Effect.fail(new UserManagerError({ message: "password policy violation" })),
        addUserToGroup: () => Effect.void,
        deleteUser: (userId) =>
          Effect.sync(() => {
            userCalls.push({ method: "deleteUser", args: [userId] })
          }),
      }),
      mockCertManager(certCalls),
      mockCertificateRepo(),
    )

    return acceptInvite("tok-inv-1", {
      username: "alice",
      password: "weak",
    }).pipe(
      Effect.flip,
      Effect.tap((error) =>
        Effect.sync(() => {
          expect(error).toBeInstanceOf(UserManagerError)
          // User should have been rolled back
          const deleteCall = userCalls.find((c) => c.method === "deleteUser")
          expect(deleteCall).toBeDefined()
          expect(deleteCall!.args).toEqual(["alice"])
          // ...and the invite handed back. `consumeByToken` claims it before
          // the account exists, so leaving it claimed after a rollback strands
          // the recipient on "Already Joined" with nothing to log in to.
          expect(store.get("inv-1")!.usedAt).toBeNull()
          expect(store.get("inv-1")!.usedBy).toBeNull()
        }),
      ),
      Effect.provide(layer),
    )
  })
})

describe("revokeInvite", () => {
  it.effect("cleans up cert secrets and revokes invite", () => {
    const store = new Map<string, Invite>()
    store.set(
      "inv-1",
      makeInvite({
        certIssued: true,
        certUsername: "alice",
      }),
    )
    const certCalls: { method: string; args: unknown[] }[] = []

    return revokeInvite("inv-1", "admin-sub").pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          // Cert cleanup
          expect(certCalls.find((c) => c.method === "deleteP12Secret")).toBeDefined()
          expect(certCalls.find((c) => c.method === "deleteCertByUsername" && c.args[0] === "alice")).toBeDefined()
        }),
      ),
      Effect.provide(
        Layer.mergeAll(mockInviteRepo(store), mockCertManager(certCalls), mockCertificateRepo(), mockAudit),
      ),
    )
  })

  it.effect("derives certUsername from email when not set", () => {
    const store = new Map<string, Invite>()
    store.set(
      "inv-1",
      makeInvite({
        certIssued: true,
        certUsername: null,
        email: "bob.smith@example.com",
      }),
    )
    const certCalls: { method: string; args: unknown[] }[] = []

    return revokeInvite("inv-1", "admin-sub").pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          expect(certCalls.find((c) => c.method === "deleteCertByUsername" && c.args[0] === "bobsmith")).toBeDefined()
        }),
      ),
      Effect.provide(
        Layer.mergeAll(mockInviteRepo(store), mockCertManager(certCalls), mockCertificateRepo(), mockAudit),
      ),
    )
  })
})

describe("revokeUser", () => {
  it.effect("deletes user, cleans up cert, and records revocation", () => {
    const userCalls: { method: string; args: unknown[] }[] = []
    const certCalls: { method: string; args: unknown[] }[] = []
    const revocations: Revocation[] = []

    return revokeUser(
      "alice",
      "alice@example.com",
      { principalId: "principal-admin-uuid", revokedBy: "admin" },
      "No longer needed",
    ).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          // User deleted
          expect(userCalls.find((c) => c.method === "deleteUser" && c.args[0] === "alice")).toBeDefined()

          // Cert secret cleaned up
          expect(certCalls.find((c) => c.method === "deleteCertByUsername" && c.args[0] === "alice")).toBeDefined()

          // Revocation recorded
          expect(revocations).toHaveLength(1)
          expect(revocations[0].email).toBe("alice@example.com")
          expect(revocations[0].username).toBe("alice")
          expect(revocations[0].reason).toBe("No longer needed")
          expect(revocations[0].revokedBy).toBe("admin")
        }),
      ),
      Effect.provide(
        Layer.mergeAll(
          mockInviteRepo(new Map(), revocations),
          mockUserManager(userCalls),
          mockCertManager(certCalls),
          mockCertificateRepo(),
          mockAudit,
        ),
      ),
    )
  })
})

describe("audit emissions", () => {
  it.effect("queueInvite emits a cert.issued audit event", () => {
    const store = new Map<string, Invite>()
    const events: string[] = []
    const capturingAudit = Layer.succeed(AuditService, {
      emit: (e: { eventType: string }) => Effect.sync(() => void events.push(e.eventType)),
      query: () => Effect.succeed([]),
    } as any)

    return queueInvite({
      email: "alice@example.com",
      groups: [1],
      groupNames: ["friends"],
      invitedBy: "admin",
    }).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          expect(events).toContain("cert.issued")
        }),
      ),
      Effect.provide(
        Layer.mergeAll(
          mockInviteRepo(store),
          mockCertManager(),
          mockEmailService(),
          mockCertificateRepo(),
          mockUserManager(),
          mockPreferencesRepo(),
          capturingAudit,
        ),
      ),
    )
  })

  it.effect("revokeUser emits user.revoked and cert.revoked audit events naming the principal", () => {
    type AuditEvent = Parameters<Context.Tag.Service<typeof AuditService>["emit"]>[0]
    const events: AuditEvent[] = []
    const capturingAudit = Layer.succeed(AuditService, {
      emit: (e: AuditEvent) => Effect.sync(() => void events.push(e)),
      query: () => Effect.succeed([]),
    } as any)
    // A CertificateRepo that returns one active serial so the revoke loop runs
    // and a cert.revoked event is emitted after markRevokeCompleted.
    const certRepoWithSerial = Layer.succeed(CertificateRepo, {
      store: () => Effect.void,
      setLabel: () => Effect.succeed(1),
      setClaimedPlatform: () => Effect.void,
      listValid: () => Effect.succeed([]),
      listAllByUsernames: () => Effect.succeed({}),
      findBySerial: () => Effect.succeed(null),
      markRevokePending: () => Effect.succeed(1),
      markRevokeCompleted: () => Effect.succeed(true),
      markRevokeFailed: () => Effect.succeed(1),
      markRevokeAbandoned: () => Effect.succeed(20),
      revokeAllForUser: () => Effect.succeed(["serial-1"]),
      findBySerialCanonical: () => Effect.succeed(null),
      setUserId: () => Effect.void,
      updateUsername: () => Effect.void,
    } as any)

    return revokeUser(
      "alice",
      "alice@example.com",
      { principalId: "principal-admin-uuid", revokedBy: "admin" },
      "cleanup",
    ).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          expect(events.map((e) => e.eventType).sort()).toEqual(["cert.revoked", "user.revoked"])
          expect(events.every((e) => e.actorId === "principal-admin-uuid")).toBe(true)
        }),
      ),
      Effect.provide(
        Layer.mergeAll(
          mockInviteRepo(new Map()),
          mockUserManager(),
          mockCertManager(),
          certRepoWithSerial,
          capturingAudit,
        ),
      ),
    )
  })
})

describe("acceptInviteById", () => {
  it.effect("claims a pending invite by id and creates the account", () => {
    const store = new Map<string, Invite>()
    store.set("inv-1", makeInvite())
    const userCalls: { method: string; args: unknown[] }[] = []
    const layer = Layer.mergeAll(
      mockInviteRepo(store),
      mockUserManager(userCalls),
      mockCertManager([]),
      mockCertificateRepo(),
    )
    return acceptInviteById("inv-1", { username: "alice", password: "s3cretpassword" }).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          expect(result.success).toBe(true)
          expect(store.get("inv-1")!.usedBy).toBe("alice")
          expect(userCalls[0].method).toBe("createUser")
        }),
      ),
      Effect.provide(layer),
    )
  })

  it.effect("recovers a crash-stuck Accepted/usedBy-null invite (no account yet)", () => {
    const store = new Map<string, Invite>()
    const stuckAt = new Date(Date.now() - 60_000).toISOString()
    // used_at set by the up-front claim, but the pod died before markUsedBy.
    store.set(
      "inv-1",
      makeInvite({ usedAt: stuckAt, usedBy: null, status: { _tag: "Accepted", usedAt: stuckAt, usedBy: null } }),
    )
    const userCalls: { method: string; args: unknown[] }[] = []
    const layer = Layer.mergeAll(
      mockInviteRepo(store),
      mockUserManager(userCalls),
      mockCertManager([]),
      mockCertificateRepo(),
    )
    return acceptInviteById("inv-1", { username: "alice", password: "s3cretpassword" }).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          expect(result.success).toBe(true)
          expect(store.get("inv-1")!.usedBy).toBe("alice")
        }),
      ),
      Effect.provide(layer),
    )
  })

  it.effect("refuses an invite that already has a real account", () => {
    const store = new Map<string, Invite>()
    const at = new Date().toISOString()
    store.set(
      "inv-1",
      makeInvite({ usedAt: at, usedBy: "bob", status: { _tag: "Accepted", usedAt: at, usedBy: "bob" } }),
    )
    const layer = Layer.mergeAll(mockInviteRepo(store), mockUserManager([]), mockCertManager([]), mockCertificateRepo())
    return acceptInviteById("inv-1", { username: "alice", password: "s3cretpassword" }).pipe(
      Effect.flip,
      Effect.tap((e) => Effect.sync(() => expect(e).toBeInstanceOf(InviteError))),
      Effect.provide(layer),
    )
  })

  it.effect("forward-recovers when the LLDAP user already exists with the same email", () => {
    const store = new Map<string, Invite>()
    store.set("inv-1", makeInvite())
    const calls: { method: string; args: unknown[] }[] = []
    // createUser reports the user already exists; getUsers shows it is OUR user
    // (same id + invite email), so the flow rolls forward to a bound account.
    const users = Layer.succeed(UserManager, {
      getUsers: Effect.succeed([{ id: "alice", email: "alice@example.com", displayName: "Alice", creationDate: "" }]),
      getGroups: Effect.succeed([]),
      createUser: () => Effect.fail(new UserManagerError({ message: "entity already exists" })),
      setUserPassword: (u, p) => Effect.sync(() => calls.push({ method: "setUserPassword", args: [u, p] })),
      addUserToGroup: (u, g) => Effect.sync(() => calls.push({ method: "addUserToGroup", args: [u, g] })),
      deleteUser: (u) => Effect.sync(() => calls.push({ method: "deleteUser", args: [u] })),
    })
    const layer = Layer.mergeAll(mockInviteRepo(store), users, mockCertManager([]), mockCertificateRepo())
    return acceptInviteById("inv-1", { username: "alice", password: "s3cretpassword" }).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          expect(result.success).toBe(true)
          expect(store.get("inv-1")!.usedBy).toBe("alice")
          expect(calls.find((c) => c.method === "deleteUser")).toBeUndefined()
        }),
      ),
      Effect.provide(layer),
    )
  })

  it.effect("rejects when the username is taken by a DIFFERENT email, releasing the claim", () => {
    const store = new Map<string, Invite>()
    store.set("inv-1", makeInvite())
    const users = Layer.succeed(UserManager, {
      getUsers: Effect.succeed([
        { id: "alice", email: "someone.else@example.com", displayName: "X", creationDate: "" },
      ]),
      getGroups: Effect.succeed([]),
      createUser: () => Effect.fail(new UserManagerError({ message: "already exists" })),
      setUserPassword: () => Effect.void,
      addUserToGroup: () => Effect.void,
      deleteUser: () => Effect.void,
    })
    const layer = Layer.mergeAll(mockInviteRepo(store), users, mockCertManager([]), mockCertificateRepo())
    return acceptInviteById("inv-1", { username: "alice", password: "s3cretpassword" }).pipe(
      Effect.flip,
      Effect.tap(() =>
        Effect.sync(() => {
          // Claim handed back so the invitee can pick another name.
          expect(store.get("inv-1")!.usedAt).toBeNull()
        }),
      ),
      Effect.provide(layer),
    )
  })
})
