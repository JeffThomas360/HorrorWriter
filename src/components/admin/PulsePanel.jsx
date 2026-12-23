import { useQuery } from '@tanstack/react-query'
import { fetchPulse } from '../../lib/pulse'

const TILES = [
  { key: 'newMembers', label: 'New members' },
  { key: 'firstTimePosters', label: 'First-time posters' },
  { key: 'ritualEntries', label: 'Ritual entries' },
  { key: 'critiques', label: 'Replies & critiques' },
]

function daysAgo(t) {
  const d = Math.floor((Date.now() - new Date(t).getTime()) / (24 * 60 * 60 * 1000))
  return d <= 0 ? 'today' : d === 1 ? '1 day ago' : `${d} days ago`
}

function Trend({ now, before }) {
  if (now === before) return <span className="text-[var(--color-ash)]">same as last week</span>
  const up = now > before
  return (
    <span className={up ? 'text-[var(--color-upside)]' : 'text-[var(--color-ash)]'}>
      {up ? '▲' : '▼'} {Math.abs(now - before)} vs last week ({before})
    </span>
  )
}

function Section({ title, hint, children }) {
  return (
    <div className="flex flex-col gap-3 rounded-md bg-[var(--color-surface)] p-5">
      <div>
        <h4 className="text-lg">{title}</h4>
        {hint && <p className="mt-0.5 text-xs text-[var(--color-ash)]">{hint}</p>}
      </div>
      {children}
    </div>
  )
}

/**
 * This week at a glance, for the Keeper. Counts and two short "could use a
 * welcome" lists — nothing about what any one member reads or how long they
 * stay. See src/lib/pulse.js.
 */
export default function PulsePanel() {
  const { data: pulse, isLoading, error, refetch } = useQuery({
    queryKey: ['admin', 'pulse'],
    queryFn: () => fetchPulse(),
    refetchInterval: 5 * 60_000,
  })

  return (
    <div>
      <h3 className="text-xl mb-4">Pulse <span className="ml-2 text-sm font-normal text-[var(--color-ash)]">last 7 days</span></h3>
      {isLoading ? (
        <p className="text-[var(--color-ash)] animate-pulse">Taking the pulse…</p>
      ) : error || !pulse ? ( // no error while offline: the read is only paused
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-sm text-[var(--color-ember)]">Couldn't read the pulse{error?.message ? `: ${error.message}` : '.'}</p>
          <button type="button" onClick={() => refetch()} className="btn">Try again</button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {TILES.map((t) => (
              <div key={t.key} data-testid={`pulse-${t.key}`} className="flex flex-col items-start gap-2 rounded-md bg-[var(--color-surface)] p-4">
                <span className="text-sm text-[var(--color-ash)]">{t.label}</span>
                <span className="text-4xl font-semibold leading-none tabular-nums">{pulse[t.key].this}</span>
                <span className="text-xs tabular-nums"><Trend now={pulse[t.key].this} before={pulse[t.key].last} /></span>
              </div>
            ))}
          </div>

          <div className="grid items-start sm:grid-cols-2 gap-3">
            <Section title={`Tickets waiting on you (${pulse.waitingTickets.length})`} hint="The member has the last word. Longest wait first.">
              {pulse.waitingTickets.length === 0 ? (
                <p className="text-sm text-[var(--color-ash)]">No one is waiting on you.</p>
              ) : (
                <p data-testid="pulse-tickets" className="text-sm">
                  Oldest has waited since {daysAgo(pulse.waitingTickets[0].since)}.{' '}
                  <a href="/admin/?tab=queue" className="link">Open the work queue</a>
                </p>
              )}
            </Section>

            <Section title={`Site errors (${pulse.siteErrors.this})`} hint="Errors members' browsers reported this week. A fix ships; the count should fall.">
              <span className="text-xs tabular-nums"><Trend now={pulse.siteErrors.this} before={pulse.siteErrors.last} /></span>
              {pulse.topErrors.length === 0 ? (
                <p className="text-sm text-[var(--color-ash)]">Nothing reported this week.</p>
              ) : (
                <ul className="divide-y divide-[var(--color-line)]">
                  {pulse.topErrors.map((e) => (
                    <li key={e.message} className="py-2 text-sm">
                      <span className="block break-words">{e.count}× {e.message}</span>
                      <span className="text-xs text-[var(--color-ash)]">last {daysAgo(e.last)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-sm">
                <a href="/admin/?tab=errors" className="link">Open Site Errors</a>
              </p>
            </Section>
          </div>

          {pulse.firstTimersThisWeek.length > 0 && (
            <p className="text-sm">
              Posted for the first time this week:{' '}
              {pulse.firstTimersThisWeek.map((h, i) => (
                <span key={h}>{i > 0 && ', '}<a className="link" href={`/u/${encodeURIComponent(h)}/`}>@{h}</a></span>
              ))}
            </p>
          )}

          <div className="grid items-start sm:grid-cols-2 gap-3">
            <Section title={`Waiting for a reply (${pulse.waiting.length})`} hint="Posted 2–30 days ago and nobody has answered yet. Longest wait first.">
              {pulse.waiting.length === 0 ? (
                <p className="text-sm text-[var(--color-ash)]">Everyone has heard back.</p>
              ) : (
                <ul className="divide-y divide-[var(--color-line)]">
                  {pulse.waiting.slice(0, 10).map((w) => (
                    <li key={w.href} className="py-2 text-sm">
                      <a href={w.href} className="link">{w.title}</a>
                      <span className="flex flex-wrap gap-x-4 text-xs text-[var(--color-ash)]">
                        <span>{w.kind}{w.handle ? ` by @${w.handle}` : ''}</span>
                        <span>{daysAgo(w.created_at)}</span>
                      </span>
                    </li>
                  ))}
                  {pulse.waiting.length > 10 && <li className="py-2 text-xs text-[var(--color-ash)]">and {pulse.waiting.length - 10} more</li>}
                </ul>
              )}
            </Section>

            <Section title={`New and not yet posted (${pulse.quietNewcomers.length})`} hint="Joined in the last two weeks. A hello can help; no need to chase.">
              {pulse.quietNewcomers.length === 0 ? (
                <p className="text-sm text-[var(--color-ash)]">No one waiting in the wings.</p>
              ) : (
                <ul className="divide-y divide-[var(--color-line)]">
                  {pulse.quietNewcomers.slice(0, 10).map((m) => (
                    <li key={m.handle} className="flex flex-wrap items-baseline gap-x-4 py-2 text-sm">
                      <a href={m.href} className="link">@{m.handle}</a>
                      <span className="text-xs text-[var(--color-ash)]">joined {daysAgo(m.created_at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
        </div>
      )}
    </div>
  )
}
