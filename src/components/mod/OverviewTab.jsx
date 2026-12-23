import { useQuery } from '@tanstack/react-query'
import { modCan } from '../../lib/moderation'
import { fetchOverviewCounts, fetchRecentModActions, contentHref } from '../../lib/modActions'
import LoadError from '../LoadError'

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

const COUNT_LABEL = {
  openReports: 'Open reports',
  openAppeals: 'Open appeals',
  pendingStorms: 'Storm alerts',
  activeSanctions: 'Active sanctions',
}

/** A tile's value: the number, or a plain "couldn't load" when there isn't one. Never a stand-in 0. */
const shown = (count) => count ?? <span className="font-mono font-normal text-xs text-[var(--color-ember)]">Couldn't load</span>

function StatTile({ label, value, tone = 'default', onJump }) {
  const toneClass =
    tone === 'alert' && value > 0
      ? 'border-[var(--color-blood)] text-[var(--color-ember)]'
      : 'border-[var(--color-line-hi)] text-[var(--color-bone)]'
  return (
    <button
      type="button"
      onClick={onJump}
      disabled={!onJump}
      className={`card-surface flex flex-col items-start gap-1 p-4 text-left border ${toneClass} transition-colors ${onJump ? 'hover:border-[var(--color-bone)] cursor-pointer' : 'cursor-default'}`}
    >
      <span className="font-mono text-xs text-[var(--color-ash)]">{label}</span>
      <span className="font-['Fraunces'] font-black text-3xl leading-none">{value}</span>
    </button>
  )
}

export default function OverviewTab({ profile, onNavigate }) {
  const canReadAudit = modCan(profile, 'read_audit', 'all')

  const { data: counts, isLoading: countsLoading, error: countsError, refetch: refetchCounts } = useQuery({
    queryKey: ['mod', 'overview-counts'],
    queryFn: fetchOverviewCounts,
    refetchInterval: 60_000,
  })

  const { data: recent, isLoading: recentLoading, error: recentError, refetch: refetchRecent } = useQuery({
    queryKey: ['mod', 'recent-actions'],
    queryFn: () => fetchRecentModActions(12),
    enabled: canReadAudit,
    refetchInterval: 60_000,
  })

  if (countsLoading) {
    return <p className="font-mono text-xs text-[var(--color-ash)] animate-pulse">Reading the log…</p>
  }

  // No data is not zero: the read can fail, or be paused with no error while offline.
  const c = (!countsError && counts) || {}
  const failed = Object.keys(COUNT_LABEL).filter((key) => c[key] == null)
  const nothingOpen = failed.length === 0 && c.openReports === 0 && c.openAppeals === 0 && c.pendingStorms === 0

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h3 className="font-mono text-xs text-[var(--color-ash)] mb-3">Queue status</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <StatTile label={COUNT_LABEL.openReports} value={shown(c.openReports)} tone="alert" onJump={() => onNavigate?.('reports')} />
          <StatTile label={COUNT_LABEL.openAppeals} value={shown(c.openAppeals)} tone="alert" onJump={() => onNavigate?.('appeals')} />
          <StatTile label={COUNT_LABEL.pendingStorms} value={shown(c.pendingStorms)} tone="alert" onJump={() => onNavigate?.('storms')} />
          <StatTile label={COUNT_LABEL.activeSanctions} value={shown(c.activeSanctions)} onJump={() => onNavigate?.('sanctions')} />
        </div>
        {failed.length > 0 && (
          <LoadError
            title={`Couldn't count: ${failed.map((key) => COUNT_LABEL[key].toLowerCase()).join(', ')}`}
            message="The request failed, so the number is unknown, not zero."
            onRetry={() => refetchCounts()}
            error={countsError}
          />
        )}
        {nothingOpen && (
          <p className="mt-3 text-sm text-[var(--color-ash)] italic font-serif">The queue is quiet. Nothing open anywhere.</p>
        )}
      </div>

      <div>
        <h3 className="font-mono text-xs text-[var(--color-ash)] mb-3">Recent activity</h3>
        {!canReadAudit ? (
          <div className="card-surface p-4 text-sm text-[var(--color-ash)]">
            Requires Warden access to view the audit trail.
          </div>
        ) : recentLoading ? (
          <p className="font-mono text-xs text-[var(--color-ash)] animate-pulse">Loading…</p>
        ) : recentError || !recent ? (
          <LoadError
            title="Couldn't load recent activity"
            message="The request failed, so there may be actions that aren't shown."
            onRetry={() => refetchRecent()}
            error={recentError}
          />
        ) : recent.length === 0 ? (
          <div className="card-surface p-4 text-sm text-[var(--color-ash)] italic font-serif">No recorded actions yet.</div>
        ) : (
          <ul className="flex flex-col gap-2">
            {recent.map((a) => {
              const href = contentHref(a.target_type, a.target_id)
              return (
                <li key={a.id} className="card-surface flex flex-wrap items-baseline gap-x-2 gap-y-1 px-3 py-2 text-sm">
                  <span className="font-mono text-[var(--color-ash)]">{new Date(a.created_at).toLocaleString()}</span>
                  <span className="text-[var(--color-bone)]">
                    <span className="text-[var(--color-upside)]">@{a.profiles?.handle || 'system'}</span>{' '}
                    {ACTION_LABEL[a.action] || a.action.replace(/_/g, ' ')}{' '}
                    {a.target_user?.handle ? (
                      <span className="font-mono text-xs text-[var(--color-bone)]">@{a.target_user.handle}</span>
                    ) : a.target_type ? (
                      <span className="font-mono text-xs text-[var(--color-ash)]">{a.target_type}</span>
                    ) : null}
                    {href && (
                      <a href={href} className="underline ml-1 hover:text-[var(--color-blood)]">view</a>
                    )}
                  </span>
                  {a.reason && <span className="basis-full text-xs text-[var(--color-ash)] italic">— {a.reason}</span>}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
