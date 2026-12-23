/**
 * Age gate — minimum age to create an account.
 *
 * It stands in front of every path that can CREATE an account (the email link
 * with account creation on, and Google, which creates accounts silently), and
 * nothing else. Signing in to an existing account (passkey, or the email link
 * with account creation off) needs no gate: that account was gated when made.
 *
 * Deliberate design notes:
 * - The question is **neutral**: it asks for a birth year rather than "are you
 *   over 13?", so it doesn't telegraph the answer that gets you in.
 * - **The birth year is stored nowhere.** It is used to compute a pass/fail and
 *   then discarded. Retaining the birth year of someone we just rejected as
 *   under-age would itself be collecting a child's personal information — the
 *   exact thing the gate exists to prevent. Only the verdict is persisted, in
 *   localStorage.
 * - A failed check is remembered, so a rejection can't be retried immediately
 *   with a different year. It lapses at New Year, when the answer can change; the
 *   year kept with it is the year of the check, not of the birth.
 */

export const MIN_AGE = 13
export const GATE_KEY = 'hw_age_gate'
export const PASSED = 'ok'
export const BLOCKED = 'blocked'

/** Could someone alive have been born in this year? False for a half-typed or mistyped one. */
export function isPlausibleYear(year, now = new Date()) {
  const currentYear = now.getUTCFullYear()
  return Number.isInteger(year) && year <= currentYear && year >= currentYear - 120
}

/**
 * Does a birth year clear the minimum age?
 *
 * Only the year is collected, so the birthday is unknown. We assume the end of
 * the year — the youngest the person could be — so the gate never lets an
 * under-age user through on a rounding assumption. The cost: in the year someone
 * turns 13 they wait until January.
 *
 * @param {number} year four-digit year
 * @param {Date}   now  injectable for tests
 */
export function meetsMinimumAge(year, now = new Date()) {
  return isPlausibleYear(year, now) && now.getUTCFullYear() - year > MIN_AGE
}

/** Stored verdict: PASSED, BLOCKED, or null. Storage can throw — never let it. */
export function readGate() {
  try {
    const [verdict, checkedIn] = (window.localStorage.getItem(GATE_KEY) ?? '').split(':')
    if (verdict === BLOCKED) return Number(checkedIn) < new Date().getUTCFullYear() ? null : BLOCKED
    return verdict === PASSED ? PASSED : null
  } catch {
    return null
  }
}

export function writeGate(verdict) {
  try {
    window.localStorage.setItem(GATE_KEY, verdict === BLOCKED ? `${BLOCKED}:${new Date().getUTCFullYear()}` : verdict)
  } catch {
    /* private mode / storage disabled — the gate still holds for this session */
  }
}

/**
 * Call after a successful sign-in. An existing account passed the gate when it
 * was created (or predates it), so this browser needn't ask again. A browser
 * that failed the gate stays failed, whoever signs in on it.
 */
export function markSignedIn() {
  if (readGate() !== BLOCKED) writeGate(PASSED)
}
