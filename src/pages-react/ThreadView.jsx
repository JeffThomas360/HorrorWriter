import { useState, useEffect } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../components/AuthContext'
import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import ReportModal from '../components/ReportModal'
import AppealButton from '../components/AppealButton'
import CommunityGuidelines from '../components/CommunityGuidelines'
import InlineModControls from '../components/mod/InlineModControls'
import TextEditor from '../components/LazyTextEditor'
import RitualEntryActions, { EditedMarker, RestoredMarker } from '../components/RitualEntryActions'
import RitualRevisionPanel, { StartRevision } from '../components/RitualRevisionPanel'
import { fetchRevisionPlaceholders } from '../lib/ritualRevision'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkBreaks from 'remark-breaks'
import remarkProseParagraphs from '../lib/remarkProseParagraphs'
import remarkUnderlineHighlight from '../lib/remarkUnderlineHighlight'
import { withProviders } from '../components/Providers'
import LoadError from '../components/LoadError'
import { isMissingRow } from '../lib/loadFailure'
import QuoteSelection from '../components/QuoteSelection'
import KindleReader, { useKindlePrefs } from '../components/KindleReader'
import NameBadges from '../components/NameBadges'
import { authorLabel, isTombstone, TOMBSTONE_TEXT } from '../lib/storyHelpers'
import { categorySidebarLabel } from '../lib/forumCategories'
import ShareBar from '../components/ShareBar'
import { promptShareTitle } from '../lib/share'
import { threadPath } from '../lib/urls'
import CritiqueGuide from '../components/CritiqueGuide'
import { firstCritiqueErrorText } from '../lib/critiqueRules'
import { noteStep } from '../lib/steps'
import { clearDraft, draftText, keepDraft } from '../lib/draftAutosave'
import { addQuote, goToBox } from '../lib/critiqueBox'

const PAGE_SIZE = 15

// A post is set like a book page: who and when in the margin, the words beside it.
const SPREAD = 'grid md:grid-cols-[11rem_minmax(0,44rem)] gap-x-14 gap-y-5'

// Report, Edit, Delete: there when wanted, silent until then.
const QUIET = 'min-h-10 text-[var(--color-ash)] hover:text-[var(--color-ember)] hover:underline underline-offset-4 cursor-pointer disabled:opacity-50'

const PROSE =
  'prose break-words [&_a]:text-[var(--color-ember)] [&_a]:underline [&_a]:underline-offset-4 [&_pre]:overflow-x-auto'

// Critique runs a little tighter than the fiction it answers.
const COMMENT_PROSE = `${PROSE} text-lg [&_p]:leading-[1.65]! [&_p:not(:last-child)]:mb-4!`

// A post shows what the editor's Preview showed (StoryMarkdown), without its HTML parser.
const POST_PLUGINS = [remarkGfm, remarkProseParagraphs, remarkUnderlineHighlight, remarkBreaks]

const REPLY_PROSE = `${PROSE} text-lg [&_p]:leading-[1.7]!`

// A blackletter initial, three lines deep.
const DROP_CAP =
  '[&>p:first-child]:first-letter:float-left [&>p:first-child]:first-letter:font-display [&>p:first-child]:first-letter:text-[8.7rem]' +
  ' [&>p:first-child]:first-letter:leading-[5.9rem] [&>p:first-child]:first-letter:pr-3' +
  ' [&>p:first-child]:first-letter:text-[var(--color-ember)]'

/** The opening of a post or entry: larger, with an initial when the first paragraph is long enough to wrap it. */
function openingProse(content) {
  const first = (content || '').trim().split(/\n/)[0]
  const initial = first.length > 200 && /^\p{L}/u.test(first)
  return `${PROSE} text-xl [&_p]:text-xl! [&_p]:leading-[1.75]! ${initial ? DROP_CAP : ''}`
}

/** A Ritual thread is titled with its whole prompt, so long titles step down in size. */
function titleSize(title = '') {
  if (title.length > 110) return 'text-[clamp(1.875rem,3.4vw,2.875rem)]! leading-[1.05]!'
  if (title.length > 60) return 'text-[clamp(2.25rem,4.8vw,3.75rem)]! leading-none!'
  return ''
}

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

  // What a member has written here stays on this device, under their name, until it is posted.
  const draftKey = (parentId) => userId && `reply_${userId}_${id}${parentId ? `_${parentId}` : ''}`
  const replyDraftKey = draftKey()
  useEffect(() => setReplyContent((now) => now || draftText(replyDraftKey)), [replyDraftKey])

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
      clearDraft(draftKey(vars?.parentId))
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
  // Where replies work on someone's own lines: Ritual entries, and First Lines & Snags.
  const marks = isRitual || thread?.category_id === 'crypt'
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
    setCommentFor(parentId); setCommentContent(draftText(draftKey(parentId))); setCommentError(null)
  }

  const writeCritique = (parentId, text) => {
    setCommentContent(text)
    keepDraft(draftKey(parentId), text)
    noteStep(userId, 'critique', 'started')
  }

  const writeReply = (text) => {
    setReplyContent(text)
    keepDraft(draftKey(), text)
    noteStep(userId, 'post', 'started')
  }

  const mayQuote = (p) => Boolean(userId) && p.author_id !== userId && !isSubmitting
  const quotingEntry = (entry) => {
    const open = commentFor === entry.id
    return {
      enabled: mayQuote(entry),
      onQuote: (quote) => {
        if (!open) openReply(entry.id)
        writeCritique(entry.id, addQuote(open ? commentContent : draftText(draftKey(entry.id)), quote))
      },
      onGoTo: () => {
        setFocusEntryId(null)
        if (!open) openReply(entry.id)
        goToBox(`critique-box-${entry.id}`)
      },
    }
  }
  const quotingOpening = {
    into: 'reply',
    onQuote: (quote) => writeReply(addQuote(replyContent, quote)),
    onGoTo: () => goToBox('reply-box'),
  }

  const authorName = (p) => p.profiles?.handle ? (
    <a href={`/u/${p.profiles.handle}/`} className="font-semibold hover:underline underline-offset-4">{authorLabel(p.profiles)}</a>
  ) : (
    <span className="font-semibold">{authorLabel(p.profiles)}</span>
  )

  // Who, what and when: the margin beside a post, a line above it on a phone.
  const margin = (p, label, children = null) => (
    <div className="flex flex-wrap md:flex-col items-baseline md:items-start gap-x-4 gap-y-0.5 text-[var(--color-ash)]">
      <span className="text-lg text-[var(--color-bone)]">{authorName(p)}</span>
      <NameBadges userId={p.author_id} />
      {label && <span>{label}</span>}
      <span>{timeAgo(p.created_at)}</span>
      {children}
    </div>
  )

  const postEditor = (p, { rows, label, save, kind = 'comment' }) => (
    <div className="flex flex-col gap-3">
      <TextEditor kind={kind} marks={marks && kind === 'comment'} label={label} value={editingPostText} onChange={setEditingPostText} rows={rows} />
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={!editingPostText.trim() || updatePostMutation.isPending}
          onClick={() => updatePostMutation.mutate({ postId: p.id, content: editingPostText })}
          className="btn btn-primary"
        >
          {updatePostMutation.isPending ? 'Saving…' : save}
        </button>
        <button
          type="button"
          onClick={() => { setEditingPostId(null); setEditingPostText('') }}
          className="btn"
        >
          Cancel
        </button>
      </div>
    </div>
  )

  // One critique, or an answer to one. Answers render inside it, so
  // collapsing hides the whole branch.
  const commentBlock = (p, { replyTo, children = [], childForm = null }) => {
    const isCollapsed = collapsed.has(p.id)
    const n = children.length
    return (
      <div key={p.id} id={`post-${p.id}`} className="group scroll-mt-24">
        <div className="flex flex-wrap items-center gap-x-3">
          {authorName(p)}
          <NameBadges userId={p.author_id} />
          <span className="text-[var(--color-ash)]">{timeAgo(p.created_at)}</span>
          {isCollapsed && n > 0 && (
            <span className="text-[var(--color-ash)]">{n} {n === 1 ? 'reply' : 'replies'}</span>
          )}
          <button
            type="button"
            onClick={() => toggleCollapsed(p.id)}
            aria-expanded={!isCollapsed}
            aria-label={isCollapsed ? 'Expand comment' : 'Collapse comment'}
            className="grid place-items-center w-10 h-10 -my-1 ml-auto -mr-2 text-[var(--color-ash)] hover:text-[var(--color-ember)] cursor-pointer"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`transition-transform ${isCollapsed ? '-rotate-90' : ''}`}>
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
        </div>
        {!isCollapsed && (
          <>
            {editingPostId === p.id ? (
              <div className="mt-2">{postEditor(p, { rows: 3, label: 'Edit comment', save: 'Save' })}</div>
            ) : (
              <div className={`${COMMENT_PROSE} quote-marks mt-1`}>
                <ReactMarkdown remarkPlugins={POST_PLUGINS}>{p.content}</ReactMarkdown>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-5 mt-1 text-xs text-[var(--color-ash)]">
              {replyTo && (
                <button type="button" onClick={() => openReply(replyTo)} className={QUIET}>Reply</button>
              )}
              <a href={`#post-${p.id}`} className={`${QUIET} inline-flex items-center`}>Permalink</a>
              {userId && p.author_id === userId && editingPostId !== p.id && (
                <>
                  <button
                    type="button"
                    onClick={() => { setEditingPostId(p.id); setEditingPostText(p.content || '') }}
                    className={QUIET}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm('Delete this comment forever?')) {
                        deletePostMutation.mutate(p.id)
                      }
                    }}
                    disabled={deletePostMutation.isPending}
                    className={QUIET}
                  >
                    Delete
                  </button>
                </>
              )}
              <button type="button" onClick={() => setReportTarget({ type: 'post', id: p.id })} className={QUIET}>Report</button>
              <span className="md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                <InlineModControls targetType="post" targetId={p.id} currentStatus={p.mod_status} authorId={p.author_id} />
              </span>
            </div>
            {(n > 0 || childForm) && (
              <div className="mt-4 pl-5 border-l border-[var(--color-line-hi)] flex flex-col gap-6">
                {children.map((c) => commentBlock(c, { replyTo }))}
                {childForm}
              </div>
            )}
          </>
        )}
      </div>
    )
  }

  const replyForm = (parentId, submit, placeholder, { guide = false } = {}) => (
    <form onSubmit={(e) => handleComment(e, parentId)} className="flex flex-col gap-4">
      {guide && <CritiqueGuide text={commentContent} />}
      <TextEditor
        id={`critique-box-${parentId}`}
        marks={marks}
        value={commentContent}
        onChange={(text) => writeCritique(parentId, text)}
        placeholder={placeholder}
        rows={3}
        disabled={isSubmitting}
      />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={isSubmitting} className="btn btn-primary">
          {isSubmitting ? 'Posting…' : submit}
        </button>
        <button type="button" onClick={() => { setCommentFor(null); setCommentError(null) }} className="btn">
          Cancel
        </button>
        {commentError && <span className="form-err text-[var(--color-ember)]">{commentError}</span>}
      </div>
    </form>
  )

  const replyBox = (parentId, { open, signedOut, submit, placeholder, guide = false }) =>
    session ? (
      commentFor === parentId ? (
        replyForm(parentId, submit, placeholder, { guide })
      ) : (
        <button type="button" onClick={() => openReply(parentId)} className="btn self-start">
          {open}
        </button>
      )
    ) : (
      <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('open-signin'))} className="btn self-start">
        {signedOut}
      </button>
    )

  if (loading) return (
    <p className="py-24 text-[var(--color-ash)]">Loading the thread…</p>
  )
  if (notFound) return (
    <div className="py-16 max-w-3xl">
      <h1 className="title mb-5">Thread lost to the void.</h1>
      <p className="text-xl mb-8">It may have been deleted.</p>
      <a href="/forum/" className="btn">Back to the Forum</a>
    </div>
  )
  if (loadFailure || !thread) return (
    <div className="max-w-3xl">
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
    const entryTitle = entry.title || `Entry ${focusIndex + 1}`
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
        eyebrow={`Midnight Ritual entry by ${authorLabel(entry.profiles)}`}
        title={entryTitle}
        lede={thread?.ritual_prompts?.body ? `\u201c${thread.ritual_prompts.body}\u201d` : null}
        exitLabel="Exit & Return to Critique"
        footerLeft={authorLabel(entry.profiles)}
        wordCount={entry.content?.trim().split(/\s+/).length || 0}
        onNext={next ? () => setFocusEntryId(next.id) : undefined}
        nextLabel={next ? `Next entry: ${next.title || `Entry ${focusIndex + 2}`}` : undefined}
      >
        <QuoteSelection {...quotingEntry(entry)}>
          <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]}>{entry.content}</ReactMarkdown>
        </QuoteSelection>
      </KindleReader>
    )
  }

  const threadTitle = isTombstone(thread) ? TOMBSTONE_TEXT : thread?.title
  const prompt = thread?.ritual_prompts
  const isThreadAuthor = Boolean(userId) && thread?.author_id === userId

  return (
    <div className="pt-4">
      <a href={isRitual ? '/forum/?cat=rituals' : '/forum/'} className="link inline-block py-2 mb-6">
        Back to {categorySidebarLabel({ id: thread?.category_id, name: thread?.categories?.name }) || 'the Forum'}
      </a>

      <header className="mb-14">
        {editingThreadTitle ? (
          <div className="flex flex-col gap-4 mb-6 max-w-4xl">
            <input
              value={threadTitleDraft}
              onChange={(e) => setThreadTitleDraft(e.target.value)}
              aria-label="Edit thread title"
              className="field text-xl!"
            />
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={!threadTitleDraft.trim() || updateThreadMutation.isPending}
                onClick={() => updateThreadMutation.mutate(threadTitleDraft)}
                className="btn btn-primary"
              >
                {updateThreadMutation.isPending ? 'Saving…' : 'Save title'}
              </button>
              <button type="button" onClick={() => setEditingThreadTitle(false)} className="btn">
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <h1 className={`title max-w-[62rem] break-words mb-5 ${titleSize(threadTitle)}`}>{threadTitle}</h1>
        )}

        {/* The title is the prompt, cut at 200 letters; only a longer prompt is shown again in full. */}
        {prompt?.body && prompt.body !== thread.title && (
          <blockquote className="text-2xl italic leading-[1.4] max-w-[44rem] mb-6">&ldquo;{prompt.body}&rdquo;</blockquote>
        )}

        <div className="flex flex-wrap items-center gap-x-6 text-[var(--color-ash)]">
          {prompt?.body && <span className="text-[var(--color-upside)]">Midnight Ritual prompt</span>}
          {prompt?.goes_live_at && (
            <span>
              {new Date(prompt.goes_live_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
            </span>
          )}
          <span>{activeReadersCount} {activeReadersCount === 1 ? 'writer reading' : 'writers reading'}</span>
          {!isRitual && isThreadAuthor && !editingThreadTitle && (
            <>
              <button
                type="button"
                onClick={() => { setEditingThreadTitle(true); setThreadTitleDraft(thread?.title || '') }}
                className={QUIET}
              >
                Edit title
              </button>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('Delete this entire thread and its replies forever?')) {
                    deleteThreadMutation.mutate()
                  }
                }}
                disabled={deleteThreadMutation.isPending}
                className={QUIET}
              >
                Delete thread
              </button>
            </>
          )}
          <button type="button" onClick={() => setReportTarget({ type: 'thread', id: thread?.id })} className={QUIET}>
            Report
          </button>
          {isThreadAuthor && thread?.mod_status && thread.mod_status !== 'live' && (
            <AppealButton modActionId={thread.id} targetType="thread" />
          )}
          {thread && <InlineModControls targetType="thread" targetId={thread.id} currentStatus={thread.mod_status} authorId={thread.author_id} />}
        </div>

        {prompt?.body && <ShareBar path={threadPath(thread.id)} title={promptShareTitle(prompt.body)} toSubreddit />}
      </header>

      {isRitual && (
        <div>
          {timeline.length === 0 && (
            <p className="text-xl">No entries yet.</p>
          )}
          {timeline.map((item) => {
            if (item.placeholder) {
              return (
                <article key={`ph-${item.placeholder.post_id}`} className={`${SPREAD} border-t border-[var(--color-line)] py-10`}>
                  <span className="text-[var(--color-upside)]">Under revision</span>
                  <p className="text-[var(--color-ash)]">
                    {item.placeholder.handle ? `@${item.placeholder.handle}’s` : 'This'} response is being revised with a mentor.
                  </p>
                </article>
              )
            }
            const entry = item.entry
            const i = item.index
            const comments = childrenOf[entry.id] || []
            return (
              <article key={entry.id} id={`post-${entry.id}`} className="border-t border-[var(--color-line)] pt-12 pb-16 scroll-mt-16">
                <h2 className="text-5xl sm:text-6xl break-words mb-8">
                  {entry.title || `Entry ${i + 1}`}
                </h2>
                <div className={SPREAD}>
                  {margin(entry, entry.title ? `Entry ${i + 1}` : null, (
                    <>
                      {entry.restored_at && <RestoredMarker />}
                      {entry.edited_at && <EditedMarker at={entry.edited_at} />}
                      {entry.mod_status === 'hidden' && <span className="text-[var(--color-upside)]">Under revision</span>}
                      <button
                        type="button"
                        onClick={() => setFocusEntryId(entry.id)}
                        className="btn mt-2 md:mt-4"
                        title="Read this entry in distraction-free Focus mode"
                      >
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
                        </svg>
                        Focus mode
                      </button>
                    </>
                  ))}

                  <div className="flex flex-col gap-6 min-w-0">
                    {entry.mod_status === 'hidden' && <RitualRevisionPanel entry={entry} />}
                    {editingEntryId !== entry.id && (
                      <QuoteSelection {...quotingEntry(entry)}>
                        <div className={openingProse(entry.content)}>
                          <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]}>{entry.content}</ReactMarkdown>
                        </div>
                      </QuoteSelection>
                    )}
                    {userId && entry.author_id === userId && (
                      <RitualEntryActions
                        entry={entry}
                        critiqueCount={comments.length}
                        onEditingChange={(on) => setEditingEntryId((cur) => (on ? entry.id : cur === entry.id ? null : cur))}
                        onChanged={() => queryClient.invalidateQueries({ queryKey: ['posts', id] })}
                        onThreadGone={() => window.location.replace('/forum/?cat=rituals')}
                      />
                    )}
                    <div className="flex flex-wrap items-center gap-x-5 text-xs">
                      <button type="button" onClick={() => setReportTarget({ type: 'post', id: entry.id })} className={QUIET}>
                        Report
                      </button>
                      <InlineModControls targetType="post" targetId={entry.id} currentStatus={entry.mod_status} authorId={entry.author_id} />
                      <StartRevision entry={entry} />
                    </div>

                    <section aria-label={`Critique of ${entry.title || `entry ${i + 1}`}`} className="mt-2 p-5 sm:p-8 rounded-md bg-[var(--color-surface)] flex flex-col gap-8">
                      <h3 className="text-xl">
                        {comments.length === 0 ? 'No critique yet' : `${comments.length} ${comments.length === 1 ? 'critique' : 'critiques'}`}
                      </h3>
                      {comments.map((c) => commentBlock(c, {
                        replyTo: c.id,
                        children: childrenOf[c.id] || [],
                        childForm: commentFor === c.id ? replyForm(c.id, 'Post reply', 'Reply to this critique…') : null,
                      }))}
                      {replyBox(entry.id, { open: 'Critique this entry', signedOut: 'Sign in to critique', submit: 'Post critique', placeholder: "What works, what doesn't, and why…", guide: entry.author_id !== userId })}
                    </section>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {!isRitual && posts.map((p, index) => {
        const isOpening = index === 0
        const postLabel = isOpening
          ? (isTombstone(thread) ? null : 'Original post')
          : `Reply ${index}`
        return (
          <article key={p.id} className={`${SPREAD} ${isOpening ? 'pb-12' : 'border-t border-[var(--color-line)] pt-8 pb-6'}`}>
            {margin(p, postLabel)}
            <div className="min-w-0">
              {editingPostId === p.id ? (
                postEditor(p, { rows: 5, label: 'Edit post', save: 'Save post', kind: isOpening ? 'story' : 'comment' })
              ) : (
                <QuoteSelection {...quotingOpening} enabled={isOpening && marks && !isTombstone(thread) && mayQuote(p)}>
                  <div className={isOpening ? openingProse(p.content) : `${REPLY_PROSE} ${marks ? 'quote-marks' : ''}`}>
                    <ReactMarkdown remarkPlugins={POST_PLUGINS}>{p.content}</ReactMarkdown>
                  </div>
                </QuoteSelection>
              )}
              <div className="flex flex-wrap items-center gap-x-5 mt-3 text-xs">
                {userId && p.author_id === userId && editingPostId !== p.id && (
                  <>
                    <button
                      type="button"
                      onClick={() => { setEditingPostId(p.id); setEditingPostText(p.content || '') }}
                      className={QUIET}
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
                        className={QUIET}
                      >
                        Delete
                      </button>
                    )}
                  </>
                )}
                <button type="button" onClick={() => setReportTarget({ type: 'post', id: p.id })} className={QUIET}>
                  Report
                </button>
                <InlineModControls targetType="post" targetId={p.id} currentStatus={p.mod_status} authorId={p.author_id} />
              </div>
            </div>
          </article>
        )
      })}

      {hasNextPage && (
        <div className={SPREAD}>
          <button type="button" className="btn md:col-start-2 justify-self-start" onClick={fetchNextPage} disabled={isFetchingNextPage}>
            {isFetchingNextPage ? 'Loading…' : 'Load more'}
          </button>
        </div>
      )}

      {isRitual ? (
        <div className={`${SPREAD} border-t border-[var(--color-line)] pt-12`}>
          <div className="md:col-start-2">
            <p className="mb-5">Entries are written against the prompt in the Midnight Ritual.</p>
            <a
              href={thread?.prompt_id ? `/?prompt=${encodeURIComponent(thread.prompt_id)}#midnight-ritual` : '/#midnight-ritual'}
              className="btn btn-primary"
            >
              Write an entry
            </a>
          </div>
        </div>
      ) : (
        <div className={`${SPREAD} border-t border-[var(--color-line)] mt-10 pt-12`}>
          <h2 className="text-4xl">Leave a reply</h2>
          {session ? (
            <form onSubmit={handleReply} className="min-w-0">
              <CommunityGuidelines />
              {/* "Opened" is the box being used, not drawn: it is on every thread, and
                  noting it on sight would record that a member read one. */}
              <div className="mb-5" onFocus={() => noteStep(userId, 'post', 'opened')}>
                <TextEditor
                  id="reply-box"
                  marks={marks}
                  value={replyContent}
                  onChange={writeReply}
                  placeholder="Write your reply…"
                  rows={5}
                  disabled={isSubmitting}
                />
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
                  {isSubmitting ? 'Posting…' : 'Post reply'}
                </button>
                {replyError && <span className="form-err text-[var(--color-ember)]">{replyError}</span>}
              </div>
            </form>
          ) : (
            <button
              type="button"
              className="btn btn-primary justify-self-start"
              onClick={() => window.dispatchEvent(new CustomEvent('open-signin'))}
            >
              Sign in to reply
            </button>
          )}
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
