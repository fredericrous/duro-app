import { Context, Effect, Data, Layer } from "effect"
import * as crypto from "node:crypto"
import forge from "node-forge"

export class CertManagerError extends Data.TaggedError("CertManagerError")<{
  readonly message: string
  readonly cause?: unknown
  /** True when retrying the same call cannot succeed (a Vault 4xx other than the idempotent cases). */
  readonly permanent?: boolean
}> {}

export class CertManager extends Context.Tag("CertManager")<
  CertManager,
  {
    readonly issueCertAndP12: (
      email: string,
      inviteId: string,
    ) => Effect.Effect<{ p12Buffer: Buffer; password: string; serialNumber: string; notAfter: Date }, CertManagerError>
    readonly getP12Password: (inviteId: string) => Effect.Effect<string | null, CertManagerError>
    /** Read the stored P12 bundle (for the reveal-page download). Null if absent. */
    readonly getP12: (inviteId: string) => Effect.Effect<Buffer | null, CertManagerError>
    readonly consumeP12Password: (inviteId: string) => Effect.Effect<string | null, CertManagerError>
    readonly deleteP12Secret: (inviteId: string) => Effect.Effect<void, CertManagerError>
    readonly checkCertProcessed: (username: string) => Effect.Effect<boolean, CertManagerError>
    readonly deleteCertByUsername: (username: string) => Effect.Effect<void, CertManagerError>
    readonly revokeCert: (serialNumber: string) => Effect.Effect<void, CertManagerError>
  }
>() {}

/** A certificate and its private key as PEM, handed to the holder once. */
export interface IssuedPem {
  readonly certificate: string
  readonly privateKey: string
  readonly caChain: ReadonlyArray<string>
  readonly serialNumber: string
  readonly notAfter: Date
}

/**
 * The PEM side of certificate issuance, for renewal by possession: unlike
 * `issueCertAndP12` it stores nothing in the secret store. A capability of its
 * own, so that only the caller that hands out a private key can ask for one.
 */
export class CertPemIssuer extends Context.Tag("CertPemIssuer")<
  CertPemIssuer,
  { readonly issuePem: (email: string) => Effect.Effect<IssuedPem, CertManagerError> }
>() {}

// ---------------------------------------------------------------------------
// Dev fake — in-memory cert store, no Vault needed
// ---------------------------------------------------------------------------

const devCertStore = new Map<string, { password: string | null; serialNumber: string; email: string; p12: Buffer }>()
const devRevokedSerials = new Set<string>()

const DEV_CERT_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000

/**
 * A real, self-signed certificate: the renewal flow reads the successor back
 * out of an XFCC header, so a placeholder string would not do.
 */
function devIssuePem(email: string): IssuedPem {
  const keys = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  })
  const bytes = crypto.randomBytes(8)
  // A serial is a positive integer: clear the sign bit, keep the first byte non-zero.
  bytes[0] = (bytes[0] & 0x7f) | 0x01
  const cert = forge.pki.createCertificate()
  cert.publicKey = forge.pki.publicKeyFromPem(keys.publicKey)
  cert.serialNumber = bytes.toString("hex")
  cert.validity.notBefore = new Date(Date.now() - 60_000)
  cert.validity.notAfter = new Date(Date.now() + DEV_CERT_LIFETIME_MS)
  const name = [{ name: "commonName", value: email }]
  cert.setSubject(name)
  cert.setIssuer(name)
  cert.sign(forge.pki.privateKeyFromPem(keys.privateKey), forge.md.sha256.create())
  const certificate = forge.pki.certificateToPem(cert)
  return {
    certificate,
    privateKey: keys.privateKey,
    caChain: [certificate],
    serialNumber: cert.serialNumber.match(/.{2}/g)!.join(":"),
    notAfter: cert.validity.notAfter,
  }
}

const CertPemIssuerDev = Layer.succeed(CertPemIssuer, {
  issuePem: (email) => Effect.sync(() => devIssuePem(email)),
})

const CertStoreDev = Layer.succeed(CertManager, {
  issueCertAndP12: (email, inviteId) => {
    const serialNumber = crypto.randomBytes(8).toString("hex").match(/.{2}/g)!.join(":")
    const password = crypto.randomBytes(12).toString("base64url")
    const notAfter = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000)
    const p12Buffer = Buffer.from("fake-p12-dev")
    devCertStore.set(inviteId, { password, serialNumber, email, p12: p12Buffer })
    return Effect.succeed({
      p12Buffer,
      password,
      serialNumber,
      notAfter,
    }).pipe(Effect.tap(() => Effect.log(`[DEV] Issued cert for ${email} serial=${serialNumber}`)))
  },

  getP12Password: (inviteId) => Effect.succeed(devCertStore.get(inviteId)?.password ?? null),

  getP12: (inviteId) => Effect.succeed(devCertStore.get(inviteId)?.p12 ?? null),

  // Really consume, like the Vault layer does: the password is one-time, and
  // one-time-ness lives entirely here (resolveReveal derives its state from
  // password presence). A non-consuming dev variant made the reveal flow
  // untestable and silently different from prod.
  consumeP12Password: (inviteId) =>
    Effect.sync(() => {
      const entry = devCertStore.get(inviteId)
      if (!entry) return null
      const password = entry.password ?? null
      entry.password = null
      return password
    }),

  deleteP12Secret: (inviteId) => {
    devCertStore.delete(inviteId)
    return Effect.log(`[DEV] Deleted P12 secret ${inviteId}`)
  },

  checkCertProcessed: (_username) => Effect.succeed(true),

  deleteCertByUsername: (username) => Effect.log(`[DEV] Deleted cert for ${username}`),

  revokeCert: (serialNumber) => {
    devRevokedSerials.add(serialNumber)
    return Effect.log(`[DEV] Revoked cert serial=${serialNumber}`)
  },
})

export const CertManagerDev = Layer.mergeAll(CertStoreDev, CertPemIssuerDev)
