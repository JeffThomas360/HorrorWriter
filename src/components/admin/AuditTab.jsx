import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchAuditLog } from '../../lib/siteSettings'
import { contentHref } from '../../lib/modActions'

/**
 * The full audit trail. The Terminal's Overview tab shows the most recent
 * dozen; this is the searchable version, filterable by action type.
 *
 * Capped at the most recent 200 entries and filtered client-side — correct at
 * this site's action volume, and the cap is stated in the UI rather than
 * silently truncating.
 */

const ACTION_LABEL = {
  hide: 'hid',
  unhide: 'unhid',
  screen: 'screened',
  action_report: 'actioned a report on',
  dismiss_report: 'dismissed a report on',
  appeal_resolved: 'resolved an appeal on',
  pile_on_flag: 'flagged a pile-on pattern on',
  ban: 'permanently banned',
  suspend: 'suspended',
  revoke_sanction: 'revoked sanction on',
  assign_role: 'assigned a role to',
  revoke_role: 'revoked role from',
  edit_badge: 'updated role badge',
  badge_created: 'added a member',
  badge_edited: 'changed a member',
  badge_deleted: 'removed a member',
  badge_granted: 'gave a badge to',
  badge_revoked: 'took a badge back from',
  resolve_storm: 'resolved a storm alert on',
  ticket_replied: 'replied to a ticket',
  ticket_closed: 'closed a ticket',
  site_setting_changed: 'changed a site setting',
  ritual_prompt_added: 'added a ritual prompt',
  ritual_prompt_edited: 'edited a ritual prompt',
  ritual_prompt_approved: 'scheduled a ritual prompt',
  ritual_prompt_unscheduled: 'un-scheduled a ritual prompt',
  ritual_prompt_rejected: 'deleted a ritual prompt',
  keeper_task_added: 'added a work-queue to-do',
  keeper_task_resolved: 'resolved a work-queue task',
  keeper_task_snoozed: 'snoozed a work-queue task',
}

const LIMIT = 200

export default function AuditTab() {
  const [query, setQuery] = useState('')
  const [actionFilter, setActionFilter] = useState('all')

  const { data: entries = [], isLoading, error } = useQuery({
    queryKey: ['admin', 'audit-log'],
    queryFn: () => fetchAuditLog({ limit: LIMIT }),
  })

  const actionTypes = useMemo(
    () => Array.from(new Set(entries.map((e) => e.action))).sort(),
    [entries]
  )

  const rows = useMemo(() => {
    let out = entries
    if (actionFilter !== 'all') out = out.filter((e) => e.action === actionFilter)
    const q = query.trim().toLowerCase()
    if (q) {
      out = out.filter((e) =>
        (e.profiles?.handle || '').toLowerCase().includes(q) ||
        (e.target_user?.handle || '').toLowerCase().includes(q) ||
        (e.reason || '').toLowerCase().includes(q) ||
        (e.target_type || '').toLowerCase().includes(q)
      )
    }
    return out
  }, [entries, actionFilter, query])

  if (isLoading) {
    return <p className="text-[var(--color-ash)] animate-pulse">Reading the log…</p>
  }

  if (error) {
    return <div className="card-error p-4 text-sm">Could not load the audit log: {error.message}</div>
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          aria-label="Search the audit log"
          placeholder="Search actor, reason, target…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="field flex-1 min-w-[14rem]"
        />
        <select
          aria-label="Filter by action type"
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          className="field w-auto! max-w-full cursor-pointer"
        >
          <option value="all">All actions</option>
          {actionTypes.map((a) => <option key={a} value={a}>{a.replace(/_/g, ' ')}</option>)}
        </select>
      </div>

      {rows.length === 0 ? (
        <p className="py-6 text-sm text-[var(--color-ash)]">
          {entries.length === 0 ? 'No recorded actions yet.' : 'Nothing matches that filter.'}
        </p>
      ) : (
        <ul className="divide-y divide-[var(--color-line)]">
          {rows.map((a) => {
            const href = contentHref(a.target_type, a.target_id)
            return (
              <li key={a.id} className="grid gap-x-6 gap-y-1 py-3 text-sm md:grid-cols-[13rem_1fr]">
                <span className="text-xs leading-relaxed tabular-nums text-[var(--color-ash)]">{new Date(a.created_at).toLocaleString()}</span>
                <span className="text-[var(--color-bone)]">
                  <span className="text-[var(--color-upside)]">@{a.profiles?.handle || 'system'}</span>{' '}
                  {ACTION_LABEL[a.action] || a.action.replace(/_/g, ' ')}{' '}
                  {a.target_user?.handle ? (
                    <span>@{a.target_user.handle}</span>
                  ) : a.target_type ? (
                    <span className="text-[var(--color-ash)]">{a.target_type}</span>
                  ) : null}
                  {href && <a href={href} className="link ml-2">view</a>}
                </span>
                {a.reason && <span className="md:col-start-2 text-xs text-[var(--color-ash)]">{a.reason}</span>}
              </li>
            )
          })}
        </ul>
      )}

      <p className="text-xs tabular-nums text-[var(--color-ash)]">
        Showing {rows.length} of {entries.length} most recent{entries.length >= LIMIT ? ` (capped at ${LIMIT})` : ''}.
      </p>
    </div>
  )
}
