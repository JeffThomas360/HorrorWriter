import { useState, useEffect, useRef } from 'react'
import { toast } from '../lib/notify'
import { supabase } from '../supabaseClient'
import { screenContent } from '../lib/screenContent'
import { createComposeTracker, recordComposeSignals } from '../lib/composeSignals'
import { useAuth } from '../components/AuthContext'
import TextEditor from '../components/LazyTextEditor'
import StoryCardPreview from '../components/StoryCardPreview'
import { useMutation, useQueryClient, useQuery } from '@tanstack/react-query'
import { fetchAuthorSeriesOptions, applySeriesChoice } from '../lib/series'
import { validateStoryContent, countWords } from '../lib/storyValidation'
import { saveDraft, getDraft, clearDraft } from '../lib/draftAutosave'
import TranscribeButton from '../components/TranscribeButton'
import { withProviders } from '../components/Providers'
import RequireAuth from '../components/RequireAuth'
import { fetchMayPost } from '../lib/firstCritique'
import { CRITIQUE_FIRST_TEXT, firstCritiqueErrorText } from '../lib/critiqueRules'
import { noteStep } from '../lib/steps'

export const CRITIQUE_TAGS = [
  { id: 'hook', label: 'The opening' },
  { id: 'atmosphere', label: 'The dread' },
  { id: 'pacing', label: 'Pacing and the twist' },
  { id: 'proofreading', label: 'Spelling and grammar' },
  { id: 'readonly', label: 'Whatever you thought' },
]

const savedWhen = (iso) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function PublishStory({ bookId }) {
  const { session, profile, isLoading: authLoading } = useAuth()
  const queryClient = useQueryClient()

  const [title, setTitle] = useState('')
  const [lede, setLede] = useState('')
  const [cover, setCover] = useState('blood')
  const [critiqueFocus, setCritiqueFocus] = useState('')
  const [seed] = useState(() => (
    bookId || typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('seed')?.trim() || ''
  ))
  const seedText = seed ? `> "${seed}"\n\n` : ''
  const [content, setContent] = useState(seedText)
  // A new story is written first and dressed second: the hook, the cover and the rest wait
  // until the writer says the story is done. An edit shows everything at once.
  const [finishing, setFinishing] = useState(Boolean(bookId))
  const finishRef = useRef(null)
  const [error, setError] = useState(null)
  // House Rule 4. Asked afresh every time, edits included, and never saved with the
  // draft: it is a promise about what is being sent now.
  const [wroteIt, setWroteIt] = useState(false)
  const [seriesId, setSeriesId] = useState('')
  const [currentVersion, setCurrentVersion] = useState(1)
  const [fetchingBook, setFetchingBook] = useState(Boolean(bookId))
  // Edit mode: what the preview card needs from the saved story.
  const [existing, setExisting] = useState(null)

  // Edit mode: a draft the author has yet to take or refuse. Nothing is saved over it meanwhile.
  const [pendingDraft, setPendingDraft] = useState(null)
  // New story: when the draft that was put back had been saved.
  const [restoredAt, setRestoredAt] = useState(null)
  const [savedAt, setSavedAt] = useState(null)

  // Counts how the manuscript's text arrives (typed, pasted, dictated, imported).
  // Counts only, never the text. Kept with the draft and sent once at publish.
  const trackerRef = useRef(null)
  if (!trackerRef.current) trackerRef.current = createComposeTracker()

  // A story begun from a seed line is kept apart, so following such a link never touches the other.
  const draftKey = bookId ? `edit_${bookId}` : `new_story${seed && `_${seed}`}`

  // Fetch author's series options
  const { data: seriesOptions = [] } = useQuery({
    queryKey: ['authorSeries', session?.user?.id],
    queryFn: () => fetchAuthorSeriesOptions(session.user.id),
    enabled: Boolean(session?.user?.id),
  })

  // Fetch story details if in Edit Mode (bookId). Keyed on the user id, not
  // the session object: AuthContext replaces session on every token refresh,
  // and reloading here would overwrite the author's unsaved edits.
  const userId = session?.user?.id

  // A new story, not an edit: ask whether this member may publish yet. The
  // form stays usable either way (a draft is never refused); the database has
  // the final say when they press Publish.
  const [mayPost, setMayPost] = useState(null)
  useEffect(() => {
    if (bookId || !userId) return
    noteStep(userId, 'publish', 'opened')
    let stale = false
    fetchMayPost().then((answer) => { if (!stale) setMayPost(answer) })
    return () => { stale = true }
  }, [bookId, userId])

  useEffect(() => {
    if (!bookId || !userId) return
    let isMounted = true
    setFetchingBook(true)

    const loadBook = async () => {
      try {
        const { data, error: fetchErr } = await supabase
          .from('books')
          .select('*, series_books(series_id, sort_order)')
          .eq('id', bookId)
          .single()

        if (fetchErr) throw fetchErr
        if (!data) throw new Error('Story not found.')

        if (isMounted) {
          const link = Array.isArray(data.series_books) && data.series_books.length > 0 ? data.series_books[0] : null
          const loadedTitle = data.title || ''
          const loadedLede = data.lede || ''
          const loadedCover = data.cover || 'blood'
          const loadedContent = data.content || ''
          const loadedSeriesId = link?.series_id || ''
          const loadedCritiqueFocus = data.critique_focus || ''
          setTitle(loadedTitle)
          setLede(loadedLede)
          setCover(loadedCover)
          setContent(loadedContent)
          trackerRef.current.open(loadedContent.length)
          setCritiqueFocus(loadedCritiqueFocus)
          setCurrentVersion(data.version || 1)
          if (link) setSeriesId(loadedSeriesId)
          setExisting({
            title: loadedTitle,
            lede: loadedLede,
            cover: loadedCover,
            content: loadedContent,
            critiqueFocus: loadedCritiqueFocus,
            createdAt: data.created_at,
            critiqueCount: data.comments_count || 0,
            seriesId: link?.series_id || null,
            sortOrder: link?.sort_order ?? 0,
          })
          // If an earlier visit left a local draft identical to the saved story, clear it
          // so the author isn't prompted to restore an unchanged snapshot.
          const saved = getDraft(`edit_${bookId}`)
          if (
            saved &&
            (saved.title || '') === loadedTitle &&
            (saved.lede || '') === loadedLede &&
            (saved.cover || 'blood') === loadedCover &&
            (saved.content || '') === loadedContent &&
            (saved.seriesId || '') === loadedSeriesId
          ) {
            clearDraft(`edit_${bookId}`)
            setPendingDraft(null)
          }
        }
      } catch (err) {
        if (isMounted) setError(err.message || 'Failed to load story for editing.')
      } finally {
        if (isMounted) setFetchingBook(false)
      }
    }

    loadBook()
    return () => { isMounted = false }
  }, [bookId, userId])

  // A new story opens with whatever the form starts with (nothing, or a seed line).
  useEffect(() => {
    if (!bookId) trackerRef.current.open(content.length)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId])

  const applyDraft = (draft) => {
    if (draft.title) setTitle(draft.title)
    if (draft.lede) setLede(draft.lede)
    if (draft.cover) setCover(draft.cover)
    if (draft.content) setContent(draft.content)
    if (draft.seriesId) setSeriesId(draft.seriesId)
    if (draft.critiqueFocus) setCritiqueFocus(draft.critiqueFocus)
    // Carry the draft's counts on as a new sitting. A draft saved before counts
    // were kept has none, so it opens at the length it is restored with.
    trackerRef.current = createComposeTracker(draft.compose)
    trackerRef.current.open((draft.content || content).length)
  }

  // A new story picks up where it was left, without asking. An edit asks, because the
  // published story may have moved on since the draft was kept.
  useEffect(() => {
    const saved = getDraft(draftKey)
    if (!saved || !(saved.title || saved.lede || saved.content)) return
    if (bookId) {
      setPendingDraft(saved)
      return
    }
    applyDraft(saved)
    setRestoredAt(saved.savedAt)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey])

  // Auto-save draft on typing (debounced 1.5s), and at once if the page is closed first.
  const unsaved = useRef(null)
  useEffect(() => {
    unsaved.current = null
    if (authLoading || fetchingBook || pendingDraft) return
    if (!title && !lede && (!content || content === seedText)) return
    // In edit mode, wait until existing story is loaded and only autosave when
    // the form state actually differs from the saved story.
    if (bookId) {
      if (!existing) return
      const unchanged =
        title === existing.title &&
        lede === existing.lede &&
        cover === existing.cover &&
        content === existing.content &&
        critiqueFocus === existing.critiqueFocus &&
        (seriesId || '') === (existing.seriesId || '')
      if (unchanged) return
    }

    unsaved.current = () => {
      unsaved.current = null
      saveDraft(draftKey, { title, lede, cover, content, seriesId, critiqueFocus, compose: trackerRef.current.snapshot(content.length) })
      setSavedAt(getDraft(draftKey)?.savedAt ?? null)
    }
    const timer = setTimeout(() => unsaved.current?.(), 1500)

    return () => clearTimeout(timer)
  }, [title, lede, cover, content, seriesId, critiqueFocus, draftKey, authLoading, fetchingBook, bookId, existing, pendingDraft, seedText])
  useEffect(() => {
    const flush = () => unsaved.current?.()
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [])

  // Nothing may be written back once the draft has been let go of.
  const dropDraft = () => {
    unsaved.current = null
    clearDraft(draftKey)
  }

  // Their own words, typed, imported or dictated; not a seed line or a restored draft.
  const noteWriting = () => { if (!bookId) noteStep(userId, 'publish', 'started') }

  const handleRestoreDraft = () => {
    if (!pendingDraft) return
    applyDraft(pendingDraft)
    setPendingDraft(null)
  }

  const handleDismissDraft = () => {
    clearDraft(draftKey)
    setPendingDraft(null)
  }

  const handleStartBlank = () => {
    if (!window.confirm('Delete this draft and start with a blank page? It cannot be brought back.')) return
    dropDraft()
    setTitle('')
    setLede('')
    setCover('blood')
    setContent(seedText)
    setSeriesId('')
    setCritiqueFocus('')
    trackerRef.current = createComposeTracker()
    trackerRef.current.open(seedText.length)
    setRestoredAt(null)
    setSavedAt(null)
    setFinishing(false)
  }

  const mutation = useMutation({
    mutationFn: async ({ title, lede, cover, content, critiqueFocus: focus }) => {
      if (bookId) {
        // Edit Mode: UPDATE story with version increment
        const updatePayload = {
          title: title.trim(),
          lede: lede.trim(),
          cover,
          content: content.trim(),
          version: currentVersion + 1,
          updated_at: new Date().toISOString(),
          ...(focus || existing?.critiqueFocus ? { critique_focus: focus || null } : {}),
        }
        const { data, error: updateErr } = await supabase
          .from('books')
          .update(updatePayload)
          .eq('id', bookId)
          .eq('author_id', session.user.id)
          .select('id')
          .single()

        if (updateErr) throw updateErr
        return data
      } else {
        // Publish Mode: INSERT story
        const insertPayload = {
          title: title.trim(),
          lede: lede.trim(),
          cover,
          content: content.trim(),
          author_id: session.user.id,
          version: 1,
          ...(focus ? { critique_focus: focus } : {}),
        }
        const { data, error: bookError } = await supabase
          .from('books')
          .insert(insertPayload)
          .select('id')
          .single()

        if (bookError) throw bookError
        return data
      }
    },
    onSuccess: async (data, variables) => {
      dropDraft()
      queryClient.invalidateQueries({ queryKey: ['books'] })
      queryClient.invalidateQueries({ queryKey: ['book', bookId] })

      await screenContent(supabase, 'story', data?.id)
      await recordComposeSignals(supabase, data?.id, variables.compose)

      // Editing a story already in its series must not add it again (that
      // fails on the primary key); a changed choice leaves the old series first.
      let seriesAttachFailed = false
      if (data?.id) {
        try {
          await applySeriesChoice({ bookId: data.id, previousSeriesId: existing?.seriesId, chosenSeriesId: seriesId })
        } catch (err) {
          console.error('Failed to update the story\'s series:', err)
          seriesAttachFailed = true
          toast.error('Story saved, but its series could not be updated.')
        }
      }

      const destination = data?.id ? `/library/read/${data.id}/` : '/library/'
      toast.success(bookId ? 'Story updated successfully!' : 'Story published!')
      if (seriesAttachFailed) {
        setTimeout(() => window.location.replace(destination), 1800)
      } else {
        window.location.replace(destination)
      }
    },
    onError: (err) => {
      setError(firstCritiqueErrorText(err) || err.message || 'Failed to save story.')
    },
  })

  // The first half is done: check it now, not after the rest has been filled in.
  const handleFinish = () => {
    setError(null)
    if (!title.trim()) {
      setError('Give it a title first.')
      return
    }
    const validation = validateStoryContent(content)
    if (!validation.valid) {
      setError(validation.error)
      return
    }
    setFinishing(true)
  }
  useEffect(() => {
    if (finishing && !bookId) finishRef.current?.focus()
  }, [finishing, bookId])

  const handleSubmit = (e) => {
    e.preventDefault()
    if (!finishing) {
      handleFinish()
      return
    }
    setError(null)

    if (!title.trim() || !lede.trim() || !content.trim()) {
      setError('It needs a title, a first line for the shelf, and a story.')
      return
    }

    const validation = validateStoryContent(content)
    if (!validation.valid) {
      setError(validation.error)
      return
    }

    if (!wroteIt) {
      setError('Tick the box to confirm you wrote this story yourself.')
      return
    }

    mutation.mutate({ title, lede, cover, content, critiqueFocus, compose: trackerRef.current.snapshot(content.length) })
  }

  const isSubmitting = mutation.isPending
  const wc = countWords(content)
  // The card's Vol ribbon: the story's saved place if it stays in its series,
  // otherwise the next place in the chosen series (positions are 0-based).
  const chosenSeries = seriesOptions.find((s) => s.id === seriesId)
  const previewSeries = chosenSeries
    ? {
        id: chosenSeries.id,
        title: chosenSeries.title,
        position: existing?.seriesId === chosenSeries.id ? existing.sortOrder : (chosenSeries.bookCount ?? 0),
      }
    : null

  if (authLoading || !session || fetchingBook) return (
    <div className="flex flex-col items-center justify-center min-h-[40vh]">
      <p className="text-[var(--color-ash)] animate-pulse">
        {fetchingBook ? 'Loading story details…' : 'Checking your sign-in…'}
      </p>
    </div>
  )

  const errorLine = error && <p role="alert" className="form-err text-[var(--color-ember)]">{error}</p>

  return (
    <form onSubmit={handleSubmit} className="write-page mx-auto max-w-[46rem] pt-4 pb-10">
      <h1 className="mb-10 font-serif! text-lg! font-normal! text-[var(--color-ash)]">
        {bookId ? `Revise story, version ${currentVersion}` : 'Write a story'}
      </h1>

      {/* One free post, then a critique. Shown before they write, not after. */}
      {!bookId && mayPost === false && (
        <div role="status" className="mb-10 rounded-md bg-[var(--color-raised)] p-6">
          <p className="text-xl font-semibold">One thing first.</p>
          <p className="mt-1 mb-4">
            {CRITIQUE_FIRST_TEXT} You can still write here and your draft is kept on this device.
          </p>
          <a href="/first-reader/" className="btn">See who is waiting for a reader</a>
        </div>
      )}
      {pendingDraft && (
        <div className="mb-10 flex flex-col items-start justify-between gap-4 rounded-md bg-[var(--color-raised)] p-6 sm:flex-row sm:items-center">
          <div>
            <p className="text-xl font-semibold">You have changes you never saved</p>
            <p>Kept on this device, {savedWhen(pendingDraft.savedAt)}. Choose before you write more.</p>
          </div>
          <div className="flex gap-3">
            <button type="button" onClick={handleRestoreDraft} className="btn btn-primary">Bring them back</button>
            <button type="button" onClick={handleDismissDraft} className="btn">Discard</button>
          </div>
        </div>
      )}
      {restoredAt && (
        <p className="mb-8 flex flex-wrap items-center gap-x-4 text-[var(--color-ash)]">
          <span>Where you left it, {savedWhen(restoredAt)}.</span>
          <button type="button" onClick={handleStartBlank} className="link min-h-11 cursor-pointer">Start a blank page</button>
        </p>
      )}

      <textarea
        aria-label="Story title"
        value={title}
        // A title is one line however it is pasted; Enter goes on to the story.
        onChange={(e) => setTitle(e.target.value.replace(/\s*\n\s*/g, ' '))}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
          e.preventDefault()
          document.querySelector('.write-page [aria-label="Story manuscript"]')?.focus()
        }}
        rows={1}
        placeholder="Title"
        className="write-title mb-6 break-words"
      />

      <TextEditor
        kind="story"
        label="Story manuscript"
        value={content}
        onChange={(text, change) => {
          trackerRef.current.change(change)
          setContent(text)
          noteWriting()
        }}
        rows={12}
        placeholder="Start with the thing you don’t want to write."
      />

      <div className="write-bar">
        <p className="flex flex-wrap gap-x-5 text-xs text-[var(--color-ash)]" role="status">
          {wc > 0 && <span className={wc > 10000 ? 'text-[var(--color-ember)]' : ''}>{wc.toLocaleString()} {wc === 1 ? 'word' : 'words'}</span>}
          {savedAt ? <span>Draft kept on this device</span> : !bookId && wc === 0 && <span>Your draft is kept as you write</span>}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <TranscribeButton
            onTranscribed={(text) => {
              trackerRef.current.dictated(text.length)
              setContent(prev => prev ? `${prev}\n\n${text}` : text)
              noteWriting()
            }}
          />
          {!finishing && <button type="submit" className="btn btn-primary">It’s finished</button>}
        </div>
        {!finishing && error && <div className="basis-full">{errorLine}</div>}
      </div>

      {finishing && (
        <section aria-labelledby="finish-heading" className="mt-16 flex flex-col gap-12 border-t border-[var(--color-line)] pt-14">
          <h2 id="finish-heading" ref={finishRef} tabIndex={-1} className="scroll-mt-28 text-5xl outline-none sm:text-6xl">
            {bookId ? 'How it looks on the shelf' : 'Before you let it out'}
          </h2>

          <div className="flex flex-col gap-2">
            <label htmlFor="story-lede" className="text-xl font-semibold">One line to make someone open it</label>
            <input
              id="story-lede"
              value={lede}
              onChange={(e) => setLede(e.target.value)}
              required
              placeholder="In the Rue d'Auseil, the old man played melodies that held back the abyss..."
              className="field"
            />
          </div>

          <StoryCardPreview
            storyId={bookId}
            createdAt={existing?.createdAt}
            critiqueCount={existing?.critiqueCount}
            title={title}
            lede={lede}
            content={content}
            cover={cover}
            handle={profile?.handle}
            series={previewSeries}
            onCoverChange={setCover}
          />

          <fieldset>
            <legend className="mb-3 text-xl font-semibold">What should readers look hardest at?</legend>
            <div className="flex flex-wrap gap-2">
              {CRITIQUE_TAGS.map((tag) => (
                <button
                  key={tag.id}
                  type="button"
                  aria-pressed={critiqueFocus === tag.id}
                  onClick={() => setCritiqueFocus((prev) => (prev === tag.id ? '' : tag.id))}
                  className="chip"
                >
                  {tag.label}
                </button>
              ))}
            </div>
          </fieldset>

          {/* Only for a writer who has a series: anyone else has nothing to choose. */}
          {seriesOptions.length > 0 && (
            <div className="flex flex-col gap-2">
              <label htmlFor="story-series" className="text-xl font-semibold">Part of a series?</label>
              <select id="story-series" value={seriesId} onChange={(e) => setSeriesId(e.target.value)} className="field cursor-pointer">
                <option value="">None, it stands alone</option>
                {seriesOptions.map(s => (
                  <option key={s.id} value={s.id}>{s.title}</option>
                ))}
              </select>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-5">
            <label className="flex min-h-11 cursor-pointer items-center gap-3">
              <input
                type="checkbox"
                required
                checked={wroteIt}
                onChange={(e) => setWroteIt(e.target.checked)}
                className="h-5 w-5 shrink-0 accent-[var(--color-ember)]"
              />
              I wrote this myself. No AI wrote it for me.
            </label>
            <a href="/rules/#house-rules" target="_blank" rel="noopener" className="link text-xs">House Rule 4</a>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <button
              type="submit"
              // On the press, not in handleSubmit: the browser stops a form with a
              // required field empty before it gets that far.
              onClick={() => { if (!bookId) noteStep(userId, 'publish', 'submitted') }}
              className="btn btn-primary btn-lg"
              disabled={isSubmitting}
            >
              {isSubmitting ? (bookId ? 'Updating…' : 'Publishing…') : (bookId ? 'Save revisions' : 'Publish story')}
            </button>
            <button
              type="button"
              className="btn btn-lg"
              onClick={() => {
                if (!bookId) {
                  setFinishing(false)
                  window.scrollTo({ top: 0 })
                  return
                }
                dropDraft()
                window.location.replace(`/library/read/${bookId}/`)
              }}
              disabled={isSubmitting}
            >
              {bookId ? 'Cancel' : 'Not yet'}
            </button>
            {errorLine}
          </div>
        </section>
      )}
    </form>
  )
}

function PublishStoryWithAuth(props) {
  return (
    <RequireAuth>
      <PublishStory {...props} />
    </RequireAuth>
  )
}

export default withProviders(PublishStoryWithAuth)
