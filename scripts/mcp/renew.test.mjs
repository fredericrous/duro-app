// @vitest-environment node
import { execFileSync, spawn } from "node:child_process"
import { X509Certificate } from "node:crypto"
import fs from "node:fs"
import https from "node:https"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { server as mockServiceWorker } from "../../app/test/msw-server"
import { renewClientCertificate } from "./renew.mjs"

const OLD_SERIAL = "a1b2c3d4e5f"
const NEW_SERIAL = "1f2e3d4c5b6a"

let pki
let server
let baseUrl
let stub
let directory
let files
let keychain

const read = (file) => fs.readFileSync(file, "utf8")

function makePair(into, name, serial, extra = []) {
  const cert = path.join(into, `${name}.crt`)
  const key = path.join(into, `${name}.key`)
  execFileSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", "-subj", `/CN=${name}`].concat(
      ["-set_serial", `0x${serial}`, "-keyout", key, "-out", cert],
      extra,
    ),
    { stdio: "ignore" },
  )
  const certificate = read(cert)
  const sha1 = new X509Certificate(certificate).fingerprint.replaceAll(":", "")
  return { certificate, privateKey: read(key), sha1 }
}

const freshStub = () => ({
  calls: [],
  connections: 0,
  collect: "issue",
  match: "real",
  hold: null,
})

const count = (route) => stub.calls.filter((call) => call.route === route).length

async function answer(request, response) {
  const serial = request.socket.getPeerCertificate().serialNumber?.toLowerCase().replace(/^0+/, "")
  const url = new URL(request.url, "https://stub")
  const reply = (status, body, headers = {}) => {
    response.writeHead(status, { "content-type": "application/json", ...headers })
    response.end(JSON.stringify(body))
  }
  if (url.pathname === "/api/cert/renew") {
    stub.calls.push({ route: "renew", serial })
    return reply(202, {
      requestId: "abc123",
      collectSecret: "secret",
      approveUrl: "https://home.daddyshome.fr/cert/approve/abc123",
      userCode: "BCD-FGH",
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    })
  }
  if (url.pathname === "/api/cert/renew/abc123") {
    stub.calls.push({ route: "collect", serial, secret: request.headers["x-renewal-secret"] })
    await stub.hold
    if (stub.collect === "pending") return reply(202, { status: "pending" }, { "retry-after": "5" })
    if (stub.collect === "denied") return reply(410, { error: "denied" })
    return reply(201, {
      serial: NEW_SERIAL.match(/../g).join(":"),
      notAfter: "2027-01-01T00:00:00.000Z",
      certificate: pki.next.certificate,
      privateKey: pki.next.privateKey,
      caChain: [],
      nextDueDate: "2026-12-18T00:00:00.000Z",
    })
  }
  if (url.pathname === "/health") {
    stub.calls.push({ route: "health", serial })
    const match = stub.match === "real" ? url.searchParams.get("expect") === serial : stub.match
    return reply(200, { status: "ok", match })
  }
  if (url.pathname === "/api/cert/renew/confirm") {
    stub.calls.push({ route: "confirm", serial })
    return serial === NEW_SERIAL ? reply(200, { status: "revoked" }) : reply(401, { error: "unauthorized" })
  }
  return reply(404, {})
}

/** A Keychain holding the old identity; `security`, `greenbelay` and `open` are all stubbed. */
function stubKeychain() {
  const identities = new Set([pki.current.sha1])
  const commands = []
  const run = async (file, args) => {
    commands.push([file, ...args])
    const done = { ok: true, stdout: "", stderr: "" }
    if (file !== "security") return done
    if (args[0] === "find-identity") return { ...done, stdout: [...identities].map((sha) => `1) ${sha}`).join("\n") }
    if (args[0] === "import") identities.add(new X509Certificate(read(args[1])).fingerprint.replaceAll(":", ""))
    if (args[0] === "delete-identity") identities.delete(args[2])
    return done
  }
  return { identities, commands, run, ran: (verb) => commands.filter((command) => command[1] === verb) }
}

const renew = (dependencies = {}, input = {}) => {
  let clock = Date.now()
  return renewClientCertificate(
    { certPath: files.cert, keyPath: files.key, ...input },
    {
      baseUrl,
      ca: pki.server.certificate,
      platform: "darwin",
      run: keychain.run,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms
      },
      ...dependencies,
    },
  )
}

const stopAfter = (step) => ({
  checkpoint: (done) => {
    if (done === step) throw new Error(`stopped after ${step}`)
  },
})

const liveFiles = () => [files.cert, files.key, files.pem].map(read)
const originalFiles = () => [
  pki.current.certificate,
  pki.current.privateKey,
  pki.current.certificate + pki.current.privateKey,
]
const installedFiles = () => [pki.next.certificate, pki.next.privateKey, pki.next.certificate + pki.next.privateKey]
const stagedFiles = () => fs.readdirSync(directory).filter((name) => name.endsWith(".new"))

beforeAll(async () => {
  // The shared setup intercepts node requests; these tests speak real TLS to their stub.
  mockServiceWorker.close()
  const into = fs.mkdtempSync(path.join(os.tmpdir(), "duro-renew-pki-"))
  pki = {
    server: makePair(into, "server", "1", ["-addext", "subjectAltName=IP:127.0.0.1"]),
    current: makePair(into, "current", OLD_SERIAL),
    next: makePair(into, "next", NEW_SERIAL),
  }
  fs.rmSync(into, { recursive: true, force: true })
  server = https.createServer(
    { cert: pki.server.certificate, key: pki.server.privateKey, requestCert: true, rejectUnauthorized: false },
    answer,
  )
  server.on("secureConnection", () => stub.connections++)
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  baseUrl = `https://127.0.0.1:${server.address().port}`
})

afterAll(() => new Promise((resolve) => server.close(resolve)))

beforeEach(() => {
  stub = freshStub()
  keychain = stubKeychain()
  directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "duro-renew-")))
  const base = path.join(directory, "client")
  files = { cert: `${base}.crt`, key: `${base}.key`, pem: `${base}.pem`, marker: `${base}.crt.pending` }
  originalFiles().forEach((content, i) => fs.writeFileSync([files.cert, files.key, files.pem][i], content))
})

afterEach(() => fs.rmSync(directory, { recursive: true, force: true }))

describe("renewClientCertificate", () => {
  it("installs the new pair, backs the old one up by serial and swaps the Keychain identity", async () => {
    const result = await renew()

    expect(result).toMatchObject({ status: "renewed", serial: NEW_SERIAL, nextDueDate: "2026-12-18T00:00:00.000Z" })
    expect(liveFiles()).toEqual(installedFiles())
    const backups = [files.cert, files.key, files.pem].map((file) => `${file}.pre-${OLD_SERIAL}`)
    expect(backups.map(read)).toEqual(originalFiles())
    for (const file of [files.cert, files.key, files.pem, ...backups]) {
      expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    }
    expect(fs.readdirSync(directory).filter((name) => /\.(new|pending|lock|tmp)$/.test(name))).toEqual([])
    expect(keychain.ran("import")).toEqual([["security", "import", files.pem]])
    expect(keychain.ran("delete-identity")).toEqual([["security", "delete-identity", "-Z", pki.current.sha1]])
    expect([...keychain.identities]).toEqual([pki.next.sha1])
    expect(keychain.commands).toContainEqual(["greenbelay", "open", "https://home.daddyshome.fr/cert/approve/abc123"])
    expect(stub.calls.map((call) => [call.route, call.serial])).toEqual([
      ["renew", OLD_SERIAL],
      ["collect", OLD_SERIAL],
      ["health", NEW_SERIAL],
      ["confirm", NEW_SERIAL],
    ])
    expect(stub.calls[1].secret).toBe("secret")
  })

  it("counts an identity already in the Keychain as imported", async () => {
    keychain.identities.add(pki.next.sha1)

    expect((await renew()).status).toBe("renewed")
    expect(keychain.ran("import")).toEqual([])
  })

  it("does not confirm when the Keychain import fails", async () => {
    const failing = async (file, args) =>
      args[0] === "import" ? { ok: false, stdout: "", stderr: "denied" } : keychain.run(file, args)

    const result = await renew({ run: failing })

    expect(result).toMatchObject({ status: "keychain_failed", isError: true })
    expect(result.message).toContain(`security delete-identity -Z ${pki.current.sha1}`)
    expect(count("confirm")).toBe(0)
  })

  it("answers awaiting_approval with the URL and code, then finishes on a later call", async () => {
    stub.collect = "pending"
    const first = await renew()
    expect(first).toMatchObject({ status: "awaiting_approval", userCode: "BCD-FGH" })
    expect(first.message).toContain("https://home.daddyshome.fr/cert/approve/abc123")
    expect(liveFiles()).toEqual(originalFiles())

    stub.collect = "issue"
    expect((await renew()).status).toBe("renewed")
    expect(count("renew")).toBe(1)
  })

  it("removes the marker when the request ended", async () => {
    stub.collect = "denied"

    expect((await renew()).status).toBe("request_ended")
    expect(fs.existsSync(files.marker)).toBe(false)
  })

  it.each(["requested", "collected", "proven", "installed", "imported", "confirmed"])(
    "resumes after stopping at %s without a second renew call",
    async (step) => {
      expect((await renew(stopAfter(step))).isError).toBe(true)
      expect(fs.existsSync(files.marker)).toBe(true)

      expect(await renew()).toMatchObject({ status: "renewed", serial: NEW_SERIAL })
      expect(count("renew")).toBe(1)
      expect(liveFiles()).toEqual(installedFiles())
      expect(read(`${files.cert}.pre-${OLD_SERIAL}`)).toBe(pki.current.certificate)
      expect([...keychain.identities]).toEqual([pki.next.sha1])
      expect(fs.existsSync(files.marker)).toBe(false)
    },
  )

  it("finishes a partial rename and never overwrites a backup", async () => {
    await renew(stopAfter("proven"))
    fs.writeFileSync(`${files.cert}.pre-${OLD_SERIAL}`, "earlier backup")
    fs.renameSync(`${files.cert}.new`, files.cert)

    expect((await renew()).status).toBe("renewed")
    expect(liveFiles()).toEqual(installedFiles())
    expect(read(`${files.cert}.pre-${OLD_SERIAL}`)).toBe("earlier backup")
  })

  it("leaves the live files unchanged when a collected marker fails its proof", async () => {
    await renew(stopAfter("collected"))
    stub.match = null

    expect((await renew()).status).toBe("proof_unknown")
    expect(liveFiles()).toEqual(originalFiles())
    expect(stagedFiles()).toHaveLength(3)
    expect(fs.existsSync(files.marker)).toBe(true)
    expect(keychain.ran("import")).toEqual([])
  })

  it("deletes the staged files and the marker when the server says match false", async () => {
    stub.match = false

    expect((await renew()).status).toBe("proof_failed")
    expect(liveFiles()).toEqual(originalFiles())
    expect(stagedFiles()).toEqual([])
    expect(fs.existsSync(files.marker)).toBe(false)
  })

  it("stops on an expired certificate before connecting", async () => {
    const result = await renew({ now: () => Date.now() + 90 * 86_400_000 })

    expect(result).toMatchObject({ status: "certificate_expired", isError: true })
    expect(result.message).toContain("mtls-breakglass")
    expect(stub.connections).toBe(0)
  })

  it("lets one of two concurrent calls through, even through a path alias", async () => {
    const alias = `${directory}-alias`
    fs.symlinkSync(directory, alias)
    try {
      const aliased = { certPath: path.join(alias, "client.crt"), keyPath: path.join(alias, "client.key") }

      const results = await Promise.all([renew(), renew({}, aliased)])

      expect(results.map((result) => result.status).sort()).toEqual(["renewal_in_progress", "renewed"])
      expect(count("renew")).toBe(1)
    } finally {
      fs.rmSync(alias)
    }
  })

  it("lets one of two processes resume the same pending renewal", async () => {
    stub.collect = "pending"
    await renew()
    stub.calls = []
    stub.collect = "denied"
    let release
    stub.hold = new Promise((resolve) => (release = resolve))
    const moduleUrl = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "renew.mjs")).href
    const script = `
      const { renewClientCertificate } = await import(${JSON.stringify(moduleUrl)})
      const result = await renewClientCertificate(${JSON.stringify({ certPath: files.cert, keyPath: files.key })},
        { baseUrl: ${JSON.stringify(baseUrl)}, ca: ${JSON.stringify(pki.server.certificate)} })
      process.stdout.write(result.status)
    `
    const child = () =>
      new Promise((resolve) => {
        const process_ = spawn(process.execPath, ["--input-type=module", "-e", script], { timeout: 20_000 })
        let output = ""
        process_.stdout.on("data", (chunk) => (output += chunk))
        process_.on("close", () => resolve(output))
      })

    const children = [child(), child()]
    // The winner waits on the held collect, so the first to exit is the loser.
    const loser = await Promise.race(children)
    release()

    expect(loser).toBe("renewal_in_progress")
    expect((await Promise.all(children)).sort()).toEqual(["renewal_in_progress", "request_ended"])
    expect(count("collect")).toBe(1)
  })

  it("recovers a lock whose owner has exited", async () => {
    const gone = spawn(process.execPath, ["-e", ""])
    await new Promise((resolve) => gone.on("close", resolve))
    fs.writeFileSync(`${files.cert}.lock`, JSON.stringify({ pid: gone.pid, token: "0".repeat(8) }))

    expect((await renew()).status).toBe("renewed")
  })

  it("gives collect its own deadline, longer than the other requests'", async () => {
    const deadlines = []
    const timeoutSignal = (ms, pathname) => {
      deadlines.push([pathname, ms])
      return AbortSignal.timeout(ms)
    }

    expect((await renew({ timeoutSignal })).status).toBe("renewed")
    const collect = deadlines.filter(([pathname]) => pathname === "/api/cert/renew/abc123")
    const others = deadlines.filter(([pathname]) => pathname !== "/api/cert/renew/abc123")
    expect(collect.length).toBeGreaterThan(0)
    expect(collect.every(([, ms]) => ms === 60_000)).toBe(true)
    expect(others.every(([, ms]) => ms === 15_000)).toBe(true)
  })

  it("releases the locks it took when a later lock is unreadable", async () => {
    fs.writeFileSync(`${files.key}.lock`, "not a lock")

    expect((await renew()).status).toBe("renewal_in_progress")
    expect(fs.existsSync(`${files.cert}.lock`)).toBe(false)
  })
})
