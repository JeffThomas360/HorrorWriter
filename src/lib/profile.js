import { supabase } from '../supabaseClient'

/**
 * Every profiles column a signed-in member may read. Sanction state
 * (is_shadowbanned, banned_until, ban_reason, requires_screening) is private
 * to moderators since 20261020020000, so `select('*')` on profiles fails:
 * always select these instead.
 */
export const PROFILE_COLUMNS =
  'id, handle, display_name, bio, location, pronouns, website_url, avatar_url, mod_role, mod_scope, created_at, updated_at'

/**
 * Fetch a profile row by handle. Returns `null` if no row matches (vs.
 * `.single()` which would throw on zero rows).
 */
export async function getProfileByHandle(handle) {
  if (!supabase) throw new Error('Supabase not configured')
  const { data, error } = await supabase
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('handle', handle)
    .maybeSingle()
  if (error) throw error
  return data
}

/**
 * Update the caller's own profile. RLS allows updates only when
 * `auth.uid() = id`, so passing a different `userId` will fail at the DB.
 *
 * @param {string} userId
 * @param {{ handle?: string, display_name?: string, bio?: string,
 *           location?: string, pronouns?: string, website_url?: string,
 *           avatar_url?: string }} fields
 */
export async function updateProfile(userId, fields) {
  if (!supabase) throw new Error('Supabase not configured')
  const { data, error } = await supabase
    .from('profiles')
    .update(fields)
    .eq('id', userId)
    .select(PROFILE_COLUMNS)
    .single()
  if (error) throw error
  return data
}
