import { useBadgesHeldBy } from '../lib/memberBadges'

/** The recognition badges a member has been given. Plain text colour, so they never read as staff. */
export default function MemberBadges({ userId }) {
  const { data: badges } = useBadgesHeldBy(userId)
  return badges?.map((b) => (
    <span key={b.id} className="member-badge text-[var(--color-bone)]">
      <span aria-hidden="true">{b.emoji}</span> {b.label}
    </span>
  ))
}
