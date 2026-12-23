import { useState, useMemo, useEffect } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../components/AuthContext'
import { useQuery } from '@tanstack/react-query'
import { withProviders } from '../components/Providers'
import LoadError from '../components/LoadError'
import NameBadges from '../components/NameBadges'
import { authorLabel, isTombstone, TOMBSTONE_TEXT } from '../lib/storyHelpers'
import { fetchActivePrompts, fetchEntryCounts } from '../lib/ritualDraft'
import { splitPresence } from '../lib/presence'
import { getCategoryMeta, categorySidebarLabel } from '../lib/forumCategories'
import { isMod } from '../lib/moderation'

const ROTATING_FALLBACK_PROMPTS = [
  'The astronomer realized the stars were not burning out—something vast was standing between the telescope and the sky.',
  'Every year, the village buries a carved wooden effigy of the oldest resident. This year, the wood bled.',
  'You bought a blank VHS cassette at an estate sale. The footage is from inside your bedroom, filmed last night.',
  'For three weeks, your reflection in the bathroom mirror has been blinking half a second after you do.',
  'The radio emergency broadcast system activated at 3:17 AM. It repeated only three words: Do not look.',
]

// A pill in the phone's row, a plain line in the desktop list. The count sits at the end.
const CATEGORY =
  'flex items-center gap-2.5 min-h-10 whitespace-nowrap px-4 md:px-3 rounded-full md:rounded-md md:w-full md:justify-between cursor-pointer transition-colors ' +
  'bg-[var(--color-surface)] md:bg-transparent text-[var(--color-ash)] hover:text-[var(--color-bone)] ' +
  'aria-pressed:bg-[var(--color-bone)] aria-pressed:text-[var(--color-void)] md:aria-pressed:bg-[var(--color-raised)] md:aria-pressed:text-[var(--color-bone)]'

function timeAgo(dateString) {
  if (!dateString) return ''
  const d = new Date(dateString)
  const now = new Date()
  const diff = (now - d) / 1000
  if (diff < 60) return 'just now'
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  return `${Math.floor(diff / 86400)}d ago`
}

async function fetchCategories() {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('categories')
    .select('*')
    .order('sort_order', { ascending: true })
  if (error) throw error
  return data || []
}

async function fetchThreads() {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('threads')
    .select('*, profiles(handle), ritual_prompts(id, body, goes_live_at)')
    .order('pinned', { ascending: false })
    .order('updated_at', { ascending: false })
  if (error) {
    const fallback = await supabase
      .from('threads')
      .select('*, profiles(handle)')
      .order('pinned', { ascending: false })
      .order('updated_at', { ascending: false })
    if (fallback.error) throw fallback.error
    return fallback.data || []
  }
  return data || []
}

function Forum() {
  const { session, profile } = useAuth()
  const [activeCat, setActiveCat] = useState(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search)
      return params.get('cat') || 'all'
    }
    return 'all'
  })
  const [activePromptId, setActivePromptId] = useState('all')
  const [query, setQuery] = useState('')
  const [onlineUsers, setOnlineUsers] = useState([])

  const { data: categories = [], isLoading: catLoading, error: catError, refetch: refetchCategories } = useQuery({
    queryKey: ['categories'],
    queryFn: fetchCategories,
  })

  const { data: activePrompts = [] } = useQuery({
    queryKey: ['activePrompts'],
    queryFn: () => fetchActivePrompts(5),
  })

  const { data: threads = [], isLoading: threadLoading, error: threadError, refetch: refetchThreads } = useQuery({
    queryKey: ['threads'],
    queryFn: fetchThreads,
  })

  const ritualPromptIds = useMemo(() => {
    const ids = new Set()
    activePrompts.forEach(p => { if (p?.id) ids.add(p.id) })
    threads.forEach(t => { if (t?.category_id === 'rituals' && t?.prompt_id) ids.add(t.prompt_id) })
    return Array.from(ids)
  }, [activePrompts, threads])

  const { data: entryCounts = {} } = useQuery({
    queryKey: ['ritualEntryCounts', ritualPromptIds],
    queryFn: () => fetchEntryCounts(ritualPromptIds),
    enabled: ritualPromptIds.length > 0,
  })

  // Hide the server-rendered crawler directory once the live forum mounts,
  // so human visitors don't see every thread listed twice on the page.
  useEffect(() => {
    if (typeof document === 'undefined') return
    const ssrDir = document.getElementById('forum-ssr-directory')
    if (ssrDir) ssrDir.classList.add('hidden')
    return () => {
      if (ssrDir) ssrDir.classList.remove('hidden')
    }
  }, [])

  // Keyed on the user id and handle, not the session/profile objects:
  // AuthContext replaces those on every token refresh, and rebuilding the
  // channel each time froze presence.
  const userId = session?.user?.id
  const handle = profile?.handle
  useEffect(() => {
    if (!supabase) return
    const presenceKey = userId || 'anonymous-' + Math.random().toString(36).substr(2, 9)
    const channel = supabase.channel('global:lobby', {
      config: { presence: { key: presenceKey } },
    })

    channel.on('presence', { event: 'sync' }, () => {
      const state = channel.presenceState()
      const users = []
      Object.keys(state).forEach((key) => {
        const presences = state[key]
        if (presences && presences.length > 0) {
          const p = presences[0]
          users.push({
            id: key,
            handle: p.handle || 'Guest',
            onlineAt: p.online_at,
          })
        }
      })
      setOnlineUsers(users)
    })

    channel.subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        await channel.track({
          handle: handle || (userId ? 'Summoning...' : 'Guest'),
          online_at: new Date().toISOString(),
        })
      }
    })

    // removeChannel, not unsubscribe: a still-leaving channel left in the
    // client is handed back by the next supabase.channel() for the same topic.
    return () => { supabase.removeChannel(channel) }
  }, [userId, handle])

  const loading = catLoading || threadLoading
  const error = catError || threadError || null

  const allCategories = useMemo(() => {
    const list = [...categories]
    if (!list.some(c => c.id === 'rituals')) {
      list.unshift({
        id: 'rituals',
        name: 'Midnight Rituals · Prompts',
        description: 'Five weekly rotating prompts and user story submissions for critique.',
        sort_order: 0,
      })
    }
    return list.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
  }, [categories])

  const catLabels = useMemo(() => {
    return allCategories.reduce((acc, c) => {
      acc[c.id] = getCategoryMeta(c).badgeLabel
      return acc
    }, {})
  }, [allCategories])

  const hasEntryCounts = Object.keys(entryCounts).length > 0
  const promptEntryCount = (promptId) => {
    if (promptId && entryCounts[promptId] !== undefined) return entryCounts[promptId]
    return threads.filter(t => t.category_id === 'rituals' && (promptId ? t.prompt_id === promptId : false)).length
  }
  const totalRitualCount = useMemo(() => {
    if (hasEntryCounts) {
      return Object.values(entryCounts).reduce((sum, n) => sum + (Number(n) || 0), 0)
    }
    return threads.filter(t => t.category_id === 'rituals').length
  }, [hasEntryCounts, entryCounts, threads])

  const activeCategoryObj = useMemo(
    () => allCategories.find(c => c.id === activeCat) || (activeCat !== 'all' ? { id: activeCat } : null),
    [allCategories, activeCat]
  )
  const activeCategoryMeta = useMemo(
    () => (activeCategoryObj ? getCategoryMeta(activeCategoryObj) : null),
    [activeCategoryObj]
  )
  const canPostInActiveCat = !activeCategoryMeta?.staffOnly || isMod(profile)
  const newThreadHref = activeCat !== 'all' && activeCat !== 'rituals' && canPostInActiveCat
    ? `/forum/new/?cat=${encodeURIComponent(activeCat)}`
    : '/forum/new/'

  const promptSubcategories = useMemo(() => {
    return Array.from({ length: 5 }, (_, i) => {
      const p = activePrompts[i]
      return {
        index: i,
        id: p?.id || `prompt-${i}`,
        promptId: p?.id || null,
        slotLabel: i === 0 ? 'Prompt 1, this week' : `Prompt ${i + 1}, week ${i + 1} of 5`,
        shortLabel: `Prompt ${i + 1}`,
        body: p?.body || ROTATING_FALLBACK_PROMPTS[i],
        goes_live_at: p?.goes_live_at,
      }
    })
  }, [activePrompts])

  // Ritual threads live in their own category, not in the general list.
  const generalThreads = useMemo(() => threads.filter(t => t.category_id !== 'rituals'), [threads])
  const { writers: writersOnline, readers: readersOnline } = splitPresence(onlineUsers)

  const visible = useMemo(() => {
    let base = activeCat === 'all' ? generalThreads : threads.filter(t => t.category_id === activeCat)
    if (activeCat === 'rituals' && activePromptId !== 'all') {
      const selectedSub = promptSubcategories.find(s => s.id === activePromptId)
      base = base.filter(t => {
        if (selectedSub?.promptId && t.prompt_id) {
          return t.prompt_id === selectedSub.promptId
        }
        return t.prompt_id === activePromptId || t.title.toLowerCase().includes(`prompt ${selectedSub ? selectedSub.index + 1 : ''}`.toLowerCase())
      })
    }
    if (!query.trim()) return base
    const q = query.toLowerCase()
    return base.filter(t => {
      const by = t.profiles?.handle || ''
      return t.title.toLowerCase().includes(q) ||
        by.toLowerCase().includes(q) ||
        (catLabels[t.category_id] || '').toLowerCase().includes(q)
    })
  }, [activeCat, activePromptId, query, threads, generalThreads, catLabels, promptSubcategories])

  if (loading) return (
    <div className="max-w-3xl" aria-busy="true">
      <p className="text-[var(--color-ash)] mb-6">Loading the Forum…</p>
      {[1, 2, 3, 4].map(i => (
        <div key={i} className="animate-pulse border-t border-[var(--color-line)] py-6 flex flex-col gap-3">
          <div className="w-3/4 h-6 bg-[var(--color-raised)] rounded" />
          <div className="w-1/3 h-4 bg-[var(--color-surface)] rounded" />
        </div>
      ))}
    </div>
  )
  if (error) return (
    <LoadError
      title="The Forum didn't load"
      message="We couldn't load the threads just now. Check your connection, then try again."
      error={error}
      onRetry={() => { refetchCategories(); refetchThreads() }}
    />
  )

  const selectedPrompt = promptSubcategories.find(s => s.id === activePromptId)

  return (
    <div className="forum-grid grid grid-cols-1 md:grid-cols-[13.5rem_minmax(0,1fr)] md:grid-rows-[auto_1fr] gap-x-14 gap-y-10">
      {/* Categories: a list beside the threads, a row to swipe on a phone. */}
      <ul
        aria-label="Categories"
        className="flex md:flex-col gap-2 md:gap-0.5 -mx-6 px-6 py-1 md:mx-0 md:-ml-3 md:p-0 overflow-x-auto md:overflow-visible [scrollbar-width:none]"
      >
        {/* Not "All threads": Ritual threads are left out on purpose (generalThreads) and live in their own room. */}
        <li
          className="shrink-0"
          onClick={() => {
            setActiveCat('all')
            setActivePromptId('all')
          }}
        >
          <button type="button" aria-pressed={activeCat === 'all'} className={CATEGORY}>
            <span>All discussion</span>
            <span>{generalThreads.length}</span>
          </button>
        </li>
        {allCategories.map(c => {
          const count = c.id === 'rituals'
            ? totalRitualCount
            : threads.filter(t => t.category_id === c.id).length
          return (
            <li
              key={c.id}
              className="shrink-0"
              onClick={() => {
                setActiveCat(c.id)
                setActivePromptId('all')
              }}
            >
              <button type="button" aria-pressed={c.id === activeCat} className={CATEGORY}>
                <span>{categorySidebarLabel(c)}</span>
                <span>{count.toLocaleString()}</span>
              </button>
            </li>
          )
        })}
      </ul>

      <div className="min-w-0 md:col-start-2 md:row-start-1 md:row-span-2">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 mb-12 empty:hidden">
          {threads.length > 0 && (
            <input
              placeholder="Search threads, authors, tags…"
              value={query}
              onChange={e => setQuery(e.target.value)}
              aria-label="Search forum threads"
              className="field flex-1 min-w-0"
            />
          )}
          {session && canPostInActiveCat ? (
            <a href={newThreadHref} className="btn btn-primary shrink-0 self-start sm:self-auto">New thread</a>
          ) : null}
        </div>

        <div className="mb-8">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-4xl sm:text-5xl">{activeCategoryMeta ? activeCategoryMeta.badgeLabel : 'All discussion'}</h2>
            <span className="shrink-0 text-[var(--color-ash)]">{visible.length} {visible.length === 1 ? 'thread' : 'threads'}</span>
          </div>

          {activeCat === 'rituals' && (
            <>
              <p className="mt-4 max-w-2xl text-[var(--color-ash)]">
                Five weekly rotating prompts live here for 5 weeks. Select a prompt to filter submissions, or read and critique community pieces below.
              </p>
              <div className="flex flex-wrap gap-2 mt-6" role="group" aria-label="Prompts">
                <button type="button" onClick={() => setActivePromptId('all')} aria-pressed={activePromptId === 'all'} className="chip">
                  All prompts
                  <span className="ml-2 font-semibold">{totalRitualCount}</span>
                </button>
                {promptSubcategories.map((sub) => {
                  const count = promptEntryCount(sub.promptId)
                  return (
                    <button key={sub.id} type="button" onClick={() => setActivePromptId(sub.id)} aria-pressed={activePromptId === sub.id} className="chip">
                      {sub.shortLabel}
                      {count > 0 && <span className="ml-2 font-semibold">{count}</span>}
                    </button>
                  )
                })}
              </div>
              {selectedPrompt && (
                <div className="mt-10">
                  <p className="flex flex-wrap gap-x-5 text-[var(--color-ash)]">
                    <span>{selectedPrompt.slotLabel}</span>
                    <span>{promptEntryCount(selectedPrompt.promptId)} {promptEntryCount(selectedPrompt.promptId) === 1 ? 'submission' : 'submissions'}, critiques open</span>
                  </p>
                  <blockquote className="text-2xl lg:text-[1.75rem] italic leading-[1.4] max-w-[38ch] mt-3 mb-6">
                    &ldquo;{selectedPrompt.body}&rdquo;
                  </blockquote>
                  <a href={selectedPrompt.promptId ? `/?prompt=${encodeURIComponent(selectedPrompt.promptId)}#midnight-ritual` : `/#midnight-ritual`} className="btn">
                    Write to this prompt
                  </a>
                </div>
              )}
            </>
          )}

          {activeCat !== 'all' && activeCat !== 'rituals' && activeCategoryMeta?.mission && (
            <div className="mt-4 max-w-2xl" data-testid="category-purpose-banner">
              <p>{activeCategoryMeta.mission}</p>
              {activeCategoryMeta.starterPrompt && (
                <p className="mt-2 text-[var(--color-ash)]">{activeCategoryMeta.starterPrompt}</p>
              )}
            </div>
          )}
        </div>

        {visible.length === 0 && (
          <div className="border-t border-[var(--color-line)] pt-8">
            <p className="text-xl mb-6">Nothing here yet.</p>
            {session ? (
              canPostInActiveCat ? (
                <a href={activeCat === 'rituals' ? '/#midnight-ritual' : newThreadHref} className="btn">
                  {activeCat === 'rituals' ? 'Write the first entry' : 'Start the first thread'}
                </a>
              ) : (
                <p className="text-[var(--color-ash)]">Official dispatches from the Keeper appear here</p>
              )
            ) : (
              <p className="text-[var(--color-ash)]">Sign in to post</p>
            )}
          </div>
        )}

        <ul>
          {visible.map((t) => {
            const isRitual = t.category_id === 'rituals'
            const ritualEntries = isRitual && t.prompt_id && entryCounts[t.prompt_id] !== undefined
              ? entryCounts[t.prompt_id]
              : null
            const rowCount = ritualEntries !== null ? ritualEntries : (t.replies_count || 0)
            const rowUnit = ritualEntries !== null
              ? (rowCount === 1 ? 'entry' : 'entries')
              : (rowCount === 1 ? 'reply' : 'replies')
            return (
              <li key={t.id} className="border-t border-[var(--color-line)]">
                <a href={`/forum/thread/${t.id}/`} className="group grid sm:grid-cols-[minmax(0,1fr)_5rem] gap-x-8 gap-y-1 py-6">
                  <div className="min-w-0">
                    <h3 className="text-[1.375rem] sm:text-2xl leading-snug text-pretty break-words group-hover:text-[var(--color-ember)] transition-colors">
                      {isTombstone(t) ? TOMBSTONE_TEXT : t.title}
                    </h3>
                    <p className="mt-2 flex flex-wrap gap-x-5 text-[var(--color-ash)]">
                      {t.pinned && <span className="text-[var(--color-ember)]">Pinned</span>}
                      {/* The site opens Ritual threads, so they have no author to name. */}
                      {!(isRitual && !t.profiles) && <span className="text-[var(--color-bone)]">{authorLabel(t.profiles)} <NameBadges userId={t.author_id} compact /></span>}
                      {activeCat === 'all' && <span>{catLabels[t.category_id] || getCategoryMeta(t.category_id).badgeLabel}</span>}
                      <span>{timeAgo(t.updated_at)}</span>
                    </p>
                  </div>
                  <p className={`flex sm:flex-col sm:items-end items-baseline gap-x-1.5 sm:pt-0.5 ${rowCount === 0 ? 'text-[var(--color-upside)]' : 'text-[var(--color-ash)]'}`}>
                    <span className={`sm:text-2xl sm:leading-snug tabular-nums ${rowCount === 0 ? '' : 'text-[var(--color-bone)]'}`}>{rowCount}</span>
                    <span>{rowUnit}</span>
                  </p>
                </a>
              </li>
            )
          })}
        </ul>
      </div>

      <aside className="flex flex-col gap-8 text-sm">
        <div>
          <h3 className="text-lg mb-1">House rules</h3>
          <p className="text-[var(--color-ash)]">
            Read before posting. Critique is a gift; cruelty is not. Spoilers warned. No promo without a story attached.
          </p>
        </div>
        <div>
          <h3 className="text-lg mb-1">Writers online ({writersOnline.length})</h3>
          {writersOnline.length === 0 ? (
            <p className="text-[var(--color-ash)]">No one else is here right now.</p>
          ) : (
            <ul className="flex flex-wrap gap-x-4 text-[var(--color-upside)]">
              {/* No badges here: presence is each browser's own claim about who it is. */}
              {writersOnline.map((u) => <li key={u.id}>@{u.handle}</li>)}
            </ul>
          )}
          {readersOnline > 0 && <p className="mt-1 text-[var(--color-ash)]">+ {readersOnline} reading</p>}
        </div>
      </aside>
    </div>
  )
}

export default withProviders(Forum)
