/**
 * Client side of renewing an mTLS client certificate by presenting it
 * (docs/plans/2026-12-23-renew-client-certificate-by-presenting.md, section
 * "MCP tool duro_renew_cert"). Node builtins only; importing has no effect.
 *
 * A run is resumable: `<certPath>.pending` records the last completed step, one
 * of STEPS, and every step is safe to run again.
 */
import { execFile } from "node:child_process"
import { createPrivateKey, randomUUID, X509Certificate } from "node:crypto"
import fs from "node:fs"
import https from "node:https"
import os from "node:os"
import path from "node:path"

export const DEFAULT_HOME_URL = "https://home.daddyshome.fr"

const RUNBOOK = "~/Developer/Perso/homelab/docs/operations/mtls-breakglass.md"
const MINT_COMMAND = "cd ~/Developer/Perso/homelab/bootstrap && go run ./cmd/bootstrap recover nas mtls-breakglass"
const STEPS = ["requested", "collected", "proven", "installed", "imported", "confirmed"]
const REQUEST_TIMEOUT_MS = 15_000
// Collect waits for Vault (15 s on the server) and may queue behind another
// renewal; giving up earlier would lose a key the server already handed out.
const COLLECT_TIMEOUT_MS = 60_000
const COMMAND_TIMEOUT_MS = 30_000
const POLL_BUDGET_MS = 45_000
const MAX_BODY_BYTES = 256 * 1024

/** A failure the tool knows about. The state of disk and revocation is added where it is reported. */
class RenewalError extends Error {
  constructor(code, happened, next, extra = {}) {
    super(happened)
    this.code = code
    this.next = next
    this.extra = extra
  }
}

const CALL_AGAIN = "Call duro_renew_cert again."

const canonicalSerial = (hex) =>
  hex
    .toLowerCase()
    .replace(/[^0-9a-f]/g, "")
    .replace(/^0+/, "") || "0"

const sha1Of = (x509) => x509.fingerprint.replaceAll(":", "").toUpperCase()

// --- Commands ---------------------------------------------------------------

/** Runs a command with captured output: stdout is the JSON-RPC channel. Never rejects. */
function runCommand(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: COMMAND_TIMEOUT_MS, encoding: "utf8" }, (error, stdout, stderr) => {
      resolve({ ok: !error, stdout, stderr: stderr || error?.message || "" })
    })
  })
}

async function openInBrowser(run, url) {
  if ((await run("greenbelay", ["open", url])).ok) return true
  return (await run("open", [url])).ok
}

async function identityPresent(run, sha1) {
  const listed = await run("security", ["find-identity"])
  if (!listed.ok)
    throw new RenewalError("keychain_failed", `security find-identity failed: ${listed.stderr}`, CALL_AGAIN)
  return listed.stdout.toUpperCase().includes(sha1)
}

// --- Files ------------------------------------------------------------------

/** One spelling per file, so that two aliases of a path share a lock. */
function canonicalPath(file) {
  const absolute = path.resolve(file.startsWith("~/") ? path.join(os.homedir(), file.slice(2)) : file)
  try {
    return fs.realpathSync.native(absolute)
  } catch (error) {
    if (error.code !== "ENOENT") throw error
  }
  try {
    return path.join(fs.realpathSync.native(path.dirname(absolute)), path.basename(absolute))
  } catch (error) {
    if (error.code !== "ENOENT") throw error
    return absolute
  }
}

function destinationPaths({ certPath, keyPath }) {
  const home = path.join(os.homedir(), ".config", "mtls", "daddyshome-client")
  const cert = canonicalPath(certPath ?? `${home}.crt`)
  const key = canonicalPath(keyPath ?? `${home}.key`)
  const pem = canonicalPath(path.join(path.dirname(cert), `${path.parse(cert).name}.pem`))
  if (new Set([cert, key, pem]).size !== 3) {
    throw new RenewalError(
      "invalid_paths",
      `certPath, keyPath and the .pem beside the certificate must be three files: ${cert}, ${key}, ${pem}.`,
      "Pass a certificate and a key in separate files.",
    )
  }
  return { cert, key, pem, marker: `${cert}.pending` }
}

const readIfPresent = (file) => {
  try {
    return fs.readFileSync(file, "utf8")
  } catch (error) {
    if (error.code === "ENOENT") return null
    throw error
  }
}

/** A new 0600 file: the old one is removed first, as writing would keep its mode. */
function writePrivate(file, content) {
  fs.rmSync(file, { force: true })
  fs.writeFileSync(file, content, { flag: "wx", mode: 0o600 })
  fs.chmodSync(file, 0o600)
}

/** Copies `file` to `backup` in one step; an existing backup is left alone. */
function backUp(file, backup) {
  const content = readIfPresent(file)
  if (content === null) return
  const temporary = `${backup}.tmp`
  writePrivate(temporary, content)
  try {
    fs.linkSync(temporary, backup)
  } catch (error) {
    if (error.code !== "EEXIST") throw error
  } finally {
    fs.rmSync(temporary, { force: true })
  }
}

const discardStaged = (paths) => {
  for (const file of [paths.cert, paths.key, paths.pem]) fs.rmSync(`${file}.new`, { force: true })
}

const removeMarker = (paths) => fs.rmSync(paths.marker, { force: true })

// --- Lock -------------------------------------------------------------------

const processAlive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code !== "ESRCH"
  }
}

const readHolder = (lock) => {
  const content = readIfPresent(lock)
  if (content === null) return null
  try {
    const { pid, token } = JSON.parse(content)
    if (Number.isInteger(pid) && pid > 0 && /^[0-9a-f-]+$/.test(token)) return { pid, token }
  } catch {
    // Reported below: the lock is never written partially, so this is not ours.
  }
  throw new RenewalError("renewal_in_progress", `The lock file ${lock} is unreadable.`, `Remove ${lock}, then retry.`)
}

/**
 * Takes one lock file, or returns null when a live process holds it. A lock
 * whose owner has exited is removed under a second lock named after the dead
 * owner's token, so that two recoverers cannot remove each other's lock.
 */
function acquireFile(lock) {
  const token = randomUUID()
  const temporary = `${lock}.${token}.tmp`
  writePrivate(temporary, JSON.stringify({ pid: process.pid, token }))
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        fs.linkSync(temporary, lock)
        return () => {
          if (readHolder(lock)?.token === token) fs.rmSync(lock, { force: true })
        }
      } catch (error) {
        if (error.code !== "EEXIST") throw error
      }
      const holder = readHolder(lock)
      if (!holder) continue
      if (processAlive(holder.pid)) return null
      const releaseBreaker = acquireFile(`${lock}.${holder.token.slice(0, 8)}`)
      if (!releaseBreaker) return null
      try {
        if (readHolder(lock)?.token === holder.token) fs.rmSync(lock, { force: true })
      } finally {
        releaseBreaker()
      }
    }
    return null
  } finally {
    fs.rmSync(temporary, { force: true })
  }
}

/** Locks every destination, in one order. */
function acquireLocks(paths) {
  const releases = []
  const release = () => releases.forEach((free) => free())
  try {
    for (const file of [paths.cert, paths.key, paths.pem].sort()) {
      const free = acquireFile(`${file}.lock`)
      if (!free) {
        throw new RenewalError(
          "renewal_in_progress",
          `Another renewal holds ${file}.lock; this call changed nothing.`,
          `Wait for it to finish, then retry. If no renewal is running, remove ${file}.lock.`,
        )
      }
      releases.push(free)
    }
  } catch (error) {
    // A lock that throws (unreadable, EACCES) must not strand the ones already taken.
    release()
    throw error
  }
  return release
}

// --- Marker -----------------------------------------------------------------

function readMarker(paths) {
  const content = readIfPresent(paths.marker)
  if (content === null) return null
  let marker = null
  try {
    marker = JSON.parse(content)
  } catch {
    // Reported below.
  }
  const rank = STEPS.indexOf(marker?.step)
  const required = ["requestId", "collectSecret", "approveUrl", "userCode", "expiresAt", "oldSerial", "oldSha1"]
  if (rank > 0) required.push("newSerial", "newSha1", "notAfter", "nextDueDate")
  if (rank < 0 || required.some((field) => typeof marker[field] !== "string")) {
    throw new RenewalError(
      "bad_marker",
      `The pending-renewal marker ${paths.marker} is not readable.`,
      `Inspect the files beside it, remove the marker, then call duro_renew_cert again.`,
    )
  }
  return marker
}

const reached = (marker, step) => STEPS.indexOf(marker.step) >= STEPS.indexOf(step)

function writeMarker(paths, marker, context) {
  const temporary = `${paths.marker}.tmp`
  writePrivate(temporary, JSON.stringify(marker, null, 2))
  fs.renameSync(temporary, paths.marker)
  context.checkpoint(marker.step)
  return marker
}

/** What is on disk and what is revoked, from the last completed step. */
function describeState(paths) {
  let marker
  try {
    marker = readMarker(paths)
  } catch {
    return `The marker ${paths.marker} is unreadable, so the state of the files is unknown.`
  }
  if (!marker) return `No renewal is pending; ${paths.cert} and the Keychain are unchanged and nothing was revoked.`
  const backups = `backups are ${paths.cert}.pre-${marker.oldSerial} and its siblings`
  const oldKept = `The old certificate ${marker.oldSerial} is not revoked.`
  switch (marker.step) {
    case "requested":
      return `A request is pending (${paths.marker}); the live files and the Keychain are unchanged. ${oldKept}`
    case "collected":
      return `The new certificate is in *.new files, not yet proven; the live files and the Keychain are unchanged. ${oldKept}`
    case "proven":
      return `The proven new certificate is in *.new or already installed (${backups}); the Keychain is unchanged. ${oldKept}`
    case "installed":
    case "imported":
      return `The new certificate ${marker.newSerial} is installed (${backups}). ${oldKept}`
    case "confirmed":
      return `The new certificate ${marker.newSerial} is installed (${backups}). The old certificate ${marker.oldSerial} is ${
        marker.revocation === "pending" ? "queued for revocation" : "retired"
      }; its Keychain identity ${marker.oldSha1} may remain.`
  }
}

// --- HTTPS ------------------------------------------------------------------

/** One request on its own agent, presenting the pair in `identity`. */
function request(context, identity, method, pathname, headers = {}, timeoutMs = context.requestTimeoutMs) {
  const url = new URL(pathname, context.baseUrl)
  const agent = new https.Agent({ ...identity, ca: context.ca, keepAlive: false })
  return new Promise((resolve, reject) => {
    const fail = (error) =>
      reject(
        new RenewalError("unreachable", `${method} ${url.origin}${url.pathname} failed: ${error.message}`, CALL_AGAIN),
      )
    const outgoing = https.request(
      url,
      { method, headers, agent, signal: context.timeoutSignal(timeoutMs, pathname) },
      (response) => {
        const chunks = []
        let size = 0
        response.on("data", (chunk) => {
          size += chunk.length
          if (size > MAX_BODY_BYTES) return outgoing.destroy(new Error("the response is too large"))
          chunks.push(chunk)
        })
        response.on("error", fail)
        response.on("end", () => {
          let body = null
          try {
            body = JSON.parse(Buffer.concat(chunks).toString("utf8"))
          } catch {
            // A body that is not JSON is judged by the caller, by status.
          }
          resolve({ status: response.statusCode, headers: response.headers, body })
        })
      },
    )
    outgoing.on("error", fail)
    outgoing.end()
  }).finally(() => agent.destroy())
}

const identityFrom = (certFile, keyFile) => ({ cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) })

const unauthorized = (paths, serial, marker = null) =>
  new RenewalError(
    "unauthorized",
    `duro answered 401 to the certificate ${paths.cert}, serial ${serial}.`,
    "Check that this certificate is valid and not revoked, and that duro's gateway route is deployed." +
      (marker ? ` If the request itself is gone, remove ${marker} to start over.` : ""),
  )

const unexpected = (what, response) =>
  new RenewalError(
    "unexpected_answer",
    `${what} answered HTTP ${response.status}${response.body?.error ? ` (${response.body.error})` : ""}.`,
    CALL_AGAIN,
  )

// --- Steps ------------------------------------------------------------------

function readLiveCertificate(paths) {
  const pem = readIfPresent(paths.cert)
  if (pem === null || !fs.existsSync(paths.key)) {
    throw new RenewalError(
      "missing_certificate",
      `No certificate and key at ${paths.cert} and ${paths.key}.`,
      `Pass certPath and keyPath, or recover with ${RUNBOOK}.`,
    )
  }
  return new X509Certificate(pem)
}

function refuseExpired(context, paths, x509) {
  if (Date.parse(x509.validTo) > context.now()) return
  throw new RenewalError(
    "certificate_expired",
    `The certificate ${paths.cert} expired on ${new Date(x509.validTo).toISOString()}; the gateway refuses it.`,
    `Follow the break-glass runbook ${RUNBOOK}: ${MINT_COMMAND}`,
  )
}

async function openRequest(context, paths, x509) {
  const oldSerial = canonicalSerial(x509.serialNumber)
  const response = await request(context, identityFrom(paths.cert, paths.key), "POST", "/api/cert/renew")
  const { status, body } = response
  if (status === 401) throw unauthorized(paths, oldSerial)
  if (status === 409 && body?.error === "not_due") {
    throw new RenewalError(
      "not_due",
      `The certificate is not due for renewal yet.`,
      `Retry on or after ${body.dueDate}.`,
      {
        dueDate: body.dueDate,
      },
    )
  }
  if (status === 409 && body?.error === "cooldown") {
    throw new RenewalError("cooldown", "A certificate was issued too recently.", `Retry after ${body.nextAvailable}.`, {
      nextAvailable: body.nextAvailable,
    })
  }
  if (status === 409 && body?.error === "request_pending") {
    throw new RenewalError(
      "request_pending",
      "duro already holds a live renewal request for this certificate, and this machine has no marker for it.",
      `Retry after ${body.expiresAt}.`,
      { expiresAt: body.expiresAt },
    )
  }
  const fields = ["requestId", "collectSecret", "approveUrl", "userCode", "expiresAt"]
  if (status !== 202 || fields.some((field) => typeof body?.[field] !== "string")) {
    throw unexpected("The renewal request", response)
  }
  if (!/^[\w-]+$/.test(body.requestId) || !body.approveUrl.startsWith("https://")) {
    throw unexpected("The renewal request", response)
  }
  const { requestId, collectSecret, approveUrl, userCode, expiresAt } = body
  return writeMarker(
    paths,
    { step: "requested", requestId, collectSecret, approveUrl, userCode, expiresAt, oldSerial, oldSha1: sha1Of(x509) },
    context,
  )
}

/** Asks for the successor until it is issued or the polling budget is spent; null while pending. */
async function pollCollect(context, paths, marker) {
  const deadline = context.now() + context.pollBudgetMs
  for (;;) {
    const response = await request(
      context,
      identityFrom(paths.cert, paths.key),
      "GET",
      `/api/cert/renew/${marker.requestId}`,
      { "x-renewal-secret": marker.collectSecret },
      context.collectTimeoutMs,
    )
    if (response.status !== 202) return response
    const retryAfter = Number(response.headers["retry-after"])
    const wait = (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 5) * 1000
    if (context.now() + wait > deadline) return null
    await context.sleep(wait)
  }
}

/** The issued pair, checked: the key matches the certificate and the serial is the announced one. */
function parseSuccessor(response) {
  const body = response.body ?? {}
  const fields = ["serial", "notAfter", "certificate", "privateKey", "nextDueDate"]
  if (fields.some((field) => typeof body[field] !== "string")) throw unexpected("Collecting", response)
  let x509 = null
  try {
    x509 = new X509Certificate(body.certificate)
    if (!x509.checkPrivateKey(createPrivateKey(body.privateKey))) x509 = null
  } catch {
    x509 = null
  }
  if (!x509 || canonicalSerial(x509.serialNumber) !== canonicalSerial(body.serial)) {
    throw new RenewalError("bad_successor", "duro returned a certificate and key that do not match.", CALL_AGAIN)
  }
  return { ...body, newSerial: canonicalSerial(body.serial), newSha1: sha1Of(x509) }
}

async function collect(context, paths, marker) {
  const response = await pollCollect(context, paths, marker)
  if (response === null) return null
  if (response.status === 410) {
    removeMarker(paths)
    const reason = response.body?.error ?? "ended"
    throw new RenewalError(
      "request_ended",
      reason === "collected"
        ? "The request was already collected, and this machine did not keep the key."
        : `The renewal request ended: ${reason}.`,
      "Call duro_renew_cert again to open a new request (a cooldown may apply).",
    )
  }
  if (response.status === 401) throw unauthorized(paths, marker.oldSerial, paths.marker)
  if (response.status === 409) {
    throw new RenewalError("cooldown", "duro refused to issue yet.", `Retry after ${response.body?.nextAvailable}.`)
  }
  if (response.status !== 201) throw unexpected("Collecting", response)

  const successor = parseSuccessor(response)
  const newline = (pem) => (pem.endsWith("\n") ? pem : `${pem}\n`)
  writePrivate(`${paths.cert}.new`, newline(successor.certificate))
  writePrivate(`${paths.key}.new`, newline(successor.privateKey))
  writePrivate(`${paths.pem}.new`, newline(successor.certificate) + newline(successor.privateKey))
  const { newSerial, newSha1, notAfter, nextDueDate } = successor
  return writeMarker(paths, { ...marker, step: "collected", newSerial, newSha1, notAfter, nextDueDate }, context)
}

/** Only `match === true` proves that the gateway and duro accept the new pair. */
async function prove(context, paths, marker) {
  const staged = [`${paths.cert}.new`, `${paths.key}.new`, `${paths.pem}.new`]
  if (!staged.every((file) => fs.existsSync(file))) {
    removeMarker(paths)
    discardStaged(paths)
    throw new RenewalError(
      "staged_files_missing",
      "The *.new files of the collected certificate are gone; the marker was removed.",
      "Call duro_renew_cert again to open a new request (a cooldown may apply).",
    )
  }
  const response = await request(
    context,
    identityFrom(staged[0], staged[1]),
    "GET",
    `/health?expect=${marker.newSerial}`,
  )
  const match = response.status === 200 ? response.body?.match : undefined
  if (match === false) {
    discardStaged(paths)
    removeMarker(paths)
    throw new RenewalError(
      "proof_failed",
      "The server saw a different certificate than the new one; the *.new files and the marker were deleted.",
      "Call duro_renew_cert again to renew (a cooldown may apply).",
    )
  }
  if (match !== true) {
    throw new RenewalError(
      "proof_unknown",
      `The server could not verify the new certificate (HTTP ${response.status}, match ${JSON.stringify(match) ?? "missing"}).`,
      CALL_AGAIN,
    )
  }
  return writeMarker(paths, { ...marker, step: "proven" }, context)
}

/** Backs up and renames each staged file; a file with no `.new` is already installed. */
function install(context, paths, marker) {
  for (const file of [paths.cert, paths.key, paths.pem]) {
    if (!fs.existsSync(`${file}.new`)) continue
    backUp(file, `${file}.pre-${marker.oldSerial}`)
    fs.renameSync(`${file}.new`, file)
  }
  const installed = readLiveCertificate(paths)
  if (
    sha1Of(installed) !== marker.newSha1 ||
    !installed.checkPrivateKey(createPrivateKey(fs.readFileSync(paths.key)))
  ) {
    throw new RenewalError(
      "install_mismatch",
      `${paths.cert} and ${paths.key} do not hold the collected certificate.`,
      `Restore them from the *.pre-${marker.oldSerial} files and remove ${paths.marker}.`,
    )
  }
  return writeMarker(paths, { ...marker, step: "installed" }, context)
}

async function importIdentity(context, paths, marker) {
  if (!(await identityPresent(context.run, marker.newSha1))) {
    const imported = await context.run("security", ["import", paths.pem])
    if (!(await identityPresent(context.run, marker.newSha1))) {
      throw new RenewalError(
        "keychain_failed",
        `The Keychain import failed: ${imported.stderr.trim() || "the identity is not listed afterwards"}.`,
        `Run security import '${paths.pem}', call duro_renew_cert again to confirm; ` +
          `it then runs security delete-identity -Z ${marker.oldSha1}.`,
      )
    }
  }
  return writeMarker(paths, { ...marker, step: "imported" }, context)
}

async function confirm(context, paths, marker) {
  const response = await request(context, identityFrom(paths.cert, paths.key), "POST", "/api/cert/renew/confirm")
  if (response.status === 401) throw unauthorized(paths, marker.newSerial)
  const revocation = {
    "200 revoked": "revoked",
    "200 predecessor_expired": "predecessor_expired",
    "202 revocation_pending": "pending",
  }[`${response.status} ${response.body?.status}`]
  if (!revocation) throw unexpected("Confirming", response)
  return writeMarker(paths, { ...marker, step: "confirmed", revocation }, context)
}

async function deleteOldIdentity(context, marker) {
  if (marker.oldSha1 === marker.newSha1) return
  if (!(await identityPresent(context.run, marker.oldSha1))) return
  const deleted = await context.run("security", ["delete-identity", "-Z", marker.oldSha1])
  if (!deleted.ok && (await identityPresent(context.run, marker.oldSha1))) {
    throw new RenewalError(
      "keychain_failed",
      `The old identity could not be deleted: ${deleted.stderr.trim()}.`,
      `Run security delete-identity -Z ${marker.oldSha1}, then call duro_renew_cert again.`,
    )
  }
}

function awaitingApproval(marker, opened) {
  const { approveUrl, userCode, expiresAt } = marker
  return {
    status: "awaiting_approval",
    approveUrl,
    userCode,
    expiresAt,
    message:
      `Ask the person to approve at ${approveUrl} (code ${userCode})${opened === false ? "; no browser could be opened" : ""}, ` +
      `then call duro_renew_cert again until ${expiresAt}. The live files and the Keychain are unchanged.`,
  }
}

/** The request to resume, or null when there is none or the one on disk is obsolete. */
function resumableMarker(context, paths) {
  const marker = readMarker(paths)
  if (marker && reached(marker, "collected")) return marker
  discardStaged(paths)
  if (!marker) return null
  const live = readLiveCertificate(paths)
  // Collecting needs the certificate that opened the request.
  if (canonicalSerial(live.serialNumber) !== marker.oldSerial) {
    removeMarker(paths)
    return null
  }
  if (Date.parse(live.validTo) <= context.now()) removeMarker(paths)
  refuseExpired(context, paths, live)
  return marker
}

async function renew(context, paths, useKeychain) {
  let marker = resumableMarker(context, paths)
  let opened
  if (!marker) {
    const live = readLiveCertificate(paths)
    refuseExpired(context, paths, live)
    marker = await openRequest(context, paths, live)
    opened = await openInBrowser(context.run, marker.approveUrl)
  }
  if (!reached(marker, "collected")) {
    const collected = await collect(context, paths, marker)
    if (!collected) return awaitingApproval(marker, opened)
    marker = collected
  }
  if (!reached(marker, "proven")) marker = await prove(context, paths, marker)
  if (!reached(marker, "installed")) marker = install(context, paths, marker)
  const keychain = useKeychain && context.platform === "darwin"
  if (keychain && !reached(marker, "imported")) marker = await importIdentity(context, paths, marker)
  if (!reached(marker, "confirmed")) marker = await confirm(context, paths, marker)
  if (keychain) await deleteOldIdentity(context, marker)
  removeMarker(paths)

  const { newSerial, notAfter, nextDueDate, revocation, oldSerial } = marker
  return {
    status: "renewed",
    serial: newSerial,
    notAfter,
    nextDueDate,
    revocation,
    message:
      `Renewed: ${paths.cert} holds serial ${newSerial}, valid until ${notAfter}; next renewal due ${nextDueDate}. ` +
      `The old certificate ${oldSerial} is ${revocation === "pending" ? "queued for revocation" : revocation === "revoked" ? "revoked" : "expired"}.`,
  }
}

/**
 * Renews the client certificate, or resumes a pending renewal. Resolves to
 * `{status, message, ...}`; `isError` marks a failure.
 *
 * `dependencies` replaces the effects: base URL, extra CA, command runner,
 * platform, clock and `checkpoint`, called after each step is recorded.
 */
export async function renewClientCertificate({ certPath, keyPath, keychain = true } = {}, dependencies = {}) {
  const context = {
    baseUrl: DEFAULT_HOME_URL,
    ca: undefined,
    run: runCommand,
    platform: process.platform,
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    pollBudgetMs: POLL_BUDGET_MS,
    requestTimeoutMs: REQUEST_TIMEOUT_MS,
    collectTimeoutMs: COLLECT_TIMEOUT_MS,
    timeoutSignal: (ms) => AbortSignal.timeout(ms),
    checkpoint: () => {},
    ...dependencies,
  }
  let paths = null
  let release = null
  try {
    paths = destinationPaths({ certPath, keyPath })
    release = acquireLocks(paths)
    return await renew(context, paths, keychain)
  } catch (error) {
    const known = error instanceof RenewalError
    const code = known ? error.code : "failed"
    const next = known ? error.next : CALL_AGAIN
    // Without the lock the state belongs to another run.
    const state = release ? ` ${describeState(paths)}` : ""
    return {
      status: code,
      isError: true,
      ...(known ? error.extra : {}),
      message: `${error.message}${state} Next: ${next}`,
    }
  } finally {
    release?.()
  }
}
