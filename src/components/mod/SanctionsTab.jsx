import { useEffect, useState } from 'react'
import { searchUsers, fetchActiveSanctions } from '../../lib/modActions'
import { isPermanentBan } from '../../lib/moderation'
import UserModProfile from './UserModProfile'
import LoadError from '../LoadError'

/**
 * Sanctions is a browse-and-search surface; the actual suspend/revoke
 * controls live in UserModProfile's case file (opened from either list here)
 * so there's exactly one place in the moderation tools that can change a user's
 * sanction state, not two copies of the same logic drifting apart.
 */
export default function SanctionsTab() {
  const [roster, setRoster] = useState(null) // null until it loads, and when it fails: not "nobody"
  const [rosterError, setRosterError] = useState(null)
  const [rosterLoading, setRosterLoading] = useState(true)
  const [q, setQ] = useState('')
  const [results, setResults] = useState(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState(null)
  const [activeUserId, setActiveUserId] = useState(null)

  const loadRoster = async () => {
    setRosterLoading(true)
    try {
      setRoster(await fetchActiveSanctions())
      setRosterError(null)
    } catch (err) {
      setRoster(null)
      setRosterError(err)
    } finally {
      setRosterLoading(false)
    }
  }

  useEffect(() => {
    loadRoster()
  }, [])

  const handleSearch = async (e) => {
    e.preventDefault()
    if (!q.trim()) return
    setSearching(true)
    setError(null)
    try {
      const cleaned = q.replace(/^@/, '').trim()
      setResults(await searchUsers(cleaned))
    } catch (err) {
      setError(err.message)
    } finally {
      setSearching(false)
    }
  }

  return (
    <div className="flex flex-col lg:flex-row gap-6 items-start">
      <div className="flex flex-col gap-8 flex-[2] w-full min-w-0">
        <div>
          <h3 className="text-xl mb-1">Sanctions &amp; suspensions</h3>
          <p className="text-sm text-[var(--color-ash)]">
            Search for a user to open their case file — suspensions, bans and revokes all happen there.
          </p>
        </div>

        <form onSubmit={handleSearch} className="flex items-center gap-3">
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by handle (e.g. spooky_writer)"
            className="field max-w-xl"
            aria-label="Search users to sanction"
          />
          <button type="submit" className="btn" disabled={searching || !q.trim()}>{searching ? 'Searching…' : 'Search'}</button>
        </form>

        {error && <p className="text-sm text-[var(--color-ember)]">{error}</p>}

        {results && (
          <div>
            <h4 className="text-lg mb-2">Results ({results.length})</h4>
            {results.length === 0 ? (
              <p className="text-sm text-[var(--color-ash)]">No matching users.</p>
            ) : (
              <ul className="divide-y divide-[var(--color-line)]">
                {results.map((u) => (
                  <li key={u.id} className="mod-user-row flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
                    <span className="min-w-[14rem] flex-1 text-base font-medium break-words">@{u.handle}</span>
                    <button className="btn" onClick={() => setActiveUserId(u.id)}>Open case file</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div>
          <h4 className="text-lg mb-2">
            Currently sanctioned{roster && ` (${roster.length})`}
          </h4>
          {rosterLoading ? (
            <p className="text-[var(--color-ash)] animate-pulse">Loading…</p>
          ) : !roster ? (
            <LoadError
              compact
              title="Couldn't load the sanctions list"
              message="The request failed, so someone may be suspended without showing here."
              onRetry={loadRoster}
              error={rosterError}
            />
          ) : roster.length === 0 ? (
            <p className="text-sm text-[var(--color-ash)]">Nobody is currently suspended.</p>
          ) : (
            <ul className="divide-y divide-[var(--color-line)]">
              {roster.map((u) => (
                <li key={u.id} className="mod-user-row flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
                  <span className="min-w-[14rem] flex-1 text-base font-medium break-words">@{u.handle}</span>
                  <span className="text-sm tabular-nums text-[var(--color-ember)]">
                    {isPermanentBan(u.banned_until) ? 'Permanent ban' : `Until ${new Date(u.banned_until).toLocaleString()}`}
                  </span>
                  <button className="btn" onClick={() => setActiveUserId(u.id)}>Open case file</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {activeUserId && (
        <div className="flex-1 w-full rounded-md lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:max-w-md lg:overflow-y-auto">
          <UserModProfile
            userId={activeUserId}
            onClose={() => {
              setActiveUserId(null)
              loadRoster()
            }}
          />
        </div>
      )}
    </div>
  )
}
