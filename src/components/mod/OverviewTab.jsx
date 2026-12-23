import { useQuery } from '@tanstack/react-query'
import { modCan } from '../../lib/moderation'
import { fetchOverviewCounts, fetchRecentModActions, contentHref } from '../../lib/modActions'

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
  resolve_storm: 'resolved a storm alert on',
  ticket_replied: 'replied to a ticket',
  ticket_closed: 'closed a ticket',
}

function StatTile({ label, value, tone = 'default', onJump }) {
  const toneClass = tone === 'alert' && value > 0 ? 'text-[var(--color-ember)]' : 'text-[var(--color-bone)]'
  return (
    <button
      type="button"
      onClick={onJump}
      disabled={!onJump}
      className={`flex flex-col items-start gap-2 rounded-md bg-[var(--color-surface)] p-4 text-left transition-colors ${onJump ? 'hover:bg-[var(--color-raised)] cursor-pointer' : 'cursor-default'}`}
    >
      <span className={`text-sm text-[var(--color-ash)] ${onJump ? 'underline decoration-[var(--color-line-hi)] underline-offset-4' : ''}`}>{label}</span>
      <span className={`text-4xl font-semibold leading-none tabular-nums ${toneClass}`}>{value}</span>
    </button>
  )
}

export default function OverviewTab({ profile, onNavigate }) {
  const canReadAudit = modCan(profile, 'read_audit', 'all')

  const { data: counts, isLoading: countsLoading } = useQuery({
    queryKey: ['mod', 'overview-counts'],
    queryFn: fetchOverviewCounts,
    refetchInterval: 60_000,
  })

  const { data: recent = [], isLoading: recentLoading } = useQuery({
    queryKey: ['mod', 'recent-actions'],
    queryFn: () => fetchRecentModActions(12),
    enabled: canReadAudit,
    refetchInterval: 60_000,
  })

  if (countsLoading) {
    return <p className="text-[var(--color-ash)] animate-pulse">Reading the log…</p>
  }

  const c = counts ?? { openReports: 0, openAppeals: 0, pendingStorms: 0, activeSanctions: 0 }
  const nothingOpen = c.openReports === 0 && c.openAppeals === 0 && c.pendingStorms === 0

  return (
    <div className="flex flex-col gap-12">
      <div>
        <h3 className="text-xl mb-4">Queue status</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <StatTile label="Open reports" value={c.openReports} tone="alert" onJump={() => onNavigate?.('reports')} />
          <StatTile label="Open appeals" value={c.openAppeals} tone="alert" onJump={() => onNavigate?.('appeals')} />
          <StatTile label="Storm alerts" value={c.pendingStorms} tone="alert" onJump={() => onNavigate?.('storms')} />
          <StatTile label="Active sanctions" value={c.activeSanctions} onJump={() => onNavigate?.('sanctions')} />
        </div>
        {nothingOpen && (
          <p className="mt-4 text-sm text-[var(--color-ash)]">The queue is quiet. Nothing open anywhere.</p>
        )}
      </div>

      <div>
        <h3 className="text-xl mb-4">Recent activity</h3>
        {!canReadAudit ? (
          <p className="text-sm text-[var(--color-ash)]">Requires Warden access to view the audit trail.</p>
        ) : recentLoading ? (
          <p className="text-[var(--color-ash)] animate-pulse">Loading…</p>
        ) : recent.length === 0 ? (
          <p className="text-sm text-[var(--color-ash)]">No recorded actions yet.</p>
        ) : (
          <ul className="divide-y divide-[var(--color-line)]">
            {recent.map((a) => {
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
                    {href && (
                      <a href={href} className="link ml-2">view</a>
                    )}
                  </span>
                  {a.reason && <span className="md:col-start-2 text-xs text-[var(--color-ash)]">{a.reason}</span>}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
