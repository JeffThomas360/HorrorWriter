import { useBadgesByMember } from '../lib/memberBadges'
import { useStaffRoles } from '../lib/useModBadges'
import ModBadge from './ModBadge'
import { MemberBadge } from './MemberBadges'

/**
 * The badges beside a member's name, anywhere on the site: their staff badge if they have
 * one, then the ones they've been given. `compact` shows only the emoji, for lists.
 * Everyone's badges are read once per page, however many names are on it. Shows nothing
 * for a member without any, or if they don't load: a page never waits on a badge.
 */
export default function NameBadges({ userId, compact = false }) {
  const { data: roles } = useStaffRoles()
  const { data: byMember } = useBadgesByMember()
  const role = roles?.[userId]
  const held = byMember?.[userId]
  if (!userId || (!role && !held)) return null
  return (
    <span className={compact ? 'inline-flex gap-x-1.5' : 'flex flex-wrap gap-x-3 text-sm'}>
      <ModBadge role={role} compact={compact} />
      {held?.map((b) => <MemberBadge key={b.id} badge={b} compact={compact} />)}
    </span>
  )
}
