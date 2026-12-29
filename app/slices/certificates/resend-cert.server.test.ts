// @vitest-environment node
import { describe, expect } from "vitest"
import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { resendCert } from "./resend-cert.server"
import {
  mockAudit,
  mockCertManager,
  mockCertificateRepo,
  mockEmailService,
  mockPreferencesRepo,
  mockCertRevealRepo,
} from "~/test/invite-mocks"

describe("resendCert", () => {
  it.effect("issues a fresh cert, mints a reveal token, and emails the reveal link", () => {
    const certCalls: { method: string; args: unknown[] }[] = []
    const emailCalls: { method: string; args: unknown[] }[] = []
    const revealCalls: { method: string; args: unknown[] }[] = []

    return resendCert("alice@example.com", "alice").pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          expect(result.success).toBe(true)
          expect(result.message).toContain("alice@example.com")

          // Cert issued
          const issueCall = certCalls.find((c) => c.method === "issueCertAndP12")
          expect(issueCall).toBeDefined()
          expect(issueCall!.args[0]).toBe("alice@example.com")

          // A single-use reveal token was minted for this renewal
          const createCall = revealCalls.find((c) => c.method === "create")
          expect(createCall).toBeDefined()
          const createArg = createCall!.args[0] as { renewalId: string; email: string; username: string }
          expect(createArg.email).toBe("alice@example.com")
          expect(createArg.username).toBe("alice")
          // renewalId is the same id the cert/P12 password is keyed under
          expect(createArg.renewalId).toBe(issueCall!.args[1])

          // Link-only renewal email sent WITH the reveal token (3rd arg) and
          // NO P12 attachment (the buffer is no longer passed to the email).
          const emailCall = emailCalls.find(
            (c) => c.method === "sendCertRenewalEmail" && c.args[0] === "alice@example.com",
          )
          expect(emailCall).toBeDefined()
          expect(emailCall!.args).toHaveLength(3)
          expect(emailCall!.args[2]).toBe("reveal-tok")

          // P12 secret is NOT deleted — it must survive for the reveal page download
          expect(certCalls.find((c) => c.method === "deleteP12Secret")).toBeUndefined()
        }),
      ),
      Effect.provide(
        Layer.mergeAll(
          mockCertManager(certCalls),
          mockEmailService(emailCalls),
          mockPreferencesRepo(),
          mockCertificateRepo(),
          mockCertRevealRepo(revealCalls),
          mockAudit,
        ),
      ),
    )
  })
})
