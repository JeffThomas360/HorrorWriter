import { useBadgesHeldBy } from '../lib/memberBadges'

/** One recognition badge. Plain text colour, so it never reads as staff. */
export function MemberBadge({ badge, compact = false }) {
  return (
    <span className="member-badge whitespace-nowrap text-[var(--color-bone)]" title={compact ? badge.label : undefined}>
      <span aria-hidden="true">{badge.emoji}</span> {compact ? <span className="sr-only">{badge.label}</span> : badge.label}
    </span>
  )
}

/** The recognition badges a member has been given, for their profile. */
export default function MemberBadges({ userId }) {
  const { data: badges } = useBadgesHeldBy(userId)
  return badges?.map((b) => <MemberBadge key={b.id} badge={b} />)
}
