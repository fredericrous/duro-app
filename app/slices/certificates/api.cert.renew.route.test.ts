// @vitest-environment node
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"
import { Effect, Layer, ManagedRuntime } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import forge from "node-forge"
import { TestAppLayer } from "~/test/test-runtime"
import { CertRenewalRequestRepoLive } from "./CertRenewalRequestRepo.server"
import { action as requestAction } from "./api.cert.renew.route"
import { loader as collectLoader } from "./api.cert.renew.$id.route"
import { action as confirmAction } from "./api.cert.renew.confirm.route"

const settings = vi.hoisted(() => ({ gatewayKey: "gateway-key" as string | null }))

vi.mock("~/shared/config.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/shared/config.server")>()
  return {
    ...actual,
    config: {
      ...actual.config,
      // Far enough that the fixture's row is always due.
      certRenewDueDays: 36_500,
      get gatewayKey() {
        return settings.gatewayKey
      },
    },
  }
})

vi.mock("~/runtime.server", () => ({
  runEffect: (effect: Effect.Effect<unknown, never, never>) => runtime.runPromise(effect),
}))

vi.setConfig({ testTimeout: 30_000, hookTimeout: 90_000 })

const runtime = ManagedRuntime.make(CertRenewalRequestRepoLive.pipe(Layer.provideMerge(TestAppLayer)))

const SERIAL = "0a:1b:2c:3d:4e:5f"

/** A certificate inside its validity; the fixture one in app/test has expired. */
function certificate() {
  const keys = forge.pki.rsa.generateKeyPair(2048)
  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.serialNumber = SERIAL.replace(/:/g, "")
  cert.validity.notBefore = new Date(Date.now() - 86_400_000)
  cert.validity.notAfter = new Date(Date.now() + 86_400_000)
  const name = [{ name: "commonName", value: "alice@example.com" }]
  cert.setSubject(name)
  cert.setIssuer(name)
  cert.sign(keys.privateKey, forge.md.sha256.create())
  return forge.pki.certificateToPem(cert)
}

const XFCC = `Cert="${encodeURIComponent(certificate())}"`

const query = (statement: string) =>
  runtime.runPromise(Effect.flatMap(SqlClient.SqlClient, (sql) => sql.unsafe(statement)))

beforeEach(async () => {
  settings.gatewayKey = "gateway-key"
  await query("TRUNCATE cert_renewal_requests, user_certificates RESTART IDENTITY CASCADE")
  await query(`INSERT INTO user_certificates (id, user_id, username, email, serial_number, issued_at, expires_at)
               VALUES ('cert-1', 'alice', 'alice', 'alice@example.com', '${SERIAL}',
                       NOW() - INTERVAL '30 days', NOW() + INTERVAL '30 days')`)
})

afterAll(async () => {
  await runtime.dispose()
})

const headers = (overrides: Record<string, string | null> = {}) => {
  const all: Record<string, string | null> = {
    "x-duro-gateway-key": "gateway-key",
    "x-forwarded-client-cert": XFCC,
    ...overrides,
  }
  return Object.fromEntries(Object.entries(all).filter((e): e is [string, string] => e[1] !== null))
}

const post = (overrides?: Record<string, string | null>) =>
  requestAction({
    request: new Request("http://duro/api/cert/renew", { method: "POST", headers: headers(overrides) }),
  } as never)

const get = (id: string, overrides?: Record<string, string | null>) =>
  collectLoader({
    request: new Request(`http://duro/api/cert/renew/${id}`, { headers: headers(overrides) }),
    params: { id },
  } as never)

const confirm = (overrides?: Record<string, string | null>) =>
  confirmAction({
    request: new Request("http://duro/api/cert/renew/confirm", { method: "POST", headers: headers(overrides) }),
  } as never)

const openRequests = () => query("SELECT id FROM cert_renewal_requests")

describe("POST /api/cert/renew", () => {
  it("answers 202 with the request and its secret", async () => {
    const response = await post()

    expect(response.status).toBe(202)
    expect(await response.json()).toMatchObject({
      requestId: expect.any(String),
      collectSecret: expect.any(String),
      approveUrl: expect.stringContaining("/cert/approve/"),
      userCode: expect.any(String),
      expiresAt: expect.any(String),
    })
  })

  it.each([
    ["a missing key", { "x-duro-gateway-key": null }],
    ["a wrong key", { "x-duro-gateway-key": "gateway-kez" }],
    ["a key of another length", { "x-duro-gateway-key": "gateway-key-and-more" }],
    ["no XFCC", { "x-forwarded-client-cert": null }],
    ["a malformed XFCC", { "x-forwarded-client-cert": 'Cert="not%20a%20pem"' }],
  ])("answers 401 without detail for %s", async (_case, overrides) => {
    const response = await post(overrides)

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: "unauthorized" })
    expect(await openRequests()).toHaveLength(0)
  })

  it("refuses every route while no gateway key is configured", async () => {
    settings.gatewayKey = null

    for (const response of [await post(), await get("any"), await confirm()]) {
      expect(response.status).toBe(401)
    }
  })

  it("answers 409 request_pending with the expiry and no id", async () => {
    await post()

    const response = await post()

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: "request_pending", expiresAt: expect.any(String) })
  })
})

describe("GET /api/cert/renew/:id", () => {
  it("answers 202 with Retry-After while pending, then 410 once denied", async () => {
    const { requestId, collectSecret } = await (await post()).json()

    const pending = await get(requestId, { "x-renewal-secret": collectSecret })
    expect(pending.status).toBe(202)
    expect(pending.headers.get("Retry-After")).toBe("5")

    await query("UPDATE cert_renewal_requests SET state = 'denied'")
    expect((await get(requestId, { "x-renewal-secret": collectSecret })).status).toBe(410)
  })

  it("answers 201 with the PEM once approved", async () => {
    const { requestId, collectSecret } = await (await post()).json()
    await query("UPDATE cert_renewal_requests SET state = 'approved'")

    const response = await get(requestId, { "x-renewal-secret": collectSecret })

    expect(response.status).toBe(201)
    expect(response.headers.get("Cache-Control")).toBe("no-store")
    expect(await response.json()).toMatchObject({
      serial: expect.any(String),
      certificate: expect.stringContaining("BEGIN CERTIFICATE"),
      privateKey: expect.stringContaining("PRIVATE KEY"),
      caChain: expect.any(Array),
      nextDueDate: expect.any(String),
    })
  })

  it("answers 401 without the secret", async () => {
    const { requestId } = await (await post()).json()

    expect((await get(requestId)).status).toBe(401)
  })
})

describe("POST /api/cert/renew/confirm", () => {
  it("answers 401 to a certificate that is no successor", async () => {
    expect((await confirm()).status).toBe(401)
  })
})
