import { Effect } from "effect"
import { parseXfccCert, canonicalSerial } from "~/shared/client-cert.server"
import { ClientCaTrust } from "~/shared/services/ClientCaTrust.server"
import { CertificateRepo } from "~/shared/services/CertificateRepo.server"
import { InviteRepo } from "~/shared/services/InviteRepo.server"

/**
 * Classify what a presented client certificate means for the invite flow, from
 * the Envoy-set `x-forwarded-client-cert` header. Shared by the `/setup` route
 * and by `requireAuth`'s pending-invite redirect so both read identity the same
 * way. Identity is the certificate only — safe because the mTLS listener
 * (optional:false + XFCC SanitizeSet) guarantees Envoy set this header from a
 * handshake it validated against the daddyshome CA.
 */
export type CertInviteResolution =
  | { kind: "no_cert" }
  | { kind: "invalid" }
  | { kind: "revoked" }
  | { kind: "expired" }
  | { kind: "too_many_attempts" }
  | { kind: "has_account" }
  | { kind: "pending"; inviteId: string; email: string }

export const resolvePendingCertInvite = (xfcc: string | null | undefined) =>
  Effect.gen(function* () {
    const parsed = parseXfccCert(xfcc)
    if (!parsed) return { kind: "no_cert" } as CertInviteResolution

    // The listener may trust more than one root (the break-glass CA), and a
    // serial is only unique within one issuer: resolve only certificates the
    // pki-client CA provably signed. Anything else falls through to OIDC.
    const trust = yield* ClientCaTrust
    if (!(yield* trust.isIssuedByClientCa(parsed.pem))) {
      yield* Effect.logWarning("Client certificate not issued by the pki-client CA; not resolving it as an invite")
      return { kind: "invalid" } as CertInviteResolution
    }

    const certRepo = yield* CertificateRepo
    const inviteRepo = yield* InviteRepo
    const cert = yield* certRepo.findBySerialCanonical(canonicalSerial(parsed.serial))
    if (!cert) return { kind: "invalid" } as CertInviteResolution
    if (cert.revokedAt !== null) return { kind: "revoked" } as CertInviteResolution
    if (cert.userId !== null) return { kind: "has_account" } as CertInviteResolution
    if (!cert.inviteId) return { kind: "invalid" } as CertInviteResolution

    const invite = yield* inviteRepo.findById(cert.inviteId)
    if (!invite) return { kind: "invalid" } as CertInviteResolution
    const status = invite.status
    if (status._tag === "Accepted" && status.usedBy !== null) return { kind: "has_account" } as CertInviteResolution
    if (status._tag === "Revoked" || status._tag === "Revoking") return { kind: "revoked" } as CertInviteResolution
    if (new Date(invite.expiresAt) < new Date()) return { kind: "expired" } as CertInviteResolution
    if (invite.attempts >= 5) return { kind: "too_many_attempts" } as CertInviteResolution
    return { kind: "pending", inviteId: invite.id, email: invite.email } as CertInviteResolution
  })
