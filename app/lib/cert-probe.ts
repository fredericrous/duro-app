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

function probe(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return fetch(url, { mode: "cors", cache: "no-store", signal: controller.signal }).finally(() => clearTimeout(timer))
}

/** Liveness probe (the invite flow): any certificate the home host accepts. */
export function checkCert(healthUrl: string, timeoutMs = CERT_PROBE_TIMEOUT_MS): Promise<boolean> {
  return probe(healthUrl, timeoutMs)
    .then((r) => r.ok)
    .catch(() => false)
}

/**
 * - "match": the certificate presented is the expected one, verified and unrevoked.
 * - "other": a certificate answered, but a different one (often the old one).
 * - "unverified": the host could not verify the certificate right now.
 * - "unreachable": no answer: no certificate, a network error or the timeout.
 */
export type CertMatch = "match" | "other" | "unverified" | "unreachable"

/** Identity probe (the certificate page): is it THIS certificate the browser presents? */
export async function checkCertMatch(
  homeUrl: string,
  expectedSerial: string,
  timeoutMs = CERT_PROBE_TIMEOUT_MS,
): Promise<CertMatch> {
  try {
    const response = await probe(`${homeUrl}/health?expect=${encodeURIComponent(expectedSerial)}`, timeoutMs)
    if (!response.ok) return "unreachable"
    const body = (await response.json()) as { match?: unknown }
    if (body.match === true) return "match"
    if (body.match === false) return "other"
    return "unverified"
  } catch {
    return "unreachable"
  }
}
