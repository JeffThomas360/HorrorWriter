import { useState, useEffect } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../components/AuthContext'
import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import ReportModal from '../components/ReportModal'
import AppealButton from '../components/AppealButton'
import CommunityGuidelines from '../components/CommunityGuidelines'
import InlineModControls from '../components/mod/InlineModControls'
import MarkdownEditor from '../components/LazyMarkdownEditor'
import RitualEntryActions, { EditedMarker, RestoredMarker } from '../components/RitualEntryActions'
import RitualRevisionPanel, { StartRevision } from '../components/RitualRevisionPanel'
import { fetchRevisionPlaceholders } from '../lib/ritualRevision'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkBreaks from 'remark-breaks'
import { withProviders } from '../components/Providers'
import LoadError from '../components/LoadError'
import { isMissingRow } from '../lib/loadFailure'
import KindleReader, { useKindlePrefs } from '../components/KindleReader'
import { authorLabel, isTombstone, TOMBSTONE_TEXT } from '../lib/storyHelpers'
import { categorySidebarLabel } from '../lib/forumCategories'
import ShareBar from '../components/ShareBar'
import { promptShareTitle } from '../lib/share'
import { threadPath } from '../lib/urls'
import CritiqueGuide from '../components/CritiqueGuide'
import { firstCritiqueErrorText } from '../lib/critiqueRules'
import { noteStep } from '../lib/steps'

const PAGE_SIZE = 15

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

function ThreadView({ id, initialThread, initialPosts }) {
  const { session } = useAuth()
  const queryClient = useQueryClient()

  const [replyContent, setReplyContent] = useState('')
  const [replyError, setReplyError] = useState(null)
  const [commentFor, setCommentFor] = useState(null)
  const [commentContent, setCommentContent] = useState('')
  const [commentError, setCommentError] = useState(null)
  const [collapsed, setCollapsed] = useState(() => new Set())
  const [editingEntryId, setEditingEntryId] = useState(null)
  const [editingPostId, setEditingPostId] = useState(null)
  const [editingPostText, setEditingPostText] = useState('')
  const [editingThreadTitle, setEditingThreadTitle] = useState(false)
  const [threadTitleDraft, setThreadTitleDraft] = useState('')
  const toggleCollapsed = (pid) => setCollapsed((s) => { const n = new Set(s); n.has(pid) ? n.delete(pid) : n.add(pid); return n })
  const [activeReadersCount, setActiveReadersCount] = useState(1)
  const [reportTarget, setReportTarget] = useState(null)
  const kindle = useKindlePrefs()
  // Ritual entry open in Kindle Focus Mode (its post id), or null.
  const [focusEntryId, setFocusEntryId] = useState(null)

  const { data: thread, isLoading: threadLoading, error: threadError, refetch: refetchThread } = useQuery({
    queryKey: ['thread', id],
    queryFn: async () => {
      if (!supabase) return null
      const { data, error } = await supabase
        .from('threads')
        .select('*, profiles(handle), categories(name), ritual_prompts(id, body, goes_live_at)')
        .eq('id', id)
        .single()
      if (error) throw error
      return data
    },
    // Server-rendered first paint (SEO); refetched on mount like before.
    initialData: initialThread ?? undefined,
  })

  const {
    data: postsData,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading: postsLoading,
    error: postsError,
    refetch: refetchPosts
  } = useInfiniteQuery({
    queryKey: ['posts', id],
    queryFn: async ({ pageParam = 0 }) => {
      if (!supabase) return []
      const from = pageParam * PAGE_SIZE
      const to = from + PAGE_SIZE - 1
      const { data, error } = await supabase
        .from('posts')
        .select('*, profiles(handle)')
        .eq('thread_id', id)
        .order('created_at', { ascending: true })
        .range(from, to)
      if (error) throw error
      return data || []
    },
    initialPageParam: 0,
    initialData: initialPosts ? { pages: [initialPosts], pageParams: [0] } : undefined,
    getNextPageParam: (lastPage, allPages) => {
      return lastPage.length === PAGE_SIZE ? allPages.length : undefined
    }
  })

  // Entries a mentor has put under revision: readers can't read them, so the
  // thread shows a placeholder in their place.
  const { data: placeholders = [] } = useQuery({
    queryKey: ['ritualPlaceholders', id],
    queryFn: () => fetchRevisionPlaceholders(id),
    enabled: thread?.category_id === 'rituals',
  })

  const posts = postsData ? postsData.pages.flat() : []
  const loading = threadLoading || postsLoading
  // Only a definite "no such row" means the thread is gone. A failed re-read
  // keeps the server-rendered thread on screen; with nothing to show, offer a retry.
  const notFound = isMissingRow(threadError)
  const loadFailure = (!thread && threadError) || (!postsData && postsError) || null

  // Keyed on the user id, not the session object: AuthContext replaces it on
  // every token refresh, and rebuilding the channel each time stopped live replies.
  const userId = session?.user?.id

  // The server-rendered posts are what a signed-out reader may see. Once the
  // session is known, fetch again so the author and moderators get what RLS
  // lets them see (an entry under revision, their own hidden posts).
  useEffect(() => {
    if (userId) {
      queryClient.invalidateQueries({ queryKey: ['posts', id] })
      queryClient.invalidateQueries({ queryKey: ['ritualPlaceholders', id] })
    }
  }, [userId, id, queryClient])
  useEffect(() => {
    if (!supabase || !id) return
    const presenceKey = userId || 'anonymous-' + Math.random().toString(36).substr(2, 9)
    const channel = supabase.channel(`thread:${id}`, {
      config: { presence: { key: presenceKey } },
    })

    channel.on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'posts', filter: `thread_id=eq.${id}` },
      (payload) => {
        const newPost = payload.new
        const cachedData = queryClient.getQueryData(['posts', id])
        const existingPosts = cachedData ? cachedData.pages.flat() : []
        const alreadyExists = existingPosts.some(p => p.id === newPost.id)
        if (!alreadyExists) {
          queryClient.invalidateQueries({ queryKey: ['posts', id] })
          queryClient.invalidateQueries({ queryKey: ['threads'] })
        }
      }
    )

    channel.on('presence', { event: 'sync' }, () => {
      const state = channel.presenceState()
      setActiveReadersCount(Object.keys(state).length)
    })

    channel.subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        await channel.track({ online_at: new Date().toISOString() })
      }
    })

    // removeChannel, not unsubscribe: see Forum.jsx.
    return () => { supabase.removeChannel(channel) }
  }, [id, userId, queryClient])

  const replyMutation = useMutation({
    mutationFn: async ({ content, parentId = null }) => {
      const { data, error } = await supabase
        .from('posts')
        .insert({
          thread_id: id,
          author_id: session.user.id,
          content: content.trim(),
          parent_post_id: parentId,
        })
        .select('*, profiles(handle)')
        .single()
      if (error) throw error
      return data
    },
    onSuccess: (newPost, vars) => {
      if (vars?.parentId) { setCommentContent(''); setCommentFor(null) } else setReplyContent('')
      queryClient.invalidateQueries({ queryKey: ['posts', id] })
      queryClient.invalidateQueries({ queryKey: ['threads'] })
      if (newPost?.id) {
        supabase.functions.invoke('moderate-content', {
          body: { targetType: 'post', targetId: newPost.id },
        }).catch(console.error)
      }
    },
    onError: (err, vars) => {
      const msg = firstCritiqueErrorText(err) || err.message || 'Failed to post reply.'
      if (vars?.parentId) setCommentError(msg); else setReplyError(msg)
    }
  })

  const updatePostMutation = useMutation({
    mutationFn: async ({ postId, content }) => {
      const { error } = await supabase
        .from('posts')
        .update({ content: content.trim(), edited_at: new Date().toISOString() })
        .eq('id', postId)
        .eq('author_id', session.user.id)
      if (error) throw error
    },
    onSuccess: () => {
      setEditingPostId(null)
      setEditingPostText('')
      queryClient.invalidateQueries({ queryKey: ['posts', id] })
    },
  })

  const deletePostMutation = useMutation({
    mutationFn: async (postId) => {
      const { error } = await supabase
        .from('posts')
        .delete()
        .eq('id', postId)
        .eq('author_id', session.user.id)
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['posts', id] })
      queryClient.invalidateQueries({ queryKey: ['thread', id] })
      queryClient.invalidateQueries({ queryKey: ['threads'] })
    },
  })

  const updateThreadMutation = useMutation({
    mutationFn: async (newTitle) => {
      const { error } = await supabase
        .from('threads')
        .update({ title: newTitle.trim(), updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('author_id', session.user.id)
      if (error) throw error
    },
    onSuccess: () => {
      setEditingThreadTitle(false)
      queryClient.invalidateQueries({ queryKey: ['thread', id] })
      queryClient.invalidateQueries({ queryKey: ['threads'] })
    },
  })

  const deleteThreadMutation = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from('threads')
        .delete()
        .eq('id', id)
        .eq('author_id', session.user.id)
      if (error) throw error
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['threads'] })
      window.location.replace('/forum/')
    },
  })

  const handleReply = (e) => {
    e.preventDefault()
    noteStep(userId, 'post', 'submitted')
    setReplyError(null)
    if (!replyContent.trim()) {
      setReplyError('Cannot speak nothingness.')
      return
    }
    replyMutation.mutate({ content: replyContent })
  }

  // Only Ritual threads have these: a critique of an entry, or an answer to one.
  const handleComment = (e, entryId) => {
    e.preventDefault()
    noteStep(userId, 'critique', 'submitted')
    setCommentError(null)
    if (!commentContent.trim()) {
      setCommentError('Cannot speak nothingness.')
      return
    }
    replyMutation.mutate({ content: commentContent, parentId: entryId })
  }

  const isSubmitting = replyMutation.isPending

  // Midnight Rituals Critique Room: one thread per prompt. The system-authored
  // opening post is the prompt (already shown in the banner), top-level posts
  // are entries, and posts with parent_post_id are critique on one entry.
  const isRitual = thread?.category_id === 'rituals'
  const opId = isRitual && posts[0] && !posts[0].author_id ? posts[0].id : null
  const entries = isRitual ? posts.filter((p) => !p.parent_post_id && p.id !== opId) : []
  const timeline = isRitual
    ? [
        ...entries.map((entry, index) => ({ entry, index, at: entry.created_at })),
        ...placeholders
          .filter((ph) => !entries.some((e) => e.id === ph.post_id))
          .map((placeholder) => ({ placeholder, at: placeholder.created_at })),
      ].sort((a, b) => new Date(a.at) - new Date(b.at))
    : []
  // childrenOf[entryId] = critiques; childrenOf[critiqueId] = replies to it.
  const childrenOf = {}
  if (isRitual) posts.forEach((p) => { if (p.parent_post_id) (childrenOf[p.parent_post_id] ||= []).push(p) })

  const openReply = (parentId) => {
    if (!session) { window.dispatchEvent(new CustomEvent('open-signin')); return }
    setCommentFor(parentId); setCommentContent(''); setCommentError(null)
  }

  // old.reddit-style comment: [–] name · time, plain text, small lowercase actions.
  // Children render inside the box so collapsing hides the whole branch.
  const commentBlock = (p, { replyTo, children = [], childForm = null }) => {
    const isCollapsed = collapsed.has(p.id)
    const n = children.length
    return (
      <div key={p.id} id={`post-${p.id}`} className="group border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2">
        <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
          <button
            type="button"
            onClick={() => toggleCollapsed(p.id)}
            aria-expanded={!isCollapsed}
            aria-label={isCollapsed ? 'Expand comment' : 'Collapse comment'}
            className="font-mono text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] cursor-pointer"
          >
            [{isCollapsed ? '+' : '–'}]
          </button>
          {p.profiles?.handle ? (
            <a href={`/u/${p.profiles.handle}/`} className="font-bold text-[var(--color-upside)] hover:underline">
              {authorLabel(p.profiles)}
            </a>
          ) : (
            <span className="font-bold text-[var(--color-upside)]">{authorLabel(p.profiles)}</span>
          )}
          <span className="text-[var(--color-text-secondary)]">{timeAgo(p.created_at)}</span>
          {isCollapsed && n > 0 && (
            <span className="text-[var(--color-text-secondary)] italic">({n} {n === 1 ? 'reply' : 'replies'})</span>
          )}
        </div>
        {!isCollapsed && (
          <>
            {editingPostId === p.id ? (
              <div className="mt-2 flex flex-col gap-2">
                <textarea
                  value={editingPostText}
                  onChange={(e) => setEditingPostText(e.target.value)}
                  rows={3}
                  aria-label="Edit comment"
                  className="w-full bg-[var(--color-void)] text-[var(--color-bone)] border border-[var(--color-line)] p-2 text-sm font-serif focus:border-[var(--color-blood)] outline-none"
                />
                <div className="flex items-center gap-2 font-mono text-xs">
                  <button
                    type="button"
                    disabled={!editingPostText.trim() || updatePostMutation.isPending}
                    onClick={() => updatePostMutation.mutate({ postId: p.id, content: editingPostText })}
                    className="bg-[var(--color-blood)] text-[var(--color-bone)] px-3 py-1 hover:bg-[var(--color-blood-hi)] cursor-pointer disabled:opacity-50"
                  >
                    {updatePostMutation.isPending ? 'Saving…' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setEditingPostId(null); setEditingPostText('') }}
                    className="border border-[var(--color-line)] hover:border-[var(--color-ember)] px-3 py-1 text-[var(--color-ash)] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="prose prose-invert max-w-none text-[15px] leading-relaxed text-[var(--color-text-primary)] mt-1 [&_p]:my-1">
                <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]}>{p.content}</ReactMarkdown>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs font-bold lowercase text-[var(--color-text-secondary)]">
              <a href={`#post-${p.id}`} className="hover:underline">permalink</a>
              {replyTo && (
                <button type="button" onClick={() => openReply(replyTo)} className="hover:underline cursor-pointer">reply</button>
              )}
              {userId && p.author_id === userId && editingPostId !== p.id && (
                <>
                  <button
                    type="button"
                    onClick={() => { setEditingPostId(p.id); setEditingPostText(p.content || '') }}
                    className="hover:underline cursor-pointer"
                  >
                    edit
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm('Delete this comment forever?')) {
                        deletePostMutation.mutate(p.id)
                      }
                    }}
                    disabled={deletePostMutation.isPending}
                    className="hover:underline text-[var(--color-ember)] cursor-pointer"
                  >
                    delete
                  </button>
                </>
              )}
              <button type="button" onClick={() => setReportTarget({ type: 'post', id: p.id })} className="hover:underline cursor-pointer">report</button>
              <span className="md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 transition-opacity normal-case font-normal">
                <InlineModControls targetType="post" targetId={p.id} currentStatus={p.mod_status} authorId={p.author_id} />
              </span>
            </div>
            {(n > 0 || childForm) && (
              <div className="mt-2 flex flex-col gap-2">
                {children.map((c) => (
                  <div key={c.id} className="[&>div]:bg-[var(--color-void)]">
                    {commentBlock(c, { replyTo })}
                  </div>
                ))}
                {childForm}
              </div>
            )}
          </>
        )}
      </div>
    )
  }

  const replyForm = (parentId, submit, placeholder, { guide = false } = {}) => (
    <form onSubmit={(e) => handleComment(e, parentId)} className="flex flex-col gap-3">
      {guide && <CritiqueGuide text={commentContent} />}
      <MarkdownEditor
        value={commentContent}
        onChange={(e) => {
          setCommentContent(e.target.value)
          noteStep(userId, 'critique', 'started')
        }}
        placeholder={placeholder}
        rows={3}
        disabled={isSubmitting}
      />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={isSubmitting} className="bg-[var(--color-accent-crimson)] text-[var(--color-bone)] font-mono text-xs px-4 py-2 hover:bg-[var(--color-blood-hi)] transition-colors cursor-pointer">
          {isSubmitting ? 'Posting…' : submit}
        </button>
        <button type="button" onClick={() => { setCommentFor(null); setCommentError(null) }} className="font-mono text-xs text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] cursor-pointer">
          Cancel
        </button>
        {commentError && <span className="form-err font-mono text-xs text-[var(--color-ember)]">{commentError}</span>}
      </div>
    </form>
  )

  const replyBox = (parentId, { open, signedOut, submit, placeholder, guide = false }) =>
    session ? (
      commentFor === parentId ? (
        replyForm(parentId, submit, placeholder, { guide })
      ) : (
        <button type="button" onClick={() => { setCommentFor(parentId); setCommentContent(''); setCommentError(null) }} className="self-start font-mono text-xs border border-[var(--color-line)] hover:border-[var(--color-ember)] px-3 py-1.5 transition-colors cursor-pointer">
          {open}
        </button>
      )
    ) : (
      <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('open-signin'))} className="self-start font-mono text-xs border border-[var(--color-line)] hover:border-[var(--color-ember)] px-3 py-1.5 transition-colors cursor-pointer">
        {signedOut}
      </button>
    )

  const postMeta = (p, label) => (
    <div className="flex justify-between items-start gap-3">
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-full bg-[var(--color-bg-primary)] border border-[var(--color-line)] flex items-center justify-center font-mono text-xs text-[var(--color-text-secondary)]">
          {initials(p.profiles?.handle || 'unknown')}
        </div>
        <div className="flex flex-col">
          {p.profiles?.handle ? (
            <a href={`/u/${p.profiles.handle}/`} className="font-mono text-xs font-bold text-[var(--color-text-primary)] hover:text-[var(--color-ember)] hover:underline">
              {authorLabel(p.profiles)}
            </a>
          ) : (
            <span className="font-mono text-xs font-bold text-[var(--color-text-primary)]">{authorLabel(p.profiles)}</span>
          )}
          <span className="font-mono text-xs text-[var(--color-text-secondary)]">{label ? `${label} · ` : ''}{timeAgo(p.created_at)}</span>
        </div>
      </div>
      <div className="flex gap-3 items-center text-xs font-mono">
        <button onClick={() => setReportTarget({ type: 'post', id: p.id })} className="text-[var(--color-text-secondary)] hover:text-[var(--color-ember)] cursor-pointer">
          Report
        </button>
        <InlineModControls targetType="post" targetId={p.id} currentStatus={p.mod_status} authorId={p.author_id} />
      </div>
    </div>
  )

  if (loading) return (
    <div className="flex flex-col items-center justify-center min-h-[40vh]">
      <p className="font-mono text-xs text-[var(--color-text-secondary)] animate-pulse">Loading the thread…</p>
    </div>
  )
  if (notFound) return (
    <div className="vintage-card text-center py-12 border-[var(--color-blood)] mt-8 max-w-2xl mx-auto">
      <p className="font-mono text-xs text-[var(--color-ember)] mb-4">Not found</p>
      <p className="font-serif italic text-sm text-[var(--color-text-secondary)] mb-6">Thread lost to the void. It may have been deleted.</p>
      <a href="/forum/" className="border border-[var(--color-line)] hover:border-[var(--color-ember)] font-mono text-xs px-4 py-2 transition-colors">Back to the Forum</a>
    </div>
  )
  if (loadFailure || !thread) return (
    <div className="max-w-2xl mx-auto">
      <LoadError
        title="The thread didn't open"
        message="We couldn't load this thread just now. Check your connection, then try again."
        error={loadFailure}
        onRetry={() => { refetchThread(); refetchPosts() }}
      />
    </div>
  )

  const focusIndex = focusEntryId ? entries.findIndex((e) => e.id === focusEntryId) : -1
  if (focusIndex >= 0) {
    const entry = entries[focusIndex]
    const next = entries[focusIndex + 1]
    const entryTitle = entry.title || `Entry #${focusIndex + 1}`
    const exitFocus = () => {
      setFocusEntryId(null)
      // Land back on the entry so its critique is right there.
      setTimeout(() => document.getElementById(`post-${entry.id}`)?.scrollIntoView({ block: 'start' }), 0)
    }
    return (
      <KindleReader
        prefs={kindle}
        onExit={exitFocus}
        hudTitle={entryTitle}
        eyebrow={`Midnight Ritual · entry by ${authorLabel(entry.profiles)}`}
        title={entryTitle}
        lede={thread?.ritual_prompts?.body ? `\u201c${thread.ritual_prompts.body}\u201d` : null}
        exitLabel="Exit & Return to Critique"
        footerLeft={authorLabel(entry.profiles)}
        wordCount={entry.content?.trim().split(/\s+/).length || 0}
        onNext={next ? () => setFocusEntryId(next.id) : undefined}
        nextLabel={next ? `Next entry: ${next.title || `Entry #${focusIndex + 2}`} →` : undefined}
      >
        <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]}>{entry.content}</ReactMarkdown>
      </KindleReader>
    )
  }

  return (
    <div className="mt-8 max-w-2xl mx-auto">
      <a
        href={thread?.category_id === 'rituals' ? '/forum/?cat=rituals' : '/forum/'}
        className="inline-block font-mono text-xs text-[var(--color-text-secondary)] mb-4 hover:text-[var(--color-ember)] hover:underline transition-colors"
      >
        ← Back to {categorySidebarLabel({ id: thread?.category_id, name: thread?.categories?.name }) || 'the Forum'}
      </a>

      <div className="border-b border-[var(--color-line)] pb-6 mb-8 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          {editingThreadTitle ? (
            <div className="flex flex-col gap-2 mb-2">
              <input
                value={threadTitleDraft}
                onChange={(e) => setThreadTitleDraft(e.target.value)}
                aria-label="Edit thread title"
                className="w-full bg-[var(--color-void)] text-[var(--color-bone)] border border-[var(--color-line)] px-3 py-2 text-base font-serif focus:border-[var(--color-blood)] outline-none"
              />
              <div className="flex items-center gap-2 font-mono text-xs">
                <button
                  type="button"
                  disabled={!threadTitleDraft.trim() || updateThreadMutation.isPending}
                  onClick={() => updateThreadMutation.mutate(threadTitleDraft)}
                  className="bg-[var(--color-blood)] text-[var(--color-bone)] px-3 py-1 hover:bg-[var(--color-blood-hi)] cursor-pointer disabled:opacity-50"
                >
                  {updateThreadMutation.isPending ? 'Saving…' : 'Save Title'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingThreadTitle(false)}
                  className="border border-[var(--color-line)] hover:border-[var(--color-ember)] px-3 py-1 text-[var(--color-ash)] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <h1 className="title text-2xl md:text-3xl font-serif font-black text-[var(--color-text-primary)] leading-tight mb-2">
              {isTombstone(thread) ? TOMBSTONE_TEXT : thread?.title}
            </h1>
          )}
          <span className="inline-flex items-center gap-1.5 font-mono text-xs text-[var(--color-text-secondary)]">
            <span className="w-1 h-1 rounded-full bg-[var(--color-blood)]"></span>
            {activeReadersCount} {activeReadersCount === 1 ? 'writer reading' : 'writers reading'}
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs font-mono flex-wrap">
          {!isRitual && userId && thread?.author_id === userId && !editingThreadTitle && (
            <>
              <button
                type="button"
                onClick={() => { setEditingThreadTitle(true); setThreadTitleDraft(thread?.title || '') }}
                className="text-[var(--color-text-secondary)] hover:text-[var(--color-bone)] border border-[var(--color-line)] px-2 py-0.5 hover:border-[var(--color-ember)] cursor-pointer"
              >
                Edit Title
              </button>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Delete this entire thread and its replies forever?')) {
                    deleteThreadMutation.mutate()
                  }
                }}
                disabled={deleteThreadMutation.isPending}
                className="text-[var(--color-text-secondary)] hover:text-[var(--color-ember)] border border-[var(--color-line)] px-2 py-0.5 hover:border-[var(--color-ember)] cursor-pointer"
              >
                Delete Thread
              </button>
            </>
          )}
          <button 
            onClick={() => setReportTarget({ type: 'thread', id: thread?.id })} 
            className="text-[var(--color-text-secondary)] hover:text-[var(--color-ember)] border border-[var(--color-line)] px-2 py-0.5 hover:border-[var(--color-blood)] cursor-pointer"
          >
            Report
          </button>
          {userId && thread?.author_id === userId && thread?.mod_status && thread.mod_status !== 'live' && (
            <AppealButton modActionId={thread.id} targetType="thread" />
          )}
          {thread && <InlineModControls targetType="thread" targetId={thread.id} currentStatus={thread.mod_status} authorId={thread.author_id} />}
        </div>
      </div>

      {thread?.ritual_prompts?.body && (
        <div className="vintage-card p-4 border-l-4 border-l-[var(--color-upside)] mb-6 bg-[var(--color-void)]">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="font-mono text-xs text-[var(--color-upside)] font-bold">
              Midnight Ritual prompt
            </span>
            {thread.ritual_prompts.goes_live_at && (
              <span className="font-mono text-xs text-[var(--color-text-secondary)]">
                {new Date(thread.ritual_prompts.goes_live_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
              </span>
            )}
          </div>
          <p className="font-serif italic text-sm text-[var(--color-text-primary)] leading-relaxed">
            &ldquo;{thread.ritual_prompts.body}&rdquo;
          </p>
          <ShareBar path={threadPath(thread.id)} title={promptShareTitle(thread.ritual_prompts.body)} />
        </div>
      )}

      {isRitual && (
        <div className="flex flex-col gap-8">
          {timeline.length === 0 && (
            <p className="font-serif italic text-sm text-[var(--color-text-secondary)]">No entries yet.</p>
          )}
          {timeline.map((item) => {
            if (item.placeholder) {
              return (
                <article key={`ph-${item.placeholder.post_id}`} className="vintage-card flex flex-col gap-2">
                  <span className="font-mono text-xs text-[var(--color-upside)] font-bold">Under revision</span>
                  <p className="font-serif italic text-[var(--color-text-secondary)]">
                    {item.placeholder.handle ? `@${item.placeholder.handle}’s` : 'This'} response is being revised with a mentor.
                  </p>
                </article>
              )
            }
            const entry = item.entry
            const i = item.index
            const comments = childrenOf[entry.id] || []
            return (
              <article key={entry.id} id={`post-${entry.id}`} className="vintage-card flex flex-col gap-4 scroll-mt-24">
                <div className="border-b border-[var(--color-line)] pb-3 flex flex-col gap-3">
                  <h2 className="font-serif font-black text-xl text-[var(--color-text-primary)] leading-tight">
                    {entry.title || `Entry #${i + 1}`}
                  </h2>
                  {postMeta(entry, `Entry #${i + 1}`)}
                  {entry.restored_at && <RestoredMarker />}
                  {entry.edited_at && <EditedMarker at={entry.edited_at} />}
                  {entry.mod_status === 'hidden' && (
                    <span className="self-start font-mono text-xs text-[var(--color-upside)] font-bold">Under revision</span>
                  )}
                  <StartRevision entry={entry} />
                  {userId && entry.author_id === userId && (
                    <RitualEntryActions
                      entry={entry}
                      critiqueCount={comments.length}
                      onEditingChange={(on) => setEditingEntryId((cur) => (on ? entry.id : cur === entry.id ? null : cur))}
                      onChanged={() => queryClient.invalidateQueries({ queryKey: ['posts', id] })}
                      onThreadGone={() => window.location.replace('/forum/?cat=rituals')}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setFocusEntryId(entry.id)}
                    className="self-start flex items-center gap-1.5 px-3 py-1 bg-[var(--color-blood)] hover:bg-[var(--color-blood)]/80 text-[var(--color-bone)] font-mono font-bold text-xs transition-colors cursor-pointer shadow-sm"
                    title="Read this entry in distraction-free Focus mode"
                  >
                    <span className="text-sm">⛶</span>
                    <span>Focus Mode</span>
                  </button>
                </div>
                {entry.mod_status === 'hidden' && <RitualRevisionPanel entry={entry} />}
                {editingEntryId !== entry.id && (
                  <div className="prose prose-invert font-serif text-lg leading-relaxed text-[var(--color-text-primary)]">
                    <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]}>{entry.content}</ReactMarkdown>
                  </div>
                )}

                <section aria-label={`Critique of ${entry.title || `entry ${i + 1}`}`} className="border-t border-[var(--color-line)] pt-4 flex flex-col gap-4">
                  <h3 className="font-mono text-xs text-[var(--color-text-secondary)]">
                    {comments.length === 0 ? 'No critique yet' : `${comments.length} ${comments.length === 1 ? 'critique' : 'critiques'}`}
                  </h3>
                  {comments.length > 0 && (
                    <div className="flex flex-col gap-2">
                      {comments.map((c) => commentBlock(c, {
                        replyTo: c.id,
                        children: childrenOf[c.id] || [],
                        childForm: commentFor === c.id ? replyForm(c.id, 'Post reply', 'Reply to this critique…') : null,
                      }))}
                    </div>
                  )}
                  {replyBox(entry.id, { open: 'Critique this entry', signedOut: 'Sign in to critique', submit: 'Post critique', placeholder: "What works, what doesn't, and why…", guide: entry.author_id !== userId })}
                </section>
              </article>
            )
          })}
        </div>
      )}

      <div className="flex flex-col gap-6">
        {!isRitual && posts.map((p, index) => {
          const handle = p.profiles?.handle || 'unknown'
          const postLabel = index === 0
            ? (isTombstone(thread) ? null : 'Original Post')
            : `Reply #${index}`
          return (
            <article key={p.id} className="vintage-card flex flex-col gap-4">
              <div className="flex justify-between items-start border-b border-[var(--color-line)] pb-3">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-[var(--color-bg-primary)] border border-[var(--color-line)] flex items-center justify-center font-mono text-xs text-[var(--color-text-secondary)]">
                    {initials(handle)}
                  </div>
                  <div className="flex flex-col">
                    {p.profiles?.handle ? (
                      <a
                        href={`/u/${p.profiles.handle}/`}
                        className="font-mono text-xs font-bold text-[var(--color-text-primary)] hover:text-[var(--color-ember)] hover:underline"
                      >
                        {authorLabel(p.profiles)}
                      </a>
                    ) : (
                      <span className="font-mono text-xs font-bold text-[var(--color-text-primary)]">{authorLabel(p.profiles)}</span>
                    )}
                    <span className="font-mono text-xs text-[var(--color-text-secondary)]">
                      {postLabel ? `${postLabel} · ` : ''}{timeAgo(p.created_at)}
                    </span>
                  </div>
                </div>
                <div className="flex gap-3 items-center text-xs font-mono flex-wrap">
                  {userId && p.author_id === userId && editingPostId !== p.id && (
                    <>
                      <button
                        type="button"
                        onClick={() => { setEditingPostId(p.id); setEditingPostText(p.content || '') }}
                        className="text-[var(--color-text-secondary)] hover:text-[var(--color-bone)] cursor-pointer"
                      >
                        Edit
                      </button>
                      {index > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm('Delete this reply forever?')) {
                              deletePostMutation.mutate(p.id)
                            }
                          }}
                          disabled={deletePostMutation.isPending}
                          className="text-[var(--color-text-secondary)] hover:text-[var(--color-ember)] cursor-pointer"
                        >
                          Delete
                        </button>
                      )}
                    </>
                  )}
                  <button 
                    onClick={() => setReportTarget({ type: 'post', id: p.id })} 
                    className="text-[var(--color-text-secondary)] hover:text-[var(--color-ember)] cursor-pointer"
                  >
                    Report
                  </button>
                  <InlineModControls targetType="post" targetId={p.id} currentStatus={p.mod_status} authorId={p.author_id} />
                </div>
              </div>
              {editingPostId === p.id ? (
                <div className="flex flex-col gap-3">
                  <textarea
                    value={editingPostText}
                    onChange={(e) => setEditingPostText(e.target.value)}
                    rows={5}
                    aria-label="Edit post"
                    className="w-full bg-[var(--color-void)] text-[var(--color-bone)] border border-[var(--color-line)] p-3 text-sm font-serif focus:border-[var(--color-blood)] outline-none"
                  />
                  <div className="flex items-center gap-2 font-mono text-xs">
                    <button
                      type="button"
                      disabled={!editingPostText.trim() || updatePostMutation.isPending}
                      onClick={() => updatePostMutation.mutate({ postId: p.id, content: editingPostText })}
                      className="bg-[var(--color-blood)] text-[var(--color-bone)] px-3 py-1.5 hover:bg-[var(--color-blood-hi)] cursor-pointer disabled:opacity-50"
                    >
                      {updatePostMutation.isPending ? 'Saving…' : 'Save Post'}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setEditingPostId(null); setEditingPostText('') }}
                      className="border border-[var(--color-line)] hover:border-[var(--color-ember)] px-3 py-1.5 text-[var(--color-ash)] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="prose prose-invert font-serif text-lg leading-relaxed text-[var(--color-text-primary)]">
                  <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]}>{p.content}</ReactMarkdown>
                </div>
              )}
            </article>
          )
        })}

        {hasNextPage && (
          <div className="text-center mt-6">
            <button
              className="border border-[var(--color-line)] hover:border-[var(--color-ember)] text-[var(--color-text-primary)] font-mono text-xs px-4 py-2 transition-colors cursor-pointer"
              onClick={fetchNextPage}
              disabled={isFetchingNextPage}
            >
              {isFetchingNextPage ? 'Loading…' : 'Load more'}
            </button>
          </div>
        )}
      </div>

      {isRitual ? (
        <div className="vintage-card text-center py-8 mt-12">
          <p className="font-serif italic text-sm text-[var(--color-text-secondary)] mb-4">Entries are written against the prompt in the Midnight Ritual.</p>
          <a
            href={thread?.prompt_id ? `/?prompt=${encodeURIComponent(thread.prompt_id)}#midnight-ritual` : '/#midnight-ritual'}
            className="font-mono text-xs border border-[var(--color-line)] hover:border-[var(--color-ember)] px-4 py-2 transition-colors"
          >
            Write an entry →
          </a>
        </div>
      ) : session ? (
        <div className="mt-12 border-t border-[var(--color-line)] pt-8">
          <h3 className="font-serif font-bold text-sm text-[var(--color-text-primary)] mb-4">
            Leave a reply
          </h3>
          <form onSubmit={handleReply}>
            <CommunityGuidelines />
            {/* "Opened" is the box being used, not drawn: it is on every thread, and
                noting it on sight would record that a member read one. */}
            <div className="mb-4" onFocus={() => noteStep(userId, 'post', 'opened')}>
              <MarkdownEditor
                value={replyContent}
                onChange={(e) => {
                  setReplyContent(e.target.value)
                  noteStep(userId, 'post', 'started')
                }}
                placeholder="Write your reply…"
                rows={5}
                disabled={isSubmitting}
              />
            </div>
            <div className="flex items-center gap-4">
              <button 
                type="submit" 
                className="bg-[var(--color-accent-crimson)] text-[var(--color-bone)] font-mono text-xs px-5 py-3 hover:bg-[var(--color-blood-hi)] transition-colors cursor-pointer"
                disabled={isSubmitting}
              >
                {isSubmitting ? 'Posting…' : 'Post Reply'}
              </button>
              {replyError && <span className="form-err font-mono text-xs text-[var(--color-ember)]">{replyError}</span>}
            </div>
          </form>
        </div>
      ) : (
        <div className="vintage-card text-center py-8 mt-12">
          <p className="font-serif italic text-xs text-[var(--color-text-secondary)] mb-4">Sign in to reply.</p>
          <button 
            className="font-mono text-xs border border-[var(--color-line)] hover:border-[var(--color-ember)] px-4 py-2 transition-colors cursor-pointer"
            onClick={() => window.dispatchEvent(new CustomEvent('open-signin'))}
          >
            Sign In to Reply
          </button>
        </div>
      )}

      <ReportModal
        isOpen={!!reportTarget}
        onClose={() => setReportTarget(null)}
        targetType={reportTarget?.type}
        targetId={reportTarget?.id}
      />
    </div>
  )
}

export default withProviders(ThreadView)
