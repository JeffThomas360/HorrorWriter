import { supabase } from '../supabaseClient'

// A failed request must never read as "none". Checking `error` is not enough: a HEAD
// count that gets a 404 has no body to parse, so supabase-js returns error: null and
// count: null. Only a real number, or a real array, counts as an answer; anything else is null.
const countOf = (res) => (!res.error && Number.isInteger(res.count) ? res.count : null)
const listOf = (res) => (!res.error && Array.isArray(res.data) ? res.data : null)
const listOrThrow = (res) => {
  const list = listOf(res)
  if (!list) throw new Error(res.error?.message || 'The list did not load')
  return list
}

/** Search profiles by handle substring (for the Registry). */
export async function searchUsers(query) {
  if (!supabase) throw new Error('Supabase not configured')
  return listOrThrow(await supabase
    .from('profiles')
    .select('id, handle, display_name, avatar_url, mod_role, mod_scope')
    .ilike('handle', `%${query}%`)
    .order('handle')
    .limit(20))
}

/** Keeper-only: assign (or with role=null, revoke) a moderation role. */
export async function assignRole(targetId, role, scope = 'all') {
  if (!supabase) throw new Error('Supabase not configured')
  const { error } = await supabase.rpc('set_mod_role', {
    p_target: targetId, p_role: role, p_scope: scope,
  })
  if (error) throw new Error(error.message)
}

export async function revokeRole(targetId) {
  return assignRole(targetId, null, 'all')
}

/** Public read of the emoji↔role map. */
export async function getRoleBadges() {
  if (!supabase) throw new Error('Supabase not configured')
  return listOrThrow(await supabase
    .from('mod_role_badges')
    .select('role, emoji, label'))
}

/** Everyone with a role. Public, like the badge on their profile. */
export async function getStaffRoles() {
  if (!supabase) throw new Error('Supabase not configured')
  return listOrThrow(await supabase
    .from('profiles')
    .select('id, mod_role')
    .not('mod_role', 'is', null))
}

/** Keeper-only: edit a role's badge. */
export async function setRoleBadge(role, emoji, label) {
  if (!supabase) throw new Error('Supabase not configured')
  const { error } = await supabase.rpc('set_role_badge', {
    p_role: role, p_emoji: emoji, p_label: label,
  })
  if (error) throw new Error(error.message)
}

export async function submitReport({ targetType, targetId, category, details }) {
  if (!supabase) throw new Error('Supabase not configured')

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('You must be signed in to submit a report.')

  const { data, error } = await supabase
    .from('reports')
    .insert([{
      reporter_id: user.id,
      target_type: targetType,
      target_id: targetId || null,
      category,
      details
    }])
    .select()
    .single()
  if (error) throw new Error(error.message)

  if (category === 'urgent' && data) {
    supabase.functions.invoke('urgent-report-email', { body: { reportId: data.id } }).catch(console.error)
  }
}

export async function resolveReport(reportId, actionTaken, resolutionNote) {
  if (!supabase) throw new Error('Supabase not configured')
  const { error } = await supabase.rpc('resolve_report', {
    p_report_id: reportId,
    p_action_taken: actionTaken,
    p_resolution_note: resolutionNote
  })
  if (error) throw new Error(error.message)
}

export async function setContentModStatus(targetType, targetId, status, reason) {
  if (!supabase) throw new Error('Supabase not configured')
  const { error } = await supabase.rpc('set_content_mod_status', {
    p_target_type: targetType,
    p_target_id: targetId,
    p_status: status,
    p_reason: reason
  })
  if (error) throw new Error(error.message)
}

export async function resolveStorm(stormId, confirmed, note) {
  if (!supabase) throw new Error('Supabase not configured')
  const { error } = await supabase.rpc('resolve_storm', {
    p_storm_id: stormId,
    p_confirmed: confirmed,
    p_note: note,
  })
  if (error) throw new Error(error.message)
}

export async function submitAppeal({ modActionId, targetType, explanation }) {
  if (!supabase) throw new Error('Supabase not configured')
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('You must be signed in to submit an appeal.')

  const { error } = await supabase
    .from('reports')
    .insert([{
      reporter_id: user.id,
      target_type: 'appeal',
      target_id: modActionId,
      category: 'other',
      details: explanation,
      source: 'user',
    }])
  if (error) throw new Error(error.message)
}

/**
 * Suspend a member for `days`, or ban them permanently when `days` is null.
 * The RPC checks the caller's role, then saves the sanction and its mod_actions
 * row together.
 */
export async function applyUserSanction(userId, days, reason) {
  if (!supabase) throw new Error('Supabase not configured')
  const { error } = await supabase.rpc('mod_apply_sanction', { p_user_id: userId, p_days: days, p_reason: reason })
  if (error) throw new Error(error.message)
}

/** Lift a member's active suspension or ban. Logged the same way. */
export async function revokeUserSanction(userId, reason) {
  if (!supabase) throw new Error('Supabase not configured')
  const { error } = await supabase.rpc('mod_revoke_sanction', { p_user_id: userId, p_reason: reason })
  if (error) throw new Error(error.message)
}

export async function resolveAppeal(reportId, upheld, reason) {
  if (!supabase) throw new Error('Supabase not configured')
  const { error } = await supabase.rpc('resolve_appeal', {
    p_report_id: reportId,
    p_upheld: upheld,
    p_reason: reason,
  })
  if (error) throw new Error(error.message)
}

/** Where a report/case-file link for a piece of content should point. */
export function contentHref(targetType, targetId) {
  if (targetType === 'story' || targetType === 'critique') return `/library/read/${targetId}/`
  if (targetType === 'thread' || targetType === 'post') return `/forum/thread/${targetId}/`
  return null
}

/**
 * A user's full moderation "case file": reports filed against them, reports
 * they've filed themselves (pattern-spotting for bad-faith reporters), and —
 * when the viewer holds read_audit (warden/keeper) — the mod_actions taken
 * against them. Each list is capped; this is a triage view, not a full export.
 * Queries are RLS-scoped to the caller already, so a lower-privileged caller
 * simply gets an empty actionsAgainst array rather than an error.
 * A list whose request failed is null, never [] ("none on file").
 */
export async function fetchUserCaseFile(userId, { includeAudit = false } = {}) {
  if (!supabase) throw new Error('Supabase not configured')

  const [reportsAgainstRes, reportsFiledRes, notesRes] = await Promise.all([
    supabase
      .from('reports')
      .select('id, target_type, target_id, category, status, details, created_at')
      .eq('target_type', 'user')
      .eq('target_id', userId)
      .order('created_at', { ascending: false })
      .limit(10),
    supabase
      .from('reports')
      .select('id, target_type, target_id, category, status, created_at')
      .eq('reporter_id', userId)
      .order('created_at', { ascending: false })
      .limit(10),
    supabase
      .from('mod_notes')
      .select('*, profiles!author_id(handle)')
      .eq('target_user_id', userId)
      .order('created_at', { ascending: false }),
  ])

  let actionsAgainst = []
  if (includeAudit) {
    actionsAgainst = listOf(await supabase
      .from('mod_actions')
      .select('id, action, target_type, target_id, reason, metadata, created_at, profiles!actor_id(handle)')
      .eq('target_user_id', userId)
      .neq('target_type', 'badge') // being given a badge is not an action against anyone
      .order('created_at', { ascending: false })
      .limit(10))
  }

  return {
    reportsAgainst: listOf(reportsAgainstRes),
    reportsFiled: listOf(reportsFiledRes),
    notes: listOf(notesRes),
    actionsAgainst,
  }
}

/**
 * Counts for the Overview tab's stat row. Every query here is scoped by the
 * same RLS the individual tabs already rely on, so a lower-privileged mod
 * just sees the numbers their role can see — nothing new is exposed.
 * A count whose request failed is null, so one failure doesn't hide the others.
 */
export async function fetchOverviewCounts() {
  if (!supabase) throw new Error('Supabase not configured')

  const [reports, appeals, storms, sanctioned] = await Promise.all([
    supabase.from('reports').select('id', { count: 'exact', head: true }).eq('status', 'open').not('target_type', 'in', '(appeal,site)'),
    supabase.from('reports').select('id', { count: 'exact', head: true }).eq('status', 'open').eq('target_type', 'appeal'),
    supabase.from('storm_alerts').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.rpc('mod_active_sanctions'),
  ])

  return {
    openReports: countOf(reports),
    openAppeals: countOf(appeals),
    pendingStorms: countOf(storms),
    activeSanctions: listOf(sanctioned)?.length ?? null,
  }
}

/** Recent audit trail — requires read_audit (warden/keeper); callers should gate on modCan first. */
export async function fetchRecentModActions(limit = 12) {
  if (!supabase) throw new Error('Supabase not configured')
  return listOrThrow(await supabase
    .from('mod_actions')
    .select('id, action, target_type, target_id, target_user_id, reason, created_at, profiles!actor_id(handle), target_user:profiles!target_user_id(handle)')
    .order('created_at', { ascending: false })
    .limit(limit))
}

/** All currently-active sanctions, for the Sanctions tab's roster view. */
export async function fetchActiveSanctions() {
  if (!supabase) throw new Error('Supabase not configured')
  return listOrThrow(await supabase.rpc('mod_active_sanctions'))
}

/**
 * Site-wide counts for the Admin page. Deliberately broader than
 * fetchOverviewCounts (which is queue-focused, for moderators) — this is the
 * keeper-only "how big is the site" view. Every table here has a public or
 * keeper-readable count via RLS, so no new exposure is introduced.
 */
export async function fetchSiteStats() {
  if (!supabase) throw new Error('Supabase not configured')

  const [users, stories, threads, critiques, reportsHandled, sanctioned] = await Promise.all([
    supabase.from('profiles').select('id', { count: 'exact', head: true }),
    // Member stories only: since #70 the classics are books rows too (archive_author set).
    supabase.from('books').select('id', { count: 'exact', head: true }).eq('mod_status', 'live').is('archive_author', null),
    supabase.from('threads').select('id', { count: 'exact', head: true }).eq('mod_status', 'live'),
    supabase.from('book_comments').select('id', { count: 'exact', head: true }).eq('mod_status', 'live'),
    supabase.from('reports').select('id', { count: 'exact', head: true }).neq('status', 'open'),
    supabase.rpc('mod_active_sanctions'),
  ])

  // A failed count used to render as 0 (the `status` column never existed, so three tiles
  // read 0 from the day they shipped). Fail loudly instead.
  const failed = [users, stories, threads, critiques, reportsHandled, sanctioned].find((r) => r.error)
  if (failed) throw failed.error

  const stats = {
    totalUsers: countOf(users),
    liveStories: countOf(stories),
    liveThreads: countOf(threads),
    liveCritiques: countOf(critiques),
    reportsHandled: countOf(reportsHandled),
    activeSanctions: listOf(sanctioned)?.length ?? null,
  }
  if (Object.values(stats).includes(null)) throw new Error('a count came back empty')
  return stats
}
