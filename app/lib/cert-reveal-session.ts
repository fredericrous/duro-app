/**
 * The revealed password, kept for the tab session so a reload after the
 * Settings detour does not strand the person: the password is single-use and
 * exists nowhere else once burned. Per token, 30 minutes from the reveal,
 * dropped on read once expired, and wiped by a passing test, the expired and
 * consumed pages, and the "Clear password" link. Storage that throws (private
 * mode, blocked) degrades to the in-memory flow.
 */
export const REVEAL_SESSION_TTL_MS = 30 * 60_000

export type WizardStep = 1 | 2 | 3 | 4

export interface RevealSession {
  password: string
  step: WizardStep
  expiresAt: number
}

const keyFor = (token: string) => `cert-reveal:${token}`

const isStep = (n: unknown): n is WizardStep => n === 1 || n === 2 || n === 3 || n === 4

function parse(raw: string | null): RevealSession | null {
  if (raw === null) return null
  try {
    const value = JSON.parse(raw) as Partial<RevealSession>
    if (typeof value.password !== "string" || typeof value.expiresAt !== "number" || !isStep(value.step)) return null
    return { password: value.password, step: value.step, expiresAt: value.expiresAt }
  } catch {
    return null
  }
}

export function clearRevealSession(token: string): void {
  try {
    sessionStorage.removeItem(keyFor(token))
  } catch {
    // storage unavailable: nothing was kept
  }
}

export function loadRevealSession(token: string, now = Date.now()): RevealSession | null {
  let saved: RevealSession | null
  try {
    saved = parse(sessionStorage.getItem(keyFor(token)))
  } catch {
    return null
  }
  if (saved !== null && saved.expiresAt <= now) {
    clearRevealSession(token)
    return null
  }
  return saved
}

/** Save the password and step; the expiry counts from the first save. */
export function saveRevealSession(token: string, password: string, step: WizardStep, now = Date.now()): void {
  const expiresAt = loadRevealSession(token, now)?.expiresAt ?? now + REVEAL_SESSION_TTL_MS
  try {
    sessionStorage.setItem(keyFor(token), JSON.stringify({ password, step, expiresAt }))
  } catch {
    // storage unavailable: the flow still works until the tab reloads
  }
}
