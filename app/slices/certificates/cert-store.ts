/**
 * What a browser can do with an mTLS client certificate, read off the
 * User-Agent.
 *
 * The invite flow proves a certificate is installed by fetching an endpoint
 * behind mTLS: present the cert and the fetch succeeds. That probe has one
 * blind spot it cannot report on its own — a browser that will NEVER present a
 * certificate fails it in exactly the same way as one whose user simply hasn't
 * installed theirs yet. So the page says "not installed yet, check again",
 * forever, and the visitor has no way to tell that the browser, not their own
 * mistake, is the problem. The User-Agent is the only thing that separates the
 * two BEFORE the probe runs.
 *
 * - "none"   → no client-certificate support at all. Firefox for Android keeps
 *              its own NSS store rather than the Android credential store and
 *              ships no PKCS#12 import UI, so a .p12 installed system-wide —
 *              where Chrome finds it — is invisible to it. Firefox for iOS is
 *              a WKWebView that never answers the client-certificate
 *              challenge. Nothing the visitor does in these browsers can work.
 * - "own"    → supported, but only out of its own store. Desktop Firefox reads
 *              certificates imported through its own settings, never the OS
 *              keychain, so "double-click the .p12" — correct for Safari,
 *              Chrome and Edge — silently does nothing here.
 * - "system" → the OS keychain / Android credential store. Everything else.
 */
export type CertStore = "none" | "own" | "system"

/** OS the visitor is on, insofar as it changes how a .p12 gets installed. */
export type CertPlatform = "android" | "ios" | "macos" | "windows" | "linux"

export function certStore(userAgent: string | null | undefined): CertStore {
  const ua = (userAgent ?? "").toLowerCase()
  // Gecko desktop/Android both carry "firefox/"; iOS builds carry "fxios/"
  // because they are WKWebView wrappers, not Gecko.
  const isFirefox = ua.includes("firefox/") || ua.includes("fxios/")
  if (!isFirefox) return "system"

  const platform = certPlatform(ua)
  // An unrecognised platform stays "own" rather than "none": a wrong "none"
  // tells someone their working browser is hopeless, which is worse than a
  // wrong "own", which merely offers an extra instruction.
  return platform === "android" || platform === "ios" ? "none" : "own"
}

export function certPlatform(userAgent: string | null | undefined): CertPlatform | null {
  const ua = (userAgent ?? "").toLowerCase()
  // Order matters: Android UAs also say "linux", and iOS UAs also say
  // "like mac os x".
  if (ua.includes("android")) return "android"
  if (ua.includes("iphone") || ua.includes("ipad") || ua.includes("ipod") || ua.includes("fxios")) return "ios"
  if (ua.includes("windows")) return "windows"
  if (ua.includes("macintosh") || ua.includes("mac os x")) return "macos"
  if (ua.includes("linux") || ua.includes("cros")) return "linux"
  return null
}

/**
 * Android intent URL that reopens an https page in Chrome specifically.
 * Firefox for Android honours `intent://`, which is what makes this the one
 * link that can get a stranded visitor out of a browser that cannot finish the
 * flow — without asking them to retype an invite URL full of token.
 *
 * Returns null for anything that isn't an https URL, so a misconfigured base
 * URL yields no button rather than a broken one.
 */
export function chromeIntentUrl(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== "https:") return null
  return `intent://${parsed.host}${parsed.pathname}${parsed.search}#Intent;scheme=https;package=com.android.chrome;end`
}

/**
 * iOS browsers that are not Safari, and in-app browsers (Google app, Facebook,
 * Instagram, Line). All are WKWebView wrappers: a .p12 download does nothing
 * there, so a device certificate can only be installed from Safari itself.
 */
const IOS_NOT_SAFARI = /crios\/|fxios\/|edgios\/|opios\/|\bgsa\/|fban\/|fbav\/|instagram|\bline\//

/**
 * What the certificate page does before it reveals anything.
 * - "switch-to-safari": iOS outside Safari, which cannot install the profile.
 * - "switch-to-chrome": Android Firefox, whose own store cannot import it.
 * - null: this browser can finish the flow.
 */
export type CertGuard = "switch-to-safari" | "switch-to-chrome" | null

export interface CertBrowser {
  platform: CertPlatform | null
  store: CertStore
  guard: CertGuard
  /**
   * The guard may be waved through ("I'm already in Safari"). Only an iOS
   * user-agent we could not place: a browser we recognise as not Safari, or
   * an in-app browser, never gets this way out.
   */
  bypassable: boolean
}

/** Safari on iPhone, iPad or iPod: Safari/ and Version/, and no other browser's token. */
export function isIosSafari(userAgent: string | null | undefined): boolean {
  const ua = (userAgent ?? "").toLowerCase()
  return ua.includes("safari/") && ua.includes("version/") && !IOS_NOT_SAFARI.test(ua)
}

/** Classify the browser that opened a certificate link (server-side, from its user-agent). */
export function classifyCertBrowser(userAgent: string | null | undefined): CertBrowser {
  const ua = (userAgent ?? "").toLowerCase()
  const platform = certPlatform(ua)
  const store = certStore(ua)
  if (platform === "ios" && !isIosSafari(ua)) {
    return { platform, store, guard: "switch-to-safari", bypassable: !IOS_NOT_SAFARI.test(ua) }
  }
  if (platform === "android" && store === "none") {
    return { platform, store, guard: "switch-to-chrome", bypassable: false }
  }
  return { platform, store, guard: null, bypassable: false }
}

/**
 * An iPad sends a Macintosh user-agent by default, so the server reads it as
 * desktop Safari. A Mac has no touch points; an iPad has several. Chrome on an
 * iPad in desktop mode reads as iOS Safari here: an accepted gap.
 */
export function withTouchPlatform(browser: CertBrowser, maxTouchPoints: number): CertBrowser {
  if (browser.platform !== "macos" || maxTouchPoints <= 1) return browser
  return { ...browser, platform: "ios" }
}
