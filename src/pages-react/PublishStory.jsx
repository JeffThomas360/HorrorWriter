import { useState, useEffect, useRef } from 'react'
import { toast } from '../lib/notify'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { supabase } from '../supabaseClient'
import { screenContent } from '../lib/screenContent'
import { createComposeTracker, recordComposeSignals } from '../lib/composeSignals'
import { useAuth } from '../components/AuthContext'
import MarkdownEditor from '../components/MarkdownEditor'
import StoryCardPreview from '../components/StoryCardPreview'
import { useMutation, useQueryClient, useQuery } from '@tanstack/react-query'
import { fetchAuthorSeriesOptions, applySeriesChoice } from '../lib/series'
import { validateStoryContent, countWords } from '../lib/storyValidation'
import { readMinutes } from '../lib/readMinutes'
import { saveDraft, getDraft, clearDraft } from '../lib/draftAutosave'
import TranscribeButton from '../components/TranscribeButton'
import { withProviders } from '../components/Providers'
import RequireAuth from '../components/RequireAuth'
import { fetchMayPost } from '../lib/firstCritique'
import { CRITIQUE_FIRST_TEXT, firstCritiqueErrorText } from '../lib/critiqueRules'
import { noteStep } from '../lib/steps'

export const CRITIQUE_TAGS = [
  { id: 'hook', label: 'First 250 Words / Hook' },
  { id: 'atmosphere', label: 'Atmosphere & Dread' },
  { id: 'pacing', label: 'Pacing & Plot Twist' },
  { id: 'proofreading', label: 'Proofreading & Polish' },
  { id: 'readonly', label: 'Read Only / General Feedback' },
]

function PublishStory({ bookId }) {
  const { session, profile, isLoading: authLoading } = useAuth()
  const queryClient = useQueryClient()

  const [title, setTitle] = useState('')
  const [lede, setLede] = useState('')
  const [cover, setCover] = useState('blood')
  const [critiqueFocus, setCritiqueFocus] = useState('')
  const [content, setContent] = useState(() => {
    if (!bookId && typeof window !== 'undefined') {
      const seed = new URLSearchParams(window.location.search).get('seed')
      if (seed && seed.trim()) return `> "${seed.trim()}"\n\n`
    }
    return ''
  })
  const [error, setError] = useState(null)
  // House Rule 4. Asked afresh every time, edits included, and never saved with the
  // draft: it is a promise about what is being sent now.
  const [wroteIt, setWroteIt] = useState(false)
  const [seriesId, setSeriesId] = useState('')
  const [activeTab, setActiveTab] = useState('write') // 'write' | 'preview'
  const [currentVersion, setCurrentVersion] = useState(1)
  const [fetchingBook, setFetchingBook] = useState(Boolean(bookId))
  // Edit mode: what the preview card needs from the saved story.
  const [existing, setExisting] = useState(null)

  const [pendingDraft, setPendingDraft] = useState(null)

  // Counts how the manuscript's text arrives (typed, pasted, dictated, imported).
  // Counts only, never the text. Kept with the draft and sent once at publish.
  const trackerRef = useRef(null)
  if (!trackerRef.current) trackerRef.current = createComposeTracker()

  const draftKey = bookId ? `edit_${bookId}` : 'new_story'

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

  // Check for unsaved draft in localStorage
  useEffect(() => {
    const saved = getDraft(draftKey)
    if (saved && (saved.title || saved.content)) {
      setPendingDraft(saved)
    }
  }, [draftKey])

  // Auto-save draft on typing (debounced 1.5s)
  useEffect(() => {
    if (authLoading || fetchingBook) return
    if (!title && !lede && !content) return
    // In edit mode, wait until existing story is loaded and only autosave when
    // the form state actually differs from the saved story.
    if (bookId) {
      if (!existing) return
      const unchanged =
        title === existing.title &&
        lede === existing.lede &&
        cover === existing.cover &&
        content === existing.content &&
        (seriesId || '') === (existing.seriesId || '')
      if (unchanged) return
    }

    const timer = setTimeout(() => {
      saveDraft(draftKey, { title, lede, cover, content, seriesId, compose: trackerRef.current.snapshot(content.length) })
    }, 1500)

    return () => clearTimeout(timer)
  }, [title, lede, cover, content, seriesId, draftKey, authLoading, fetchingBook, bookId, existing])

  // Their own words, typed, imported or dictated; not a seed line or a restored draft.
  const noteWriting = () => { if (!bookId) noteStep(userId, 'publish', 'started') }

  const handleRestoreDraft = () => {
    if (!pendingDraft) return
    if (pendingDraft.title) setTitle(pendingDraft.title)
    if (pendingDraft.lede) setLede(pendingDraft.lede)
    if (pendingDraft.cover) setCover(pendingDraft.cover)
    if (pendingDraft.content) setContent(pendingDraft.content)
    if (pendingDraft.seriesId) setSeriesId(pendingDraft.seriesId)
    // Carry the draft's counts on as a new sitting. A draft saved before counts
    // were kept has none, so it opens at the length it is restored with.
    trackerRef.current = createComposeTracker(pendingDraft.compose)
    trackerRef.current.open((pendingDraft.content || content).length)
    setPendingDraft(null)
    toast.success('Draft restored from local memory.')
  }

  const handleDismissDraft = () => {
    clearDraft(draftKey)
    setPendingDraft(null)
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
      clearDraft(draftKey)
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

  const handleSubmit = (e) => {
    e.preventDefault()
    setError(null)

    if (!title.trim() || !lede.trim() || !content.trim()) {
      setError('Title, lede, and content are required.')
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
  const readMins = readMinutes(content)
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

  return (
    <div className="py-6">
      <h1 className="title mb-10 flex flex-wrap items-baseline gap-x-5">
        {bookId ? 'Revise story' : 'Publish a story'}
        {bookId && <span className="font-serif text-lg text-[var(--color-ash)]">Version {currentVersion}</span>}
      </h1>

      {/* One free post, then a critique. Shown before they write, not after. */}
      {!bookId && mayPost === false && (
        <div role="status" className="mb-8 max-w-3xl rounded-md bg-[var(--color-raised)] p-6">
          <p className="text-xl font-semibold">One thing first.</p>
          <p className="mt-1 mb-4">
            {CRITIQUE_FIRST_TEXT} You can still write here and your draft is kept on this device.
          </p>
          <a href="/first-reader/" className="btn">See who is waiting for a reader</a>
        </div>
      )}
      {/* Draft Backup Restore Banner */}
      {pendingDraft && (
        <div className="mb-8 flex max-w-3xl flex-col items-start justify-between gap-4 rounded-md bg-[var(--color-raised)] p-6 sm:flex-row sm:items-center">
          <div>
            <p className="text-xl font-semibold">Unsaved draft found</p>
            <p>Saved locally on {new Date(pendingDraft.savedAt).toLocaleTimeString()}</p>
          </div>
          <div className="flex gap-3">
            <button type="button" onClick={handleRestoreDraft} className="btn">Restore draft</button>
            <button type="button" onClick={handleDismissDraft} className="btn">Discard</button>
          </div>
        </div>
      )}

      {/* The book being bound sits beside the form, or above it on a phone. */}
      <div className="flex flex-col gap-12 lg:grid lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-20">
        <form onSubmit={handleSubmit} className="flex min-w-0 flex-col gap-8">
          <div className="flex flex-col gap-2">
            <label className="font-semibold">Story title</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              placeholder="The Music of Erich Zann"
              className="field"
            />
          </div>

          <div className="flex flex-col gap-2">
            <label className="font-semibold">Lede, or back-cover hook</label>
            <input
              value={lede}
              onChange={(e) => setLede(e.target.value)}
              required
              placeholder="In the Rue d'Auseil, the old man played melodies that held back the abyss..."
              className="field"
            />
          </div>

          {/* Critique Feedback Wanted */}
          <div className="flex flex-col gap-3">
            <label className="font-semibold">What feedback do you want from other writers?</label>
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
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="story-series" className="font-semibold">Part of a series?</label>
            <select id="story-series" value={seriesId} onChange={(e) => setSeriesId(e.target.value)} className="field cursor-pointer">
              <option value="">None, it stands alone</option>
              {seriesOptions.map(s => (
                <option key={s.id} value={s.id}>{s.title}</option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <label className="font-semibold">Story manuscript</label>
              {wc > 0 && (
                <span className={`flex gap-4 text-xs ${wc < 50 || wc > 10000 ? 'text-[var(--color-ember)]' : 'text-[var(--color-ash)]'}`}>
                  <span>{wc.toLocaleString()} words</span>
                  {readMins ? <span>{readMins} min read</span> : null}
                </span>
              )}
            </div>

            <MarkdownEditor
              value={content}
              onChange={(e) => {
                trackerRef.current.change(e, content.length, e.target.value.length)
                setContent(e.target.value)
                noteWriting()
              }}
              rows={18}
              placeholder="True!—nervous—very, very dreadfully nervous I had been and am; but why will you say that I am mad?"
            />

            <div className="mt-2">
              <TranscribeButton
                onTranscribed={(text) => {
                  trackerRef.current.dictated(text.length)
                  setContent(prev => prev ? `${prev}\n\n${text}` : text)
                  noteWriting()
                }}
              />
            </div>
          </div>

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
                if (bookId) clearDraft(draftKey)
                window.location.replace(bookId ? `/library/read/${bookId}/` : '/library/')
              }}
              disabled={isSubmitting}
            >
              Cancel
            </button>
            {error && <span className="form-err text-[var(--color-ember)]">{error}</span>}
          </div>
        </form>

        {/* The real Library card, live from the form */}
        <div className="order-first lg:order-none">
          <div className="lg:sticky lg:top-28">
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
          </div>
        </div>
      </div>
    </div>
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
