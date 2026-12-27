import { useQuery } from '@tanstack/react-query'
import { supabase } from '../supabaseClient'

// Member badges: recognition a Keeper gives by hand. They grant no powers. The four staff
// badges are a separate thing, one per role: see useModBadges.

/** Invalidate this after any change: it covers the list and everyone's held badges. */
export const MEMBER_BADGES_KEY = ['member_badges']

// Only a real array is an answer. A failed read must never look like "no badges".
const rows = ({ data, error }) => {
  if (error || !Array.isArray(data)) throw new Error(error?.message || 'The badges did not load')
  return data
}

/** Every member badge, oldest first, with how many members have it. */
export function useMemberBadges() {
  return useQuery({
    queryKey: [...MEMBER_BADGES_KEY, 'all'],
    queryFn: async () => {
      if (!supabase) throw new Error('Supabase not configured')
      const badges = rows(await supabase
        .from('member_badges')
        .select('id, emoji, label, member_badge_grants(count)')
        .order('created_at'))
      return badges.map(({ member_badge_grants, ...badge }) => ({ ...badge, holders: member_badge_grants[0].count }))
    },
  })
}

/** The badges one member has, in the order they were given. */
export function useBadgesHeldBy(userId) {
  return useQuery({
    queryKey: [...MEMBER_BADGES_KEY, 'held', userId],
    queryFn: async () => {
      if (!supabase) throw new Error('Supabase not configured')
      const grants = rows(await supabase
        .from('member_badge_grants')
        .select('granted_at, member_badges(id, emoji, label)')
        .eq('user_id', userId)
        .order('granted_at'))
      return grants.map((g) => g.member_badges)
    },
    enabled: !!userId,
  })
}

/** Everyone's badges at once, as a Map of userId to badges, for any page that lists members. */
export function useBadgesByMember() {
  return useQuery({
    queryKey: [...MEMBER_BADGES_KEY, 'by-member'],
    queryFn: async () => {
      if (!supabase) throw new Error('Supabase not configured')
      const grants = rows(await supabase
        .from('member_badge_grants')
        .select('user_id, granted_at, member_badges(id, emoji, label)')
        .order('granted_at'))
      const byMember = new Map()
      for (const g of grants) byMember.set(g.user_id, [...(byMember.get(g.user_id) ?? []), g.member_badges])
      return byMember
    },
    staleTime: 1000 * 60 * 5,
  })
}

async function call(name, args) {
  if (!supabase) throw new Error('Supabase not configured')
  const { error } = await supabase.rpc(name, args)
  if (error) throw new Error(error.message)
}

/** Keeper-only: add a badge (no id), or change one everywhere it shows. */
export const saveMemberBadge = ({ id = null, emoji, label }) =>
  call('save_member_badge', { p_id: id, p_emoji: emoji, p_label: label })

/** Keeper-only: delete a badge for good, taking it off everyone who has it. */
export const deleteMemberBadge = (id) => call('delete_member_badge', { p_id: id })

/** Keeper-only: give a member a badge, or take it back. */
export const setMemberBadge = (badgeId, userId, held) =>
  call('set_member_badge', { p_badge: badgeId, p_user: userId, p_held: held })
