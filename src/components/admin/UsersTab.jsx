import { Fragment, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchAllUsers } from '../../lib/siteSettings'
import { fetchMemberFunnel, fetchStepFunnel } from '../../lib/dossierApi'
import { giveUpRows, giveUpWindow } from '../../lib/giveUp'
import { useBadgesByMember } from '../../lib/memberBadges'
import { isPermanentBan } from '../../lib/moderation'
import { SUBMISSION_KINDS, flagText, totalSubmissions } from '../../lib/submissions'
import UserModProfile from '../mod/UserModProfile'

/**
 * The user directory — the one thing Registry never offered: a way to *browse*
 * the userbase rather than search it by exact handle.
 *
 * Sorting and filtering are client-side. That is the right call up to a few
 * thousand rows; this site is sized for dozens. Swap fetchAllUsers to a
 * .range() query if that ever changes.
 *
 * Clicking a row opens the existing moderation case file rather than a second
 * user-detail view.
 */

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'staff', label: 'Staff' },
  { id: 'sanctioned', label: 'Sanctioned' },
  { id: 'screened', label: 'Screened' },
]

const SORTS = [
  { id: 'newest', label: 'Newest' },
  { id: 'oldest', label: 'Oldest' },
  { id: 'handle', label: 'Handle A–Z' },
  { id: 'most', label: 'Most submissions' },
]

const TH = 'py-2 pr-5 text-xs font-medium whitespace-nowrap text-[var(--color-ash)]'

/** A member's count of one kind. Ember, with the reason on hover, when any of it is hidden or in screening. */
function CountCell({ tally }) {
  const total = tally?.total ?? 0
  const flag = flagText(tally)
  const color = flag ? 'text-[var(--color-ember)]' : total ? 'text-[var(--color-bone)]' : 'text-[var(--color-ash)]'
  return (
    <td className={`py-3 pr-5 text-right tabular-nums ${color}`} title={flag || undefined}>
      {total}{flag && <span className="sr-only"> ({flag})</span>}
    </td>
  )
}

/** The badges a member has been given. A failed read says so: a dash would mean they have none. */
function BadgesCell({ badges, userId }) {
  const held = badges.data?.[userId]
  return (
    <td className="py-3 pr-5">
      {badges.isError ? (
        <span className="whitespace-nowrap text-[var(--color-ember)]">Couldn't load</span>
      ) : held ? (
        <span className="flex flex-wrap gap-x-3">
          {held.map((b) => (
            <span key={b.id} className="whitespace-nowrap"><span aria-hidden="true">{b.emoji}</span> {b.label}</span>
          ))}
        </span>
      ) : (
        <span className="text-[var(--color-ash)]">{badges.data ? '—' : '…'}</span>
      )}
    </td>
  )
}

function sanctionState(u) {
  if (u.banned_until && new Date(u.banned_until) > new Date()) {
    return isPermanentBan(u.banned_until) ? 'Banned' : `Suspended until ${new Date(u.banned_until).toLocaleDateString()}`
  }
  if (u.is_shadowbanned) return 'Shadowbanned'
  return null
}

export default function UsersTab() {
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState('newest')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(null)

  const { data: users = [], isLoading, error, refetch } = useQuery({
    queryKey: ['admin', 'all-users'],
    queryFn: fetchAllUsers,
  })

  const badges = useBadgesByMember()

  // One line of roll-up above the list. It is a nicety: if it fails, the directory
  // still shows and nothing is said.
  const { data: funnel } = useQuery({
    queryKey: ['admin', 'member-funnel'],
    queryFn: fetchMemberFunnel,
    retry: false,
  })

  // How far people get through joining, publishing and so on. Same terms: silent if it fails.
  const { days, label: since } = giveUpWindow()
  const { data: stepFunnel } = useQuery({
    queryKey: ['admin', 'step-funnel', days],
    queryFn: () => fetchStepFunnel(days),
    retry: false,
  })
  const giveUps = giveUpRows(stepFunnel)

  // The case file can change a member's status, so re-read the list on the way back.
  const closeCaseFile = () => {
    setSelected(null)
    refetch()
  }

  const rows = useMemo(() => {
    let out = users

    if (filter === 'staff') out = out.filter((u) => u.mod_role)
    else if (filter === 'sanctioned') out = out.filter((u) => sanctionState(u))
    else if (filter === 'screened') out = out.filter((u) => u.requires_screening)

    const q = query.trim().toLowerCase()
    if (q) {
      out = out.filter((u) =>
        (u.handle || '').toLowerCase().includes(q) ||
        (u.display_name || '').toLowerCase().includes(q)
      )
    }

    const sorted = [...out]
    if (sort === 'newest') sorted.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    else if (sort === 'oldest') sorted.sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
    else if (sort === 'most') sorted.sort((a, b) => totalSubmissions(b) - totalSubmissions(a) || new Date(b.created_at) - new Date(a.created_at))
    else sorted.sort((a, b) => (a.handle || '').localeCompare(b.handle || ''))

    return sorted
  }, [users, filter, sort, query])

  if (selected) {
    return (
      <div className="flex flex-col gap-4">
        <button
          type="button"
          onClick={closeCaseFile}
          className="btn self-start"
        >
          ← Back to directory
        </button>
        <UserModProfile userId={selected} onClose={closeCaseFile} />
      </div>
    )
  }

  if (isLoading) {
    return <p className="text-[var(--color-ash)] animate-pulse">Counting members…</p>
  }

  if (error) {
    return <div className="card-error p-4 text-sm">Could not load the directory: {error.message}</div>
  }

  return (
    <div className="flex flex-col gap-6">
      {funnel && (
        <p data-testid="member-funnel" className="flex flex-wrap gap-x-6 text-base font-medium tabular-nums">
          <span>{funnel.members} {funnel.members === 1 ? 'member' : 'members'}</span>{' '}
          <span>{funnel.wrote} wrote</span>{' '}
          <span>{funnel.got_response} got a response</span>{' '}
          <span>{funnel.came_back} came back</span>
        </p>
      )}
      {giveUps.length > 0 && (
        <section aria-labelledby="give-up-heading" className="rounded-md bg-[var(--color-surface)] p-5">
          <h3 id="give-up-heading" className="text-lg">
            Where people give up <span className="ml-2 text-sm font-normal text-[var(--color-ash)]">{since}</span>
          </h3>
          <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm tabular-nums sm:grid-cols-[max-content_1fr]">
            {giveUps.map((row) => (
              <Fragment key={row.flow}>
                <dt>{row.label}</dt>
                <dd className="mb-1 text-[var(--color-ash)] sm:mb-0">{row.text}</dd>
              </Fragment>
            ))}
          </dl>
          <p className="mt-3 text-xs text-[var(--color-ash)]">
            Join counts each browser once a day. The rest count members.
          </p>
        </section>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          aria-label="Search the user directory"
          placeholder="Search handle or name…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="field flex-1 min-w-[14rem]"
        />
        <select
          aria-label="Sort users"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="field w-auto! cursor-pointer"
        >
          {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      </div>

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            aria-pressed={filter === f.id}
            className="chip"
          >
            {f.label}
          </button>
        ))}
        <span className="text-sm tabular-nums text-[var(--color-ash)] self-center ml-auto">
          {rows.length} of {users.length}
        </span>
      </div>

      {rows.length === 0 ? (
        <p className="py-6 text-sm text-[var(--color-ash)]">No accounts match that.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-[var(--color-line)] text-left">
                <th className={`${TH} sticky left-0 bg-[var(--color-void)]`}>Handle</th>
                <th className={TH}>Role</th>
                <th className={TH}>Badges</th>
                <th className={TH}>Status</th>
                {SUBMISSION_KINDS.map((k) => (
                  <th key={k.id} className={`${TH} text-right`}>{k.label}</th>
                ))}
                <th className={`${TH} pr-0`}>Joined</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => {
                const sanction = sanctionState(u)
                return (
                  <tr
                    key={u.id}
                    onClick={() => setSelected(u.id)}
                    className="admin-user-row border-b border-[var(--color-line)] bg-[var(--color-void)] hover:bg-[var(--color-raised)] cursor-pointer"
                  >
                    <td className="sticky left-0 bg-inherit py-1 pr-5">
                      <button
                        type="button"
                        aria-label={`Open case file for ${u.handle}`}
                        className="min-h-11 text-left font-medium hover:text-[var(--color-ember)] cursor-pointer"
                      >
                        @{u.handle}
                        {u.display_name && (
                          <span className="ml-2 font-normal text-[var(--color-ash)]">{u.display_name}</span>
                        )}
                      </button>
                    </td>
                    <td className="py-3 pr-5 capitalize text-[var(--color-upside)]">
                      {u.mod_role ? u.mod_role : <span className="text-[var(--color-ash)]">—</span>}
                    </td>
                    <BadgesCell badges={badges} userId={u.id} />
                    <td className="py-3 pr-5">
                      {sanction
                        ? <span className="text-[var(--color-ember)]">{sanction}</span>
                        : u.requires_screening
                          ? <span className="text-[var(--color-ash)]">Screened</span>
                          : <span className="text-[var(--color-ash)]">—</span>}
                    </td>
                    {SUBMISSION_KINDS.map((k) => <CountCell key={k.id} tally={u.submissions?.[k.id]} />)}
                    <td className="py-3 whitespace-nowrap tabular-nums text-[var(--color-ash)]">
                      {new Date(u.created_at).toLocaleDateString()}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
