import { useState, useEffect } from 'react'
import { supabase } from '../supabaseClient'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../components/AuthContext'
import ReportModal from '../components/ReportModal'
import CommunityGuidelines from '../components/CommunityGuidelines'
import BlockButton from '../components/BlockButton'
import FollowButton from '../components/FollowButton'
import AppealButton from '../components/AppealButton'
import CritiqueSignalBadge from '../components/CritiqueSignalBadge'
import { withProviders } from '../components/Providers'
import InlineModControls from '../components/mod/InlineModControls'
import TextEditor from '../components/LazyTextEditor'
import StoryMarkdown, { dropCapClass } from '../components/StoryMarkdown'
import QuoteSelection from '../components/QuoteSelection'
import KindleReader, { useKindlePrefs } from '../components/KindleReader'
import ShareBar from '../components/ShareBar'
import LoadError from '../components/LoadError'
import { isMissingRow } from '../lib/loadFailure'
import { fetchStorySeriesContext } from '../lib/series'
import SeriesContextBar from '../components/SeriesContextBar'
import SeriesSidebar from '../components/SeriesSidebar'
import TitlePage from '../components/TitlePage'
import { readMinutes } from '../lib/readMinutes'
import NameBadges from '../components/NameBadges'
import { isStoryOwner, copyrightNotice, authorLabel, isTombstone, TOMBSTONE_TEXT, isArchive, storyAuthorLabel, storyKeyColumn, storyUrlKey } from '../lib/storyHelpers'
import { storyPath } from '../lib/urls'
import CritiqueGuide from '../components/CritiqueGuide'
import { firstCritiqueErrorText } from '../lib/critiqueRules'
import { noteStep } from '../lib/steps'
import { clearDraft, draftText, keepDraft } from '../lib/draftAutosave'
import { addQuote, goToBox } from '../lib/critiqueBox'

const QUIET_BTN = 'min-h-10 rounded-full px-3 text-[var(--color-ash)] hover:text-[var(--color-ember)] cursor-pointer disabled:opacity-50'

const CRITIQUE_FOCUS_LABELS = {
  hook: 'First 250 Words / Hook',
  atmosphere: 'Atmosphere & Dread',
  pacing: 'Pacing & Plot Twist',
  proofreading: 'Proofreading & Polish',
  readonly: 'Read Only / General Feedback',
}

function initials(handle) {
  if (!handle) return '??'
  return handle.split('-').map(w => w[0].toUpperCase()).slice(0, 2).join('')
}

function timeAgo(dateString) {
  if (!dateString) return ''
  const d = new Date(dateString)
  const now = new Date()
  const diff = (now - d) / 1000
  if (diff < 60) return 'just now'
  if (diff < 3600) return `${Math.floor(diff / 60)}m`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`
  return `${Math.floor(diff / 86400)}d`
}

function readingTime(text) {
  const mins = readMinutes(text)
  if (mins == null) return null
  return `${mins} min read`
}

function ReadStory({ id, initialBook }) {
  const { session } = useAuth()
  const queryClient = useQueryClient()

  const [commentContent, setCommentContent] = useState('')
  // An unfinished critique stays on this device, under its writer's name, until it is posted.
  const userId = session?.user?.id
  const draftKey = userId && `critique_${userId}_${id}`
  useEffect(() => setCommentContent((now) => now || draftText(draftKey)), [draftKey])
  const [commentError, setCommentError] = useState(null)
  const [editingCommentId, setEditingCommentId] = useState(null)
  const [editingCommentText, setEditingCommentText] = useState('')
  const [reportTarget, setReportTarget] = useState(null)
  const [seriesContext, setSeriesContext] = useState(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [isMobile, setIsMobile] = useState(false)
  const kindle = useKindlePrefs()
  const [isKindleMode, setIsKindleMode] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function loadSeriesContext() {
      // Classics are addressed by slug and belong to no series.
      if (storyKeyColumn(id) !== 'id') return
      try {
        const context = await fetchStorySeriesContext(id)
        if (cancelled) return
        setSeriesContext(context)
        if (context) window.__seriesContext = context
      } catch {
        // Story simply renders without series chrome
      }
    }
    loadSeriesContext()
    return () => { cancelled = true }
  }, [id])

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 1024)
    handleResize()
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  const { data: book, isLoading: loading, error: queryError, refetch } = useQuery({
    queryKey: ['book', id],
    queryFn: async () => {
      if (!supabase) return null
      const { data, error } = await supabase
        .from('books')
        .select('*, profiles(handle)')
        .eq(storyKeyColumn(id), id)
        .single()
      if (error) throw error
      return data
    },
    // Server-rendered first paint so the story text is in the HTML (SEO).
    initialData: initialBook ?? undefined,
  })

  const { data: comments = [], isLoading: commentsLoading } = useQuery({
    // Keyed on the row's uuid: a classic's URL key is its slug, which
    // book_comments.book_id (a uuid) can't match.
    queryKey: ['book_comments', book?.id],
    enabled: Boolean(book?.id),
    queryFn: async () => {
      if (!supabase) return []
      const { data, error } = await supabase
        .from('book_comments')
        .select('*, profiles(handle)')
        .eq('book_id', book.id)
        .order('created_at', { ascending: true })
      if (error) throw error
      return data || []
    }
  })

  const commentMutation = useMutation({
    mutationFn: async (content) => {
      const { data, error } = await supabase
        .from('book_comments')
        .insert({
          book_id: book.id,
          author_id: session.user.id,
          content: content.trim()
        })
        .select('*, profiles(handle)')
        .single()
      if (error) throw error
      return data
    },
    onSuccess: (newComment) => {
      clearDraft(draftKey)
      setCommentContent('')
      queryClient.invalidateQueries({ queryKey: ['book_comments', book?.id] })
      queryClient.invalidateQueries({ queryKey: ['book', id] })
      queryClient.invalidateQueries({ queryKey: ['books'] })
      if (newComment?.id) {
        supabase.functions.invoke('moderate-content', {
          body: { targetType: 'critique', targetId: newComment.id },
        }).catch(console.error)
      }
    },
    onError: (err) => {
      setCommentError(firstCritiqueErrorText(err) || err.message || 'Failed to post critique.')
    }
  })

  const updateCommentMutation = useMutation({
    mutationFn: async ({ commentId, content }) => {
      const { error } = await supabase
        .from('book_comments')
        .update({ content: content.trim(), updated_at: new Date().toISOString() })
        .eq('id', commentId)
        .eq('author_id', session.user.id)
      if (error) throw error
    },
    onSuccess: () => {
      setEditingCommentId(null)
      setEditingCommentText('')
      queryClient.invalidateQueries({ queryKey: ['book_comments', book?.id] })
    },
  })

  const deleteCommentMutation = useMutation({
    mutationFn: async (commentId) => {
      const { error } = await supabase
        .from('book_comments')
        .delete()
        .eq('id', commentId)
        .eq('author_id', session.user.id)
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['book_comments', book?.id] })
      queryClient.invalidateQueries({ queryKey: ['book', id] })
      queryClient.invalidateQueries({ queryKey: ['books'] })
    },
  })

  const handleCommentSubmit = (e) => {
    e.preventDefault()
    noteStep(session?.user?.id, 'critique', 'submitted')
    setCommentError(null)
    if (!commentContent.trim()) {
      setCommentError('Cannot speak nothingness.')
      return
    }
    commentMutation.mutate(commentContent)
  }

  const writeCritique = (text) => {
    setCommentContent(text)
    keepDraft(draftKey, text)
    noteStep(userId, 'critique', 'started')
  }

  // Only a definite "no such row" is Not found. A failed re-read keeps the
  // server-rendered story on screen; with nothing to show, offer a retry.
  const notFound = isMissingRow(queryError)
  const isOwner = isStoryOwner(session?.user?.id, book)

  if (loading) return (
    <div className="flex flex-col items-center justify-center min-h-[40vh]">
      <p className="text-[var(--color-ash)] animate-pulse">Opening the story…</p>
    </div>
  )
  if (notFound) return (
    <div className="max-w-xl py-16">
      <h1 className="title mb-5">Not found</h1>
      <p className="text-xl mb-8">Story not found in the archives.</p>
      <a href="/library/" className="btn">Back to the Library</a>
    </div>
  )
  if (!book) return (
    <LoadError
      title="The story didn't open"
      message="We couldn't load this story just now. Check your connection, then try again."
      error={queryError}
      onRetry={() => refetch()}
    />
  )

  const isSubmitting = commentMutation.isPending
  const rtLabel = readingTime(book?.content)
  const prevSeriesPart = seriesContext && seriesContext.currentIndex > 0
    ? seriesContext.allBooks[seriesContext.currentIndex - 1]
    : null
  const nextSeriesPart = seriesContext && seriesContext.currentIndex < seriesContext.allBooks.length - 1
    ? seriesContext.allBooks[seriesContext.currentIndex + 1]
    : null
  const tombstone = isTombstone(book)
  const title = tombstone ? TOMBSTONE_TEXT : book.title
  const dropCap = dropCapClass(book.content)
  const quoting = {
    enabled: Boolean(userId) && !isOwner && !isSubmitting,
    onQuote: (quote) => writeCritique(addQuote(commentContent, quote)),
    onGoTo: () => { setIsKindleMode(false); goToBox('critique-box') },
  }

  if (isKindleMode) {
    return (
      <KindleReader
        prefs={kindle}
        onExit={() => setIsKindleMode(false)}
        onNext={nextSeriesPart ? () => { window.location.href = `/library/read/${nextSeriesPart.id}/` } : undefined}
        nextLabel={nextSeriesPart ? `Next: part ${seriesContext.currentIndex + 2}` : undefined}
        hudTitle={title}
        eyebrow={tombstone ? null : `A story by ${storyAuthorLabel(book)}`}
        title={title}
        lede={tombstone ? null : book?.lede}
        endNote={tombstone ? null : <p>{copyrightNotice(book)}</p>}
        exitLabel="Exit focus mode and return to discussions"
        footerLeft={storyAuthorLabel(book)}
        wordCount={book?.content?.trim().split(/\s+/).length || 0}
      >
        {tombstone ? null : (
          <QuoteSelection {...quoting}>
            <div className={dropCap}><StoryMarkdown content={book?.content} /></div>
          </QuoteSelection>
        )}
      </KindleReader>
    )
  }

  return (
    <>
      {seriesContext && (
        <SeriesContextBar
          seriesContext={seriesContext}
          onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
          isMobile={isMobile}
        />
      )}

      <TitlePage title={title} book={tombstone ? undefined : book} className={seriesContext ? '' : '-mt-8'}>
        {!tombstone && book.lede && (
          <p className="mt-6 max-w-[34rem] text-xl leading-normal lg:text-[1.375rem]">{book.lede}</p>
        )}
        <p className="mt-6 flex flex-wrap items-baseline gap-x-6 gap-y-1 text-[var(--color-ash)]">
          <span>
            A story by{' '}
            {book.profiles?.handle ? (
              <a href={`/u/${book.profiles.handle}/`} className="link">{storyAuthorLabel(book)}</a>
            ) : (
              <span className="text-[var(--color-bone)]">{storyAuthorLabel(book)}</span>
            )}
          </span>
          <NameBadges userId={book.author_id} />
          {rtLabel && <span>{rtLabel}</span>}
          {!isArchive(book) && (book.badge || book.is_example) && <span>{book.badge || 'Example story'}</span>}
        </p>
        {isArchive(book) && (
          <p className="mt-3 max-w-[34rem] text-[var(--color-upside)]">
            A public-domain horror masterwork, not a member submission. Critique it like any other story.
          </p>
        )}
        <div className="mt-8 flex flex-wrap items-center gap-3">
          {!tombstone && (
            <button
              type="button"
              onClick={() => {
                setIsKindleMode(true)
              }}
              className="btn"
              title="Open full distraction-free Focus mode"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
              </svg>
              Focus mode
            </button>
          )}
          {isOwner && <a href={`/library/edit/${book.id}/`} className="btn">Edit story</a>}
          {session?.user?.id && book.author_id && !isOwner && (
            <>
              <FollowButton targetProfileId={book.author_id} />
              <BlockButton targetUserId={book.author_id} targetHandle={book?.profiles?.handle} />
            </>
          )}
          <button type="button" onClick={() => setReportTarget({ type: 'story', id: book.id })} className={QUIET_BTN}>
            Report
          </button>
          {isOwner && book.mod_status !== 'live' && (
            <AppealButton modActionId={book.id} targetType="story" />
          )}
          <InlineModControls targetType="story" targetId={book.id} currentStatus={book.mod_status} authorId={book.author_id} />
        </div>
      </TitlePage>

      {seriesContext && isMobile && (
        <SeriesSidebar seriesContext={seriesContext} isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} isMobile={true} />
      )}

      <div className={seriesContext && !isMobile ? 'grid grid-cols-[minmax(0,1fr)_16rem] items-start gap-12' : ''}>
        <div className="mx-auto w-full max-w-[38rem]">
          {!tombstone && (
            <>
              <div className="mt-8 mb-10 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 text-xs text-[var(--color-ash)] select-none">
                <div className="flex items-center gap-2">
                  <span className="mr-1">Paragraphs</span>
                  <button type="button" aria-pressed={kindle.format === 'modern'} onClick={() => kindle.setFormat('modern')} className="chip">
                    Modern
                  </button>
                  <button type="button" aria-pressed={kindle.format === 'novel'} onClick={() => kindle.setFormat('novel')} className="chip">
                    Novel
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="mr-1.5">Text size</span>
                  {[16, 18, 20, 22].map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      aria-pressed={kindle.size === sz}
                      aria-label={`${sz}px font size`}
                      onClick={() => kindle.update('size', sz)}
                      className="chip w-10 px-0!"
                      style={{ fontSize: `${sz}px`, lineHeight: 1 }}
                      title={`${sz}px font size`}
                    >
                      A
                    </button>
                  ))}
                </div>
              </div>

              {/* Paragraphs carry their own font-family in the shared prose styles;
                  here they take the reader's saved font from the article. */}
              <QuoteSelection {...quoting}>
                <article
                  className={`prose-book prose mb-14! [&_p]:[font-family:inherit]! kindle-font-${kindle.font} kindle-leading-${kindle.spacing} ${
                    kindle.format === 'novel' ? 'format-novel' : ''
                  } ${dropCap}`}
                  style={{ fontSize: `${kindle.size}px` }}
                >
                  <StoryMarkdown content={book?.content} />
                </article>
              </QuoteSelection>

              {/* Series part navigation at the end of the story */}
              {seriesContext && (prevSeriesPart || nextSeriesPart) && (
                <nav aria-label="Series part navigation" className="mb-12 grid gap-4 sm:grid-cols-2">
                  {prevSeriesPart && (
                    <PartLink label={`Previous, part ${seriesContext.currentIndex}`} part={prevSeriesPart} />
                  )}
                  {nextSeriesPart && (
                    <PartLink label={`Next in series, part ${seriesContext.currentIndex + 2}`} part={nextSeriesPart} />
                  )}
                </nav>
              )}

              {/* Authors keep all rights (House Rules, rule 1); archive classics say public domain. */}
              <p className="flex flex-wrap gap-x-4 text-xs text-[var(--color-ash)]">
                <span>{copyrightNotice(book)}</span>
                {!isArchive(book) && <a href="/rules/#house-rules" className="link">Creator ownership</a>}
              </p>

              <ShareBar path={storyPath(storyUrlKey(book))} title={`${book.title} by ${storyAuthorLabel(book)}`} />
            </>
          )}

          {/* Critiques Section */}
          <section className="mt-20">
            <h2 className="mb-8 flex flex-wrap items-baseline justify-between gap-4 text-4xl sm:text-5xl">
              Critiques &amp; responses
              <span className="font-serif text-base font-normal text-[var(--color-ash)]">
                {comments.length} {comments.length === 1 ? 'critique' : 'critiques'}
              </span>
            </h2>

            {book?.critique_focus && (
              <p data-testid="author-critique-focus" className="mb-8 rounded-md bg-[var(--color-surface)] px-5 py-4">
                <span className="text-[var(--color-upside)]">Author’s critique focus:</span>{' '}
                <strong className="font-semibold">{CRITIQUE_FOCUS_LABELS[book.critique_focus] || book.critique_focus}</strong>
              </p>
            )}

            {commentsLoading ? (
              <p className="text-[var(--color-ash)] animate-pulse">Loading critiques…</p>
            ) : comments.length === 0 ? (
              <p className="text-lg text-[var(--color-ash)]">The void is quiet. Leave the first critique below.</p>
            ) : (
              <div className="mb-12 flex flex-col divide-y divide-[var(--color-line)]">
                {comments.map((c) => (
                  <article key={c.id} className="flex flex-col gap-4 py-7 first:pt-0">
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                      <div className="flex items-center gap-3">
                        <div aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--color-raised)] text-xs">
                          {initials(c.profiles?.handle || 'unknown')}
                        </div>
                        <div className="flex flex-col leading-snug">
                          {c.profiles?.handle ? (
                            <a href={`/u/${c.profiles.handle}/`} className="font-semibold hover:underline">
                              {authorLabel(c.profiles)}
                            </a>
                          ) : (
                            <span className="font-semibold">{authorLabel(c.profiles)}</span>
                          )}
                          <NameBadges userId={c.author_id} />
                          <span className="text-xs text-[var(--color-ash)]">{timeAgo(c.created_at)}</span>
                        </div>
                      </div>
                      <CritiqueSignalBadge currentBookVersion={book?.version || 1} commentBookVersion={c.book_version || 1} />
                    </div>
                    {editingCommentId === c.id ? (
                      <div className="flex flex-col gap-3">
                        <TextEditor marks label="Edit critique" value={editingCommentText} onChange={setEditingCommentText} rows={4} />
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            disabled={!editingCommentText.trim() || updateCommentMutation.isPending}
                            onClick={() => updateCommentMutation.mutate({ commentId: c.id, content: editingCommentText })}
                            className="btn btn-primary"
                          >
                            {updateCommentMutation.isPending ? 'Saving…' : 'Save critique'}
                          </button>
                          <button
                            type="button"
                            onClick={() => { setEditingCommentId(null); setEditingCommentText('') }}
                            className="btn"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="prose quote-marks">
                        <StoryMarkdown content={c.content} />
                      </div>
                    )}
                    <div className="-ml-3 flex flex-wrap items-center">
                      {session?.user?.id && c.author_id === session.user.id && editingCommentId !== c.id && (
                        <>
                          <button
                            type="button"
                            onClick={() => { setEditingCommentId(c.id); setEditingCommentText(c.content || '') }}
                            className={QUIET_BTN}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm('Delete this critique forever?')) {
                                deleteCommentMutation.mutate(c.id)
                              }
                            }}
                            disabled={deleteCommentMutation.isPending}
                            className={QUIET_BTN}
                          >
                            Delete
                          </button>
                        </>
                      )}
                      <button type="button" onClick={() => setReportTarget({ type: 'critique', id: c.id })} className={QUIET_BTN}>
                        Report
                      </button>
                      <InlineModControls targetType="critique" targetId={c.id} currentStatus={c.mod_status} authorId={c.author_id} />
                    </div>
                  </article>
                ))}
              </div>
            )}

            {/* Comment Form */}
            {session ? (
              <form onSubmit={handleCommentSubmit} className="mt-14">
                <h3 className="mb-5 text-2xl">Leave a critique</h3>
                <CommunityGuidelines />
                {/* The author answering on their own story is not writing a critique. */}
                {!isOwner && <CritiqueGuide text={commentContent} />}
                <div className="mb-5">
                  <TextEditor
                    id="critique-box"
                    marks
                    value={commentContent}
                    onChange={writeCritique}
                    placeholder="What worked, what didn’t, and one thing to try…"
                    rows={5}
                    disabled={isSubmitting}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
                    {isSubmitting ? 'Posting…' : 'Post critique'}
                  </button>
                  {commentError && <span className="form-err text-[var(--color-ember)]">{commentError}</span>}
                </div>
              </form>
            ) : (
              <button
                type="button"
                className="btn btn-primary mt-8"
                onClick={() => window.dispatchEvent(new CustomEvent('open-signin'))}
              >
                Sign in to critique
              </button>
            )}
          </section>

          <p className="mt-20">
            <a href="/library/" className="btn">Return to the Library</a>
          </p>
        </div>

        {seriesContext && !isMobile && (
          <SeriesSidebar seriesContext={seriesContext} isOpen={true} onClose={() => {}} isMobile={false} />
        )}
      </div>

      <ReportModal
        isOpen={!!reportTarget}
        onClose={() => setReportTarget(null)}
        targetType={reportTarget?.type}
        targetId={reportTarget?.id}
      />
    </>
  )
}

/** The part before or after this one, at the end of a story in a series. */
function PartLink({ label, part }) {
  return (
    <a href={`/library/read/${part.id}/`} className="flex flex-col gap-2 rounded-md bg-[var(--color-surface)] p-5 transition-colors hover:bg-[var(--color-raised)]">
      <span className="text-xs text-[var(--color-ash)]">{label}</span>
      <span className="font-display text-3xl leading-none">{part.title}</span>
    </a>
  )
}

export default withProviders(ReadStory)
