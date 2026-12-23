import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../supabaseClient'
import { screenContent } from '../lib/screenContent'
import { useAuth } from '../components/AuthContext'
import MarkdownEditor from '../components/MarkdownEditor'
import CommunityGuidelines from '../components/CommunityGuidelines'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import TranscribeButton from '../components/TranscribeButton'
import { withProviders } from '../components/Providers'
import RequireAuth from '../components/RequireAuth'
import { threadPath } from '../lib/urls'
import { getCategoryMeta, categoryOptionLabel } from '../lib/forumCategories'
import { isMod } from '../lib/moderation'
import { noteStep } from '../lib/steps'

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
  const [content, setContent] = useState(() => {
    if (typeof window !== 'undefined') {
      const seed = new URLSearchParams(window.location.search).get('seed')
      if (seed && seed.trim()) return `> "${seed.trim()}"\n\n`
    }
    return ''
  })
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!authLoading && !session) {
      window.location.replace('/forum/')
    }
  }, [session, authLoading])

  const userId = session?.user?.id
  useEffect(() => noteStep(userId, 'post', 'opened'), [userId])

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
    <div className="flex flex-col items-center justify-center min-h-[40vh]">
      <p className="font-mono text-xs text-[var(--color-text-secondary)] animate-pulse">Checking your sign-in…</p>
    </div>
  )

  return (
    <div className="mt-8 max-w-2xl mx-auto">
      <span className="block font-mono text-xs text-[var(--color-text-secondary)] mb-2">The Forum</span>
      <h2 className="text-3xl font-serif font-black mb-8">Start <em className="italic text-[var(--color-ember)] font-serif">a thread</em></h2>

      <form onSubmit={handleSubmit} className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <label htmlFor="thread-category" className="text-xs font-mono text-[var(--color-text-secondary)]">Category</label>
          <select
            id="thread-category"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] border border-[var(--color-line)] px-3 py-2 text-sm focus:border-[var(--color-accent-crimson)] focus:outline-none"
          >
            {categories.map(c => (
              <option key={c.id} value={c.id}>{categoryOptionLabel(c)}</option>
            ))}
          </select>
          {selectedCategoryMeta?.mission && (
            <div className="mt-1 p-3 border border-[var(--color-line)] bg-[var(--color-surface)] text-xs font-serif text-[var(--color-text-secondary)] leading-relaxed" data-testid="create-thread-category-guide">
              <p className="text-[var(--color-text-primary)]">{selectedCategoryMeta.mission}</p>
              {selectedCategoryMeta.starterPrompt && (
                <p className="font-mono text-xs text-[var(--color-text-secondary)] mt-1.5">
                  {selectedCategoryMeta.starterPrompt}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <label className="text-xs font-mono text-[var(--color-text-secondary)]">Title</label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            placeholder="A chilling subject…"
            className="bg-[var(--color-bg-primary)] text-[var(--color-text-primary)] border border-[var(--color-line)] px-3 py-2 text-sm focus:border-[var(--color-accent-crimson)] focus:outline-none"
          />
        </div>

        <div className="flex flex-col gap-2">
          <label className="text-xs font-mono text-[var(--color-text-secondary)]">Initial Post</label>
          <CommunityGuidelines />
          <MarkdownEditor
            value={content}
            onChange={(e) => {
              setContent(e.target.value)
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

        <div className="flex items-center gap-4 mt-4 border-t border-[var(--color-line)] pt-6">
          <button 
            type="submit" 
            // On the press: the browser stops a form with no title before handleSubmit.
            onClick={() => noteStep(userId, 'post', 'submitted')}
            className="bg-[var(--color-accent-crimson)] text-[var(--color-bone)] font-mono text-xs px-5 py-3 hover:bg-[var(--color-blood-hi)] transition-colors cursor-pointer"
            disabled={isSubmitting}
          >
            {isSubmitting ? 'Posting…' : 'Post Thread'}
          </button>
          <button 
            type="button" 
            className="border border-[var(--color-line)] hover:border-[var(--color-ember)] text-[var(--color-text-primary)] font-mono text-xs px-4 py-3 transition-colors cursor-pointer"
            onClick={() => window.location.replace('/forum/')} 
            disabled={isSubmitting}
          >
            Cancel
          </button>
          {error && <span className="form-err font-mono text-xs text-[var(--color-ember)]">{error}</span>}
        </div>
      </form>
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
