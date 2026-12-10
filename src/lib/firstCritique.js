import { supabase } from '../supabaseClient'
import { isPlaywrightTest } from './testMode'
import { countRitualWords } from './ritualDraft'
import { CRITIQUE_MIN_WORDS } from './critiqueRules'

/**
 * The client side of "one free post, then a critique": asking the server whether
 * this member may publish, counting the words of a critique as they type, and
 * deciding when to invite a member to read someone who is waiting.
 */

/** How many more words a critique needs. 0 = long enough. */
export const critiqueWordsToGo = (text) => Math.max(0, CRITIQUE_MIN_WORDS - countRitualWords(text ?? ''))

/**
 * May this member publish another piece? true, false, or null when the server
 * could not say. Null must not block anyone: the database decides at publish.
 */
export async function fetchMayPost() {
  try {
    if (!supabase || isPlaywrightTest()) return null
    const { data, error } = await supabase.rpc('may_post_work')
    if (error || typeof data !== 'boolean') return null
    return data
  } catch {
    return null
  }
}

// ── The invitation ──────────────────────────────────────────────────────────
// At most once a week per member, in this browser.
const INVITE_KEY = 'hw-critique-invite'
export const INVITE_EVERY = 7 * 24 * 60 * 60 * 1000

function readInvites() {
  try {
    const all = JSON.parse(localStorage.getItem(INVITE_KEY) || '{}')
    return all && typeof all === 'object' ? all : {}
  } catch {
    return {}
  }
}

export function critiqueInviteDue(userId, now = Date.now()) {
  if (!userId) return false
  const last = readInvites()[userId]
  return !Number.isFinite(last) || now - last >= INVITE_EVERY
}

export function markCritiqueInvited(userId, now = Date.now()) {
  try {
    localStorage.setItem(INVITE_KEY, JSON.stringify({ ...readInvites(), [userId]: now }))
  } catch {
    // Storage is unavailable: the invitation may show again on the next page.
  }
}

// Set when the invitation looked and nobody was waiting, for this browser tab.
const NONE_KEY = 'hw-critique-none-waiting'

export function noteNothingWaiting(userId) {
  try { sessionStorage.setItem(NONE_KEY, String(userId)) } catch { /* nothing to remember it in */ }
}

/**
 * True when the invitation is not about to appear for this member: it was
 * answered this week, or it looked and found nobody waiting. Other cards
 * (ArrivalPrompt) wait for this, so two never sit on top of each other.
 */
export function critiqueInviteIdle(userId, now = Date.now()) {
  if (!critiqueInviteDue(userId, now)) return true
  try {
    return sessionStorage.getItem(NONE_KEY) === String(userId)
  } catch {
    return true
  }
}

/** Pages where a member is reading or writing: the invitation stays away. */
const BUSY_PATHS = ['/auth/', '/library/read/', '/library/publish/', '/library/edit/', '/forum/thread/', '/forum/new/', '/profile/', '/first-reader/']
export const isBusyPath = (pathname) => BUSY_PATHS.some((p) => String(pathname ?? '').startsWith(p))

/** One waiting piece, chosen at random. `random` is injectable for tests. */
export function pickWaiting(waiting, random = Math.random) {
  if (!Array.isArray(waiting) || waiting.length === 0) return null
  return waiting[Math.min(waiting.length - 1, Math.floor(random() * waiting.length))]
}
