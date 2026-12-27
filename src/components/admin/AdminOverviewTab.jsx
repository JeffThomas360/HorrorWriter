import { useQuery } from '@tanstack/react-query'
import { fetchSiteStats } from '../../lib/modActions'
import { formatBuildStamp } from '../../lib/buildInfo'

// Baked in at build time by astro.config.mjs; absent under vitest.
// eslint-disable-next-line no-undef
const BUILD = typeof __BUILD_INFO__ !== 'undefined' ? __BUILD_INFO__ : null
import { fetchSiteSettings } from '../../lib/siteSettings'
import { countFutureScheduled } from '../../lib/ritualAdmin'
import { fetchOpenTasks } from '../../lib/keeperTaskApi'
import { openCount } from '../../lib/keeperTasks'
import PulsePanel from './PulsePanel'
import AdminWritingExport from './AdminWritingExport'

const STAT_TILES = [
  { key: 'totalUsers', label: 'Registered users', jump: 'users' },
  { key: 'liveStories', label: 'Live stories' },
  { key: 'liveThreads', label: 'Live threads' },
  { key: 'liveCritiques', label: 'Live critiques' },
  { key: 'reportsHandled', label: 'Reports handled (all-time)' },
  { key: 'activeSanctions', label: 'Active sanctions', tone: 'alert' },
]

const EXTERNAL_LINKS = [
  { label: 'Supabase dashboard', href: 'https://supabase.com/dashboard/projects', hint: 'Database, auth, RLS, migrations' },
  { label: 'Cloudflare dashboard', href: 'https://dash.cloudflare.com/', hint: 'Workers deploys and Pages projects' },
  { label: 'GitHub', href: 'https://github.com/', hint: 'Source, commit history, Actions' },
]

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

/** Something that needs the Keeper: what it is, and the one place to deal with it. */
function Notice({ title, action, onAction, children }) {
  return (
    <div className="flex flex-col gap-4 rounded-md bg-[var(--color-raised)] p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-col gap-1">
        <h3 className="text-lg text-[var(--color-ember)]!">{title}</h3>
        <div className="text-sm">{children}</div>
      </div>
      <button type="button" onClick={onAction} className="btn self-start shrink-0 sm:self-center">{action}</button>
    </div>
  )
}

export default function AdminOverviewTab({ onNavigate }) {
  const { data: stats, isLoading, error: statsError, refetch: refetchStats } = useQuery({
    queryKey: ['admin', 'site-stats'],
    queryFn: fetchSiteStats,
    refetchInterval: 60_000,
  })

  const { data: settings } = useQuery({
    queryKey: ['site-settings'],
    queryFn: fetchSiteSettings,
  })

  // Undefined until loaded, and on error: never warn from a failed read.
  const { data: futureRituals } = useQuery({
    queryKey: ['admin', 'ritual-future-count'],
    queryFn: countFutureScheduled,
    refetchInterval: 60_000,
  })

  const { data: queueTasks } = useQuery({
    queryKey: ['admin', 'keeper-tasks'],
    queryFn: fetchOpenTasks,
    refetchInterval: 60_000,
  })
  const waiting = queueTasks ? openCount(queueTasks) : 0

  return (
    <div className="flex flex-col gap-12">
      {/* Anything currently altering how the site behaves gets surfaced here so
          it can't be silently left on. */}
      <div className="flex flex-col gap-3 empty:hidden">
        {(settings?.maintenance_mode || settings?.registration_open === false || settings?.announcement_active) && (
          <Notice title="Active site overrides" action="Manage in Site settings" onAction={() => onNavigate?.('site')}>
            <ul>
              {settings?.maintenance_mode && <li>Maintenance mode is <strong>on</strong> — visitors see a holding notice.</li>}
              {settings?.registration_open === false && <li>Registration is <strong>closed</strong> — no new signups.</li>}
              {settings?.announcement_active && <li>An announcement banner is live site-wide.</li>}
            </ul>
          </Notice>
        )}

        {waiting > 0 && (
          <Notice title="Work queue" action="Open the work queue" onAction={() => onNavigate?.('queue')}>
            <p>{waiting} {waiting === 1 ? 'task' : 'tasks'} waiting.</p>
          </Notice>
        )}

        {typeof futureRituals === 'number' && futureRituals < 2 && (
          <Notice title="Midnight Ritual queue running dry" action="Review rituals" onAction={() => onNavigate?.('rituals')}>
            <p>
              {futureRituals === 0
                ? 'No Midnight Ritual prompts are scheduled. Add and approve some in the Rituals tab.'
                : 'Only 1 Midnight Ritual prompt is scheduled ahead.'}
            </p>
          </Notice>
        )}
      </div>

      <PulsePanel />

      <div>
        <h3 className="text-xl mb-4">Site stats</h3>
        {isLoading ? (
          <p className="text-[var(--color-ash)] animate-pulse">Reading the ledger…</p>
        ) : statsError || !stats ? ( // no error while offline: the read is only paused
          <div role="alert" className="flex flex-col items-start gap-2">
            <p className="text-sm text-[var(--color-ember)]">Couldn't read the site stats{statsError?.message ? `: ${statsError.message}` : '.'}</p>
            <button type="button" onClick={() => refetchStats()} className="btn">Try again</button>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {STAT_TILES.map((t) => (
              <StatTile
                key={t.key}
                label={t.label}
                value={stats[t.key]}
                tone={t.tone}
                onJump={t.jump ? () => onNavigate?.(t.jump) : undefined}
              />
            ))}
          </div>
        )}
      </div>

      <AdminWritingExport />

      <div>
        <h3 className="text-xl mb-4">Infrastructure</h3>
        <p data-testid="build-stamp" className="mb-4 flex flex-wrap gap-x-6 gap-y-1 text-sm text-[var(--color-ash)]">
          <span>Live build <span className="font-[IBM_Plex_Mono] text-[var(--color-bone)]">{formatBuildStamp(BUILD)}</span></span>
          {BUILD?.branch && BUILD.branch !== 'main' && <span>branch {BUILD.branch}</span>}
          {BUILD?.builtAt && <span className="tabular-nums">built {new Date(BUILD.builtAt).toLocaleString()}</span>}
          {BUILD && !BUILD.ci && <span>local build</span>}
        </p>
        <div className="grid sm:grid-cols-3 gap-3">
          {EXTERNAL_LINKS.map((l) => (
            <a
              key={l.label}
              href={l.href}
              target="_blank"
              rel="noopener noreferrer"
              className="flex flex-col gap-1 rounded-md bg-[var(--color-surface)] p-4 transition-colors hover:bg-[var(--color-raised)]"
            >
              <span className="link self-start text-sm">{l.label}</span>
              <span className="text-xs text-[var(--color-ash)]">{l.hint}</span>
            </a>
          ))}
        </div>
      </div>
    </div>
  )
}
