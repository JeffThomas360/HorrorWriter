import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useModBadges } from '../../lib/useModBadges'
import { setRoleBadge } from '../../lib/modActions'

export default function BadgesTab() {
  const { data: badges, isLoading } = useModBadges()
  const qc = useQueryClient()
  const [draft, setDraft] = useState({})       // role -> {emoji,label}
  const [busy, setBusy] = useState(null)        // role currently saving
  const [error, setError] = useState(null)

  if (isLoading) return <p className="text-[var(--color-ash)] animate-pulse">Loading badges…</p>

  const valueFor = (b) => draft[b.role] ?? { emoji: b.emoji, label: b.label }

  const save = async (role) => {
    const v = draft[role]; if (!v) return
    setError(null); setBusy(role)
    try {
      await setRoleBadge(role, v.emoji, v.label)
      await qc.invalidateQueries({ queryKey: ['mod_role_badges'] })
      setDraft((d) => { const n = { ...d }; delete n[role]; return n })
    } catch (err) { setError(err.message) }
    finally { setBusy(null) }
  }

  return (
    <div className="flex flex-col gap-3">
      {error && <p className="text-sm text-[var(--color-ember)]">{error}</p>}
      <ul className="divide-y divide-[var(--color-line)]">
        {(badges ?? []).map((b) => {
          const v = valueFor(b)
          const set = (patch) => setDraft((d) => ({ ...d, [b.role]: { ...v, ...patch } }))
          return (
            <li key={b.role} className="mod-user-row grid gap-x-6 gap-y-2 py-3 sm:grid-cols-[9rem_1fr] sm:items-center">
              <span className="text-base font-medium capitalize">{b.role}</span>
              <span className="flex items-center gap-3">
                <input value={v.emoji} onChange={(e) => set({ emoji: e.target.value })} aria-label={`Emoji for ${b.role}`} className="field w-16! shrink-0 px-2! text-center" />
                <input value={v.label} onChange={(e) => set({ label: e.target.value })} aria-label={`Label for ${b.role}`} className="field min-w-0 max-w-xs" />
                <button type="button" className="btn" disabled={busy === b.role || !draft[b.role]} onClick={() => save(b.role)}>Save</button>
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
