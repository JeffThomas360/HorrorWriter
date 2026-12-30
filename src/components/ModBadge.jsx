import { useModBadges } from '../lib/useModBadges'

/** Read-only role badge shown beside staff names. Renders nothing for
 *  normal users or before the badge map loads. `compact` shows only the emoji. */
export default function ModBadge({ role, compact = false }) {
  const { data: badges } = useModBadges()
  if (!role) return null
  const badge = badges?.find((b) => b.role === role)
  if (!badge) return null
  return (
    <span className="mod-badge whitespace-nowrap text-[var(--color-upside)]" title={`${badge.label}, site moderator`}>
      <span aria-hidden="true" className="badge-glyph">{badge.emoji}</span> {compact ? <span className="sr-only">{badge.label}</span> : badge.label}
    </span>
  )
}
