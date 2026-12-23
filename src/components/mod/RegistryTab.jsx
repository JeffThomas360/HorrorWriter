import { useState } from 'react'
import { searchUsers, assignRole, revokeRole } from '../../lib/modActions'
import { useModBadges } from '../../lib/useModBadges'
import ConfirmDialog from './ConfirmDialog'

const ROLES = ['sentinel', 'moderator', 'warden']
const SCOPES = ['all', 'forum', 'library']

const SELECT = 'field w-auto! cursor-pointer'

export default function RegistryTab({ profile }) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const { data: badges } = useModBadges()

  const onSearch = async (e) => {
    e.preventDefault()
    setError(null); setBusy(true)
    try { setResults(await searchUsers(q.trim())) }
    catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }

  const apply = async (id, role, scope) => {
    setError(null); setBusy(true)
    try {
      if (role === '') await revokeRole(id)
      else await assignRole(id, role, scope)
      setResults(await searchUsers(q.trim()))
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <form onSubmit={onSearch} className="flex items-center gap-3">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by handle…" aria-label="Search users" className="field" />
        <button type="submit" className="btn" disabled={busy || !q.trim()}>Search</button>
      </form>
      {error && <p className="text-sm text-[var(--color-ember)]">{error}</p>}
      <ul className="divide-y divide-[var(--color-line)]">
        {results.map((u) => (
          <RegistryRow key={u.id} user={u} self={u.id === profile.id} badges={badges} onApply={apply} busy={busy} />
        ))}
      </ul>
    </div>
  )
}

function RegistryRow({ user, self, badges, onApply, busy }) {
  const [role, setRole] = useState(user.mod_role ?? '')
  const [scope, setScope] = useState(user.mod_scope ?? 'all')
  const [pendingApply, setPendingApply] = useState(false)
  const badge = badges?.find((b) => b.role === user.mod_role)
  const scoped = role === 'sentinel' || role === 'moderator'
  const isDemotion = user.mod_role && role !== user.mod_role

  const doApply = () => {
    setPendingApply(false)
    onApply(user.id, role, scope)
  }

  return (
    <li className="mod-user-row flex min-h-18 flex-wrap items-center justify-between gap-3 py-3">
      <ConfirmDialog
        open={pendingApply}
        title={role === '' ? `Revoke @${user.handle}'s moderation role?` : `Set @${user.handle} to ${role} (${scope})?`}
        danger={role === ''}
        confirmLabel={role === '' ? 'Revoke' : 'Save'}
        busy={busy}
        onCancel={() => setPendingApply(false)}
        onConfirm={doApply}
      />
      <span className="text-base font-medium">
        @{user.handle} {badge && <span title={badge.label}>{badge.emoji}</span>}
      </span>
      {self ? (
        <span className="text-sm text-[var(--color-ash)]">you (Keeper)</span>
      ) : (
        <span className="flex flex-wrap items-center gap-3">
          <select value={role} onChange={(e) => setRole(e.target.value)} aria-label={`Role for ${user.handle}`} className={SELECT}>
            <option value="">— none —</option>
            {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          {scoped && (
            <select value={scope} onChange={(e) => setScope(e.target.value)} aria-label={`Scope for ${user.handle}`} className={SELECT}>
              {SCOPES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          )}
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => (isDemotion || role === '' ? setPendingApply(true) : onApply(user.id, role, scope))}
          >
            Save
          </button>
        </span>
      )}
    </li>
  )
}
