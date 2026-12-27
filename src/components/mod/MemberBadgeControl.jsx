import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { MEMBER_BADGES_KEY, useMemberBadges, useBadgesHeldBy, setMemberBadge } from '../../lib/memberBadges'
import { toast } from '../../lib/notify'

/**
 * Give a member a badge, or take it back. Keeper only: the database refuses anyone else.
 * What they have and what they could be given are kept apart: one row of toggles made
 * every badge look as if they already had it.
 */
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

  const toGive = all.data?.filter((b) => !held.data?.some((h) => h.id === b.id))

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
        <>
          {held.data.length === 0 ? (
            <p className="text-sm text-[var(--color-ash)]">@{handle} has no badges.</p>
          ) : (
            <ul aria-label={`Badges @${handle} has`} className="divide-y divide-[var(--color-line)]">
              {held.data.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                  <span className="font-medium"><span aria-hidden="true">{b.emoji}</span> {b.label}</span>
                  <button type="button" className="btn" disabled={busy} onClick={() => toggle(b, false)} aria-label={`Take back ${b.label}`}>Take back</button>
                </li>
              ))}
            </ul>
          )}
          {toGive.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {toGive.map((b) => (
                <button key={b.id} type="button" className="btn" disabled={busy} onClick={() => toggle(b, true)}>
                  Give <span aria-hidden="true">{b.emoji}</span> {b.label}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}
