import { supabase } from '../supabaseClient'
import { isPlaywrightTest } from './testMode'
import { updateProfile } from './profile'

/**
 * Choosing a handle: the first thing a member does (HandlePrompt).
 *
 * A new profile starts with a neutral placeholder handle and handle_chosen =
 * false (migration 20261210000000). Members from before that migration whose
 * handle was generated from their email address are flagged the same way and
 * may keep it. The flag is not a readable column: handle_needs_choosing()
 * answers for the caller alone.
 */

export const HANDLE_RE = /^[a-z0-9._-]{3,30}$/

/** What handle_new_user() gives a new member until they choose. */
const PLACEHOLDER_RE = /^writer-[0-9a-f]{8}$/
export const isPlaceholderHandle = (handle) => PLACEHOLDER_RE.test(handle ?? '')

/** As typed, to the form a handle is stored in: lower case, no spaces, no leading @. */
export const tidyHandle = (raw) => String(raw ?? '').toLowerCase().replace(/\s+/g, '').replace(/^@+/, '')

// Once a member has chosen, this browser stops asking the server on every page.
const SETTLED_KEY = 'hw-handle-chosen'

export function handleSettledFor(userId) {
  try {
    return Boolean(userId) && localStorage.getItem(SETTLED_KEY) === String(userId)
  } catch {
    return false
  }
}

export function settleHandle(userId) {
  try {
    localStorage.setItem(SETTLED_KEY, String(userId))
  } catch {
    // Storage is unavailable: the server is asked again on the next page.
  }
}

/**
 * Whether this member still has to choose: true, false, or null when the server
 * could not say (offline, an error, the function not deployed yet). Null must
 * neither stop the member nor be remembered as "chosen": the next page asks
 * again. Not asked in Playwright test mode (E2E mocks its requests and must not
 * gain unmocked ones).
 */
export async function fetchHandleNeeded() {
  try {
    if (!supabase || isPlaywrightTest()) return null
    const { data, error } = await supabase.rpc('handle_needs_choosing')
    if (error || typeof data !== 'boolean') return null
    return data
  } catch {
    return null
  }
}

/** Save the handle they chose. `displayName` is set only when theirs was never their own. */
export function chooseHandle({ userId, handle, displayName }) {
  return updateProfile(userId, {
    handle,
    handle_chosen: true,
    ...(displayName ? { display_name: displayName } : {}),
  })
}

/** Keep the handle they have. */
export function keepHandle(userId) {
  return updateProfile(userId, { handle_chosen: true })
}
