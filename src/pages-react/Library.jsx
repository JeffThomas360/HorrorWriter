import { useState, useMemo } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../components/AuthContext'
import { useQuery } from '@tanstack/react-query'
import { withProviders } from '../components/Providers'
import BookCover from '../components/BookCover'
import { shelfPlates } from '../lib/coverArt'
import LoadError from '../components/LoadError'
import SealedLetter from '../components/SealedLetter'
import { filterOneExamplePerGroup } from '../lib/storyHelpers'
import { readMinutes } from '../lib/readMinutes'
import { seriesPath } from '../lib/urls'
import { openSignin } from '../lib/openSignin'

function Library() {
  const { session } = useAuth()
  const [feedMode, setFeedMode] = useState('all')
  const [shelfFilter, setShelfFilter] = useState('all') // 'all' | 'needs-critique' | 'quick' | 'series'
  const [groupSeries, setGroupSeries] = useState(false)

  const { data: books = [], isLoading: loading, error: queryError, refetch } = useQuery({
    queryKey: ['books', feedMode, session?.user?.id],
    queryFn: async () => {
      if (!supabase) return []
      
      let query = supabase
        .from('books')
        .select('*, profiles(handle), series_books(sort_order, series(id, title))')
        .eq('removed_by_author', false)
        .is('archive_author', null)
        .order('created_at', { ascending: false })

      if (feedMode === 'following' && session) {
        const { data: follows } = await supabase
          .from('user_follows')
          .select('following_id')
          .eq('follower_id', session.user.id)
        
        const authorIds = follows?.map(f => f.following_id) || []
        if (authorIds.length === 0) return [] // Following nobody
        
        query = query.in('author_id', authorIds)
      }

      const { data, error } = await query
      if (error) throw error
      return filterOneExamplePerGroup(data || [])
    }
  })

  // The public-domain classics: their own shelf, shown in every feed mode.
  const { data: archives = [] } = useQuery({
    queryKey: ['archive_books'],
    queryFn: async () => {
      if (!supabase) return []
      const { data, error } = await supabase
        .from('books')
        .select('*')
        .not('archive_author', 'is', null)
        .order('created_at', { ascending: true })
      if (error) throw error
      return data || []
    }
  })

  const error = queryError || null

  // Count how many parts each series has on the shelf so series links can show total volumes.
  const seriesPartCounts = useMemo(() => {
    const counts = {}
    for (const b of books) {
      const sId = b?.series_books?.[0]?.series?.id
      if (sId) counts[sId] = (counts[sId] || 0) + 1
    }
    return counts
  }, [books])

  const hasMultiPartSeries = useMemo(
    () => Object.values(seriesPartCounts).some((n) => n > 1),
    [seriesPartCounts]
  )

  const filteredBooks = useMemo(() => {
    let list = books
    if (shelfFilter === 'needs-critique') {
      list = list.filter((b) => (b.comments_count || 0) === 0)
    } else if (shelfFilter === 'quick') {
      list = list.filter((b) => {
        const m = readMinutes(b.content)
        return m !== null && m <= 10
      })
    } else if (shelfFilter === 'series') {
      list = list.filter((b) => Boolean(b?.series_books?.[0]?.series?.id))
    }

    if (groupSeries || shelfFilter === 'series') {
      // When grouping series, keep only the first volume (lowest sort_order) per series
      const seenSeries = new Set()
      const sortedForSeries = [...list].sort((a, b) => {
        const sa = a?.series_books?.[0]?.sort_order ?? 0
        const sb = b?.series_books?.[0]?.sort_order ?? 0
        return sa - sb
      })
      const leadIds = new Set()
      for (const b of sortedForSeries) {
        const sId = b?.series_books?.[0]?.series?.id
        if (sId) {
          if (!seenSeries.has(sId)) {
            seenSeries.add(sId)
            leadIds.add(b.id)
          }
        } else {
          leadIds.add(b.id)
        }
      }
      if (groupSeries) {
        list = list.filter((b) => leadIds.has(b.id))
      }
    }

    return list
  }, [books, shelfFilter, groupSeries])

  // Each shelf's engravings, so no book shares one with its neighbours.
  const plates = shelfPlates(filteredBooks)
  const classicPlates = shelfPlates(archives)

  return (
    <div>
      {/* Filters are for everyone; publishing is for members. */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-12">
        <div className="flex flex-wrap gap-2" role="toolbar" aria-label="Filter stories">
          <button type="button" className="chip" aria-pressed={feedMode === 'all' && shelfFilter === 'all'} onClick={() => { setFeedMode('all'); setShelfFilter('all') }}>
            All stories
          </button>
          <button type="button" className="chip" aria-pressed={shelfFilter === 'needs-critique'} onClick={() => setShelfFilter(shelfFilter === 'needs-critique' ? 'all' : 'needs-critique')}>
            Needs a first reader
          </button>
          <button type="button" className="chip" aria-pressed={shelfFilter === 'quick'} onClick={() => setShelfFilter(shelfFilter === 'quick' ? 'all' : 'quick')}>
            Under 10 minutes
          </button>
          <button type="button" className="chip" aria-pressed={shelfFilter === 'series'} onClick={() => setShelfFilter(shelfFilter === 'series' ? 'all' : 'series')}>
            Series
          </button>
          {session && (
            <button type="button" className="chip" aria-pressed={feedMode === 'following'} onClick={() => setFeedMode(feedMode === 'following' ? 'all' : 'following')}>
              Writers I follow
            </button>
          )}
          {hasMultiPartSeries && (
            <button type="button" className="chip" aria-pressed={groupSeries} onClick={() => setGroupSeries((g) => !g)}>
              One book per series
            </button>
          )}
        </div>
        {session ? (
          <div className="flex items-center gap-3">
            <a href="/my-stories/" className="btn">My stories</a>
            <a href="/library/publish/" className="btn btn-primary">Publish a story</a>
          </div>
        ) : (
          <button type="button" className="btn" onClick={() => openSignin()}>Sign in to publish</button>
        )}
      </div>

      {loading && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-5 gap-y-12 sm:gap-x-8" aria-busy="true">
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="animate-pulse flex flex-col gap-4">
              <div className="w-full aspect-[2/3] bg-[var(--color-raised)] rounded-[4px]" />
              <div className="w-3/4 h-5 bg-[var(--color-raised)] rounded" />
            </div>
          ))}
        </div>
      )}

      {error && (
        <div className="mb-8">
          <LoadError
            title="The shelves are dark"
            message="We couldn't load the stories just now. Check your connection, then try again."
            error={error}
            onRetry={() => refetch()}
          />
        </div>
      )}

      {!loading && !error && books.length === 0 && (
        <div className="mb-16">
          <h2 className="text-4xl mb-3">The shelf is empty</h2>
          <p className="mb-6">Be the first to publish a story here.</p>
          {session && <a href="/library/publish/" className="btn btn-primary">Publish the first story</a>}
        </div>
      )}

      {!loading && !error && books.length > 0 && (
        <section className="mb-24">
          <div className="flex items-baseline justify-between gap-4 mb-8">
            <h2 className="text-4xl sm:text-5xl">Member stories</h2>
            <span className="text-[var(--color-ash)]">{filteredBooks.length} {filteredBooks.length === 1 ? 'story' : 'stories'}</span>
          </div>
          {filteredBooks.length === 0 ? (
            <div>
              <p className="mb-4">No stories match this filter right now.</p>
              <button type="button" onClick={() => { setShelfFilter('all'); setGroupSeries(false) }} className="btn">
                Show all stories
              </button>
            </div>
          ) : (
            /* Two-up on phones: one-up made every book about a full screen tall. */
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-5 gap-y-12 sm:gap-x-8">
              {filteredBooks.map((b, i) => {
                const seriesObj = b?.series_books?.[0]?.series
                const totalInSeries = seriesObj?.id ? (seriesPartCounts[seriesObj.id] || 1) : 0
                return (
                  <div key={b.id} className="flex flex-col gap-2">
                    <BookCover story={b} plate={plates[i]} />
                    {seriesObj?.id && (
                      <a href={seriesPath(seriesObj.id)} className="link text-xs" title={`View all parts in ${seriesObj.title}`}>
                        {totalInSeries > 1 ? `See all ${totalInSeries} parts` : 'See the series'}
                      </a>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* Public-domain classics, kept apart from member work and labelled as such. */}
      {!loading && !error && (
        <section>
          <h2 className="text-4xl sm:text-5xl mb-3">The classics</h2>
          <p className="text-[var(--color-ash)] max-w-xl mb-8">
            These public-domain classics are not member submissions. Read them in full, and critique them like any other story.
          </p>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-5 gap-y-12 sm:gap-x-8">
            {archives.map((story, i) => (
              <BookCover key={story.id} story={story} plate={classicPlates[i]} />
            ))}
          </div>

          <SealedLetter />
        </section>
      )}
    </div>
  )
}

export default withProviders(Library)
