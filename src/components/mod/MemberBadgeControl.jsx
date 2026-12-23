import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { MEMBER_BADGES_KEY, useMemberBadges, useBadgesHeldBy, setMemberBadge } from '../../lib/memberBadges'
import { toast } from '../../lib/notify'

/** Give a member a badge, or take it back. Keeper only: the database refuses anyone else. */
export default function MemberBadgeControl({ userId, handle }) {
  const all = useMemberBadges()
  const held = useBadgesHeldBy(userId)
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)

  const toggle = async (badge, give) => {
    setBusy(true)
    try {
      await setMemberBadge(badge.id, userId, give)
      toast.success(give ? `Gave @${handle} ${badge.label}` : `Took ${badge.label} back from @${handle}`)
      await qc.invalidateQueries({ queryKey: MEMBER_BADGES_KEY })
    } catch (err) {
      toast.error(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <h4 className="text-base mb-2">Badges</h4>
      {all.isLoading || held.isLoading ? (
        <p className="text-sm text-[var(--color-ash)] animate-pulse">Loading badges…</p>
      ) : !all.data || !held.data ? (
        <p className="text-sm text-[var(--color-ember)]">Couldn't load.</p>
      ) : all.data.length === 0 ? (
        <p className="text-sm text-[var(--color-ash)]">
          There are no member badges yet. <a href="/moderation/?tab=badges" className="link">Add one</a>
        </p>
      ) : (
        <div role="group" aria-label={`Badges for ${handle}`} className="flex flex-wrap gap-2">
          {all.data.map((b) => {
            const has = held.data.some((h) => h.id === b.id)
            return (
              <button key={b.id} type="button" className="chip" aria-pressed={has} disabled={busy} onClick={() => toggle(b, !has)}>
                <span aria-hidden="true">{b.emoji}</span> {b.label}
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}
