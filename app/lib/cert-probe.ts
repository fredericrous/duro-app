/**
 * Does this browser present a client certificate to the home host?
 *
 * The probe fetches `${homeUrl}/health`, which sits behind mTLS: with a
 * certificate the TLS handshake passes and the fetch answers; without one the
 * handshake fails and the fetch rejects. A CORS rejection cannot be told apart
 * from a network error, so a rejection only ever means "not seen".
 *
 * Every probe has a timeout, built from an AbortController and a timer because
 * `AbortSignal.timeout` is missing before Safari 16, and skips the HTTP cache.
 */
export const CERT_PROBE_TIMEOUT_MS = 8_000

/**
 * Fetch `url` and read it with `read`, all inside one timeout: the timer is
 * cleared only once the body is read, so a stalled body cannot hang the
 * caller. A caller's `signal` (an effect's cleanup) aborts it too.
 */
async function probe<T>(
  url: string,
  timeoutMs: number,
  read: (response: Response) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const forward = () => controller.abort()
  signal?.addEventListener("abort", forward)
  if (signal?.aborted) controller.abort()
  try {
    const response = await fetch(url, { mode: "cors", cache: "no-store", signal: controller.signal })
    return await read(response)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", forward)
  }
}

/** Liveness probe (the invite flow): any certificate the home host accepts. */
export function checkCert(healthUrl: string, timeoutMs = CERT_PROBE_TIMEOUT_MS): Promise<boolean> {
  return probe(healthUrl, timeoutMs, async (response) => response.ok).catch(() => false)
}

/**
 * - "match": the certificate presented is the expected one, verified and unrevoked.
 * - "other": a certificate answered, but a different one (often the old one).
 * - "unverified": the host could not verify the certificate right now.
 * - "unreachable": no answer: no certificate, a network error or the timeout.
 */
export type CertMatch = "match" | "other" | "unverified" | "unreachable"

/** What `/health?expect=` answered, read without trusting its shape. */
function matchFromBody(body: unknown): CertMatch {
  if (typeof body !== "object" || body === null || !("match" in body)) return "unverified"
  if (body.match === true) return "match"
  if (body.match === false) return "other"
  return "unverified"
}

/**
 * Identity probe (the certificate page): is it THIS certificate the browser
 * presents? An HTTP answer that is not OK, or a body of the wrong shape, came
 * through the handshake, so it reads "unverified", never "unreachable".
 */
export async function checkCertMatch(
  homeUrl: string,
  expectedSerial: string,
  { timeoutMs = CERT_PROBE_TIMEOUT_MS, signal }: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<CertMatch> {
  const url = `${homeUrl}/health?expect=${encodeURIComponent(expectedSerial)}`
  try {
    return await probe(
      url,
      timeoutMs,
      async (response) => (response.ok ? matchFromBody(await response.json().catch(() => null)) : "unverified"),
      signal,
    )
  } catch {
    return "unreachable"
  }
}
