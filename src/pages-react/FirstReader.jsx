import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../components/AuthContext'
import { withProviders } from '../components/Providers'
import LoadError from '../components/LoadError'
import NameBadges from '../components/NameBadges'
import { fetchWaiting } from '../lib/firstReader'

function waitedFor(days) {
  if (days <= 0) return 'posted today'
  if (days === 1) return 'waiting 1 day'
  return `waiting ${days} days`
}

/**
 * Public work nobody has answered yet. The server renders the list (so it
 * works without JS and is never stale); once the visitor's session is known
 * the list is re-read *as them*, so RLS drops anyone they've blocked, and
 * their own posts are left out — this page is for reading other people.
 */
function FirstReader({ initialItems = null }) {
  const { user, isLoading: authLoading } = useAuth()
  const userId = user?.id ?? null

  const { data: items, isLoading, error, refetch } = useQuery({
    queryKey: ['first-reader', userId],
    queryFn: () => fetchWaiting({ excludeAuthor: userId }),
    enabled: !authLoading,
    // The server's list stands in until the visitor's own read arrives.
    initialData: !userId && initialItems ? initialItems : undefined,
    placeholderData: (prev) => prev ?? initialItems ?? undefined,
  })

  const list = items ?? initialItems

  if (!list && (isLoading || authLoading)) {
    return <p className="text-[var(--color-ash)]">Loading…</p>
  }
  if (!list && error) {
    return (
      <LoadError
        title="The list didn't load"
        message="We couldn't find what's waiting just now. Check your connection, then try again."
        error={error}
        onRetry={() => refetch()}
      />
    )
  }

  if (list.length === 0) {
    return (
      <div>
        <h2 className="text-4xl sm:text-5xl mb-4">Everyone has a reader tonight.</h2>
        <p className="mb-7 text-lg text-[var(--color-ash)]">Nothing posted in the last 30 days is waiting for a reply.</p>
        <a href="/forum/" className="btn">Browse the Forum</a>
      </div>
    )
  }

  return (
    <ul aria-label="Work waiting for a first reader">
      {list.map((w) => (
        <li key={w.href} className="border-t border-[var(--color-line)] first:border-t-0">
          <a href={w.href} className="group block py-6">
            <span className="block text-[1.375rem] sm:text-2xl font-semibold leading-snug text-pretty break-words group-hover:text-[var(--color-ember)] transition-colors">{w.title}</span>
            <span className="mt-2 flex flex-wrap gap-x-5 text-[var(--color-ash)]">
              <span className="text-[var(--color-bone)]">{w.handle ? `by @${w.handle}` : 'by a member'} <NameBadges userId={w.author_id} compact /></span>
              <span>{w.kind.charAt(0).toUpperCase() + w.kind.slice(1)}</span>
              <span className="text-[var(--color-upside)]">{waitedFor(w.days)}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}

export default withProviders(FirstReader)
