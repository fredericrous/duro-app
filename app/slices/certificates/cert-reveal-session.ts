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
    const stored = JSON.parse(raw) as Partial<RevealSession>
    if (typeof stored.password !== "string" || typeof stored.expiresAt !== "number" || !isStep(stored.step)) return null
    return { password: stored.password, step: stored.step, expiresAt: stored.expiresAt }
  } catch {
    return null
  }
}

function readSaved(token: string): RevealSession | null {
  try {
    return parse(sessionStorage.getItem(keyFor(token)))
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
  const saved = readSaved(token)
  if (saved !== null && saved.expiresAt <= now) {
    clearRevealSession(token)
    return null
  }
  return saved
}

/** When a password revealed at `now` stops being kept. */
export const revealSessionExpiry = (now = Date.now()) => now + REVEAL_SESSION_TTL_MS

/**
 * Save the password and step under the expiry the wizard fixed at the reveal
 * (or read back on resume). It is never pushed back: past it, nothing is
 * written and the entry is dropped, so a step change cannot keep the password
 * longer than 30 minutes.
 */
export function saveRevealSession(token: string, session: RevealSession, now = Date.now()): void {
  if (session.expiresAt <= now) {
    clearRevealSession(token)
    return
  }
  try {
    sessionStorage.setItem(keyFor(token), JSON.stringify(session))
  } catch {
    // storage unavailable: the flow still works until the tab reloads
  }
}
