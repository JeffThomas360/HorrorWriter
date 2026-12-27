import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../supabaseClient'
import { screenContent } from '../lib/screenContent'
import { useAuth } from '../components/AuthContext'
import TextEditor from '../components/LazyTextEditor'
import CommunityGuidelines from '../components/CommunityGuidelines'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import TranscribeButton from '../components/TranscribeButton'
import { withProviders } from '../components/Providers'
import RequireAuth from '../components/RequireAuth'
import { threadPath } from '../lib/urls'
import { getCategoryMeta, categoryOptionLabel } from '../lib/forumCategories'
import { isMod } from '../lib/moderation'
import { noteStep } from '../lib/steps'
import { ART } from '../lib/coverArt'
import { clearDraft, getDraft, saveDraft } from '../lib/draftAutosave'

const seedLine = (seed) => (seed ? `> "${seed}"\n\n` : '')

function CreateThread() {
  const { session, profile, isLoading: authLoading } = useAuth()
  const queryClient = useQueryClient()

  const [title, setTitle] = useState('')
  const [categoryId, setCategoryId] = useState(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search)
      return params.get('cat') || ''
    }
    return ''
  })
  const [seed] = useState(() => (
    typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('seed')?.trim() || ''
  ))
  const [content, setContent] = useState(() => seedLine(seed))
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!authLoading && !session) {
      window.location.replace('/forum/')
    }
  }, [session, authLoading])

  const userId = session?.user?.id
  useEffect(() => noteStep(userId, 'post', 'opened'), [userId])

  // An unposted thread stays on this device, under its writer's name. One started from a
  // seed line is kept apart, so following such a link never replaces the other.
  const draftKey = userId && `new_thread_${userId}${seed && `_${seed}`}`
  const [draftReady, setDraftReady] = useState(false)
  useEffect(() => {
    if (!draftKey) return
    const saved = getDraft(draftKey)
    if (saved?.title) setTitle(saved.title)
    if (saved?.content) setContent(saved.content)
    setDraftReady(true)
  }, [draftKey])
  useEffect(() => {
    if (!draftReady) return
    if (title.trim() || (content.trim() && content !== seedLine(seed))) saveDraft(draftKey, { title, content })
    else clearDraft(draftKey)
  }, [draftReady, draftKey, title, content, seed])

  const { data: rawCategories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => {
      if (!supabase) return []
      const { data, error } = await supabase.from('categories').select('*').order('sort_order')
      if (error) throw error
      return data || []
    }
  })

  // Ritual entries are published from the Midnight Ritual box, never from here.
  // Staff-only categories (e.g. Notice Board / coven) are shown only to moderators.
  const categories = useMemo(
    () => rawCategories
      .filter(c => c.id !== 'rituals' && (!getCategoryMeta(c).staffOnly || isMod(profile)))
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
    [rawCategories, profile],
  )

  const selectedCategoryMeta = useMemo(() => {
    const found = categories.find(c => c.id === categoryId)
    return getCategoryMeta(found || categoryId)
  }, [categories, categoryId])

  useEffect(() => {
    if (categories.length === 0) return
    if (!categoryId || !categories.some(c => c.id === categoryId)) {
      setCategoryId(categories[0].id)
    }
  }, [categories, categoryId])

  const mutation = useMutation({
    mutationFn: async ({ title, categoryId, content }) => {
      const { data, error } = await supabase.rpc('create_thread_with_post', {
        p_title: title.trim(),
        p_category_id: categoryId,
        p_content: content.trim(),
        // Always sent. The database holds two create_thread_with_post
        // functions (with and without p_prompt_id); leaving this out makes
        // the API unable to choose between them and every post fails.
        p_prompt_id: null,
      })
      if (error) throw error
      return { id: data }
    },
    onSuccess: async (data) => {
      clearDraft(draftKey)
      queryClient.invalidateQueries({ queryKey: ['threads'] })
      await screenContent(supabase, 'thread', data?.id)
      window.location.replace(threadPath(data.id))
    },
    onError: (err) => {
      setError(err.message || 'Failed to summon thread.')
    }
  })

  const handleSubmit = (e) => {
    e.preventDefault()
    setError(null)
    if (!title.trim() || !content.trim()) {
      setError('Title and content are required.')
      return
    }
    mutation.mutate({ title, categoryId, content })
  }

  const isSubmitting = mutation.isPending

  if (authLoading || !session) return (
    <p className="py-24 text-[var(--color-ash)]">Checking your sign-in…</p>
  )

  return (
    <div className="grid lg:grid-cols-[minmax(0,44rem)_minmax(0,17rem)] justify-between gap-x-14 pt-8">
      <div className="min-w-0">
        <h1 className="title mb-10">Start a thread</h1>

        <form onSubmit={handleSubmit} className="flex flex-col gap-8">
          <div className="flex flex-col gap-2">
            <label htmlFor="thread-category" className="text-lg font-semibold">Category</label>
            <select
              id="thread-category"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="field"
            >
              {categories.map(c => (
                <option key={c.id} value={c.id}>{categoryOptionLabel(c)}</option>
              ))}
            </select>
            {selectedCategoryMeta?.mission && (
              <div className="mt-2" data-testid="create-thread-category-guide">
                <p>{selectedCategoryMeta.mission}</p>
                {selectedCategoryMeta.starterPrompt && (
                  <p className="mt-1 text-[var(--color-ash)]">{selectedCategoryMeta.starterPrompt}</p>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <label className="text-lg font-semibold">Title</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              placeholder="A chilling subject…"
              className="field"
            />
          </div>

          <div className="flex flex-col gap-2">
            <label className="text-lg font-semibold">Initial post</label>
            <CommunityGuidelines />
            <TextEditor
              kind="story"
              label="Initial post"
              value={content}
              onChange={(text) => {
                setContent(text)
                noteStep(userId, 'post', 'started')
              }}
              placeholder={selectedCategoryMeta?.starterPrompt || 'What is on your mind?'}
              rows={10}
              disabled={isSubmitting}
            />
            <div className="mt-2">
              <TranscribeButton
                onTranscribed={(text) => {
                  setContent(prev => prev ? `${prev}\n\n${text}` : text)
                  noteStep(userId, 'post', 'started')
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              // On the press: the browser stops a form with no title before handleSubmit.
              onClick={() => noteStep(userId, 'post', 'submitted')}
              className="btn btn-primary"
              disabled={isSubmitting}
            >
              {isSubmitting ? 'Posting…' : 'Post thread'}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => window.location.replace('/forum/')}
              disabled={isSubmitting}
            >
              Cancel
            </button>
            {error && <span className="form-err text-[var(--color-ember)]">{error}</span>}
          </div>
        </form>
      </div>

      <div className="arch hidden lg:block aspect-[3/4] sticky top-28 self-start">
        {/* Scaled past the plate's paper margin. */}
        <img src={ART.door.src} width="440" height="600" alt="" loading="lazy" />
      </div>
    </div>
  )
}

function CreateThreadWithAuth(props) {
  return (
    <RequireAuth>
      <CreateThread {...props} />
    </RequireAuth>
  )
}

export default withProviders(CreateThreadWithAuth)
