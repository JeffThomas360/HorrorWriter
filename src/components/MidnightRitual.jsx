import { useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from './AuthContext'
import { ART } from '../lib/coverArt'
import { withProviders } from './Providers'
import { supabase } from '../supabaseClient'
import { formatSlot, isThisWeeks } from '../lib/ritualSchedule'
import { screenContent } from '../lib/screenContent'
import TranscribeButton from './TranscribeButton'
import TextEditor from './LazyTextEditor'
import {
  WORD_LIMIT,
  MIN_WORDS,
  countRitualWords,
  readLocalDraft,
  writeLocalDraft,
  clearLocalDraft,
  setSaveAfterSignin,
  takeSaveAfterSignin,
  fetchCurrentPrompt,
  fetchActivePrompts,
  fetchNextUnlock,
  fetchMyDraft,
  saveRitualDraft,
  shareRitualDraft,
  publishRitualToForum,
  fetchMyLatestEntryId,
  fetchEntryCounts,
} from '../lib/ritualDraft'
import { noteStep } from '../lib/steps'
import { openSignin } from '../lib/openSignin'

const ROTATING_FALLBACK_PROMPTS = [
  'The astronomer realized the stars were not burning out—something vast was standing between the telescope and the sky.',
  'Every year, the village buries a carved wooden effigy of the oldest resident. This year, the wood bled.',
  'You bought a blank VHS cassette at an estate sale. The footage is from inside your bedroom, filmed last night.',
  'For three weeks, your reflection in the bathroom mirror has been blinking half a second after you do.',
  'The radio emergency broadcast system activated at 3:17 AM. It repeated only three words: Do not look.',
]

/**
 * The Midnight Ritual home box: the five most recent weekly prompts.
 * Each prompt stays active for 5 weeks as new ones unlock weekly.
 * Writers can switch prompts, autosave drafts locally per channel, save to account,
 * and publish directly to the Forum for community feedback and critique.
 */
function MidnightRitual() {
  const { user, isLoading: authLoading } = useAuth()
  const [activePrompts, setActivePrompts] = useState(undefined)
  const [entryCounts, setEntryCounts] = useState({})
  const [nextUnlock, setNextUnlock] = useState(null)
  const [activeChannelIndex, setActiveChannelIndex] = useState(0)
  const [isWriting, setIsWriting] = useState(false)
  const [text, setText] = useState('')
  const [draftId, setDraftId] = useState(null)
  const [isPublishing, setIsPublishing] = useState(false)
  const [storyTitle, setStoryTitle] = useState('')
  const [status, setStatus] = useState({ kind: 'idle' }) // idle | saving | saved | needs-signin | error | published
  const savingRef = useRef(false)

  const channels = useMemo(() => {
    return Array.from({ length: 5 }, (_, i) => {
      const dbP = activePrompts?.[i]
      const freq = `CH 13.${i}`
      const isDbPrompt = Boolean(dbP?.id)
      // The newest prompt is only "this week's" for a week after its release.
      const fresh = !isDbPrompt || isThisWeeks(dbP.goes_live_at)
      const weekLabel = i === 0 ? (fresh ? 'This week' : 'Latest') : `Prompt ${i + 1} of 5`
      return {
        id: dbP?.id || `channel-${i}`,
        dbPromptId: dbP?.id || null,
        freq,
        name: weekLabel,
        prompt: dbP?.body || ROTATING_FALLBACK_PROMPTS[i],
        category: i === 0 ? (fresh ? "This week's prompt" : 'Latest prompt') : `Prompt ${i + 1}, still open`,
        // An older date on the newest prompt reads as an abandoned site.
        showLiveSince: isDbPrompt && Boolean(dbP.goes_live_at) && (i > 0 || fresh),
        isDbPrompt,
        goes_live_at: dbP?.goes_live_at,
      }
    })
  }, [activePrompts])

  const activeChannel = channels[activeChannelIndex] || channels[0]
  const wordCount = countRitualWords(text)
  const overLimit = wordCount > WORD_LIMIT
  const tooShort = wordCount < MIN_WORDS

  useEffect(() => {
    let alive = true
    // Reads featured prompt via fetchCurrentPrompt / fetchActivePrompts
    fetchCurrentPrompt().catch(() => {})
    fetchActivePrompts(5)
      .then((prompts) => {
        if (!alive) return
        const list = prompts || []
        // Anything typed before the real prompts arrived was kept under a stand-in's name.
        list.forEach((p, i) => {
          const early = readLocalDraft(`channel-${i}`)
          if (!early || readLocalDraft(p.id) !== null) return
          writeLocalDraft(p.id, early)
          clearLocalDraft(`channel-${i}`)
        })
        setActivePrompts(list)
        const requestedPrompt = typeof window !== 'undefined' && window.location?.search
          ? new URLSearchParams(window.location.search).get('prompt')
          : null
        const matchedIdx = requestedPrompt
          ? list.findIndex((p) => p?.id === requestedPrompt)
          : -1
        if (matchedIdx >= 0) {
          setActiveChannelIndex(matchedIdx)
          setIsWriting(true)
          const local = readLocalDraft(list[matchedIdx].id)
          if (local) setText(local)
        } else if (list[0]?.id && activeChannelIndex === 0) {
          const local = readLocalDraft(list[0].id)
          if (local) setText(local)
        }
      })
      .catch(() => alive && setActivePrompts([]))
    fetchNextUnlock().then((t) => alive && setNextUnlock(t))
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (!activePrompts?.length) return
    let alive = true
    fetchEntryCounts(activePrompts.map((p) => p.id)).then((c) => alive && setEntryCounts(c)).catch(() => {})
    return () => { alive = false }
  }, [activePrompts])

  // Load draft on mount / channel tune
  useEffect(() => {
    if (!activeChannel) return
    const local = readLocalDraft(activeChannel.id)
    if (local !== null) {
      setText(local)
    } else if (activeChannel.isDbPrompt && user) {
      fetchMyDraft(activeChannel.id, user.id).then((d) => {
        if (d?.content) setText(d.content)
        if (d?.id) setDraftId(d.id)
      })
    } else {
      setText('')
    }
  }, [activeChannelIndex, activeChannel?.id, user])

  const handleTune = (idx) => {
    if (activeChannel?.id && text) {
      writeLocalDraft(activeChannel.id, text)
    }
    setActiveChannelIndex(idx)
    const target = channels[idx]
    if (!target) return
    const local = readLocalDraft(target.id)
    setText(local ?? '')
    if (status.kind !== 'idle') setStatus({ kind: 'idle' })
  }

  const save = async (content) => {
    if (savingRef.current) return
    savingRef.current = true
    setStatus({ kind: 'saving' })
    try {
      if (activeChannel.isDbPrompt) {
        const savedId = await saveRitualDraft({ promptId: activeChannel.dbPromptId, userId: user.id, content })
        if (savedId) setDraftId(savedId)
        clearLocalDraft(activeChannel.id)
        setStatus({ kind: 'saved' })
        return savedId
      } else {
        writeLocalDraft(activeChannel.id, content)
        setStatus({ kind: 'saved', message: 'Saved on this device. Ready to publish to the Forum!' })
        return null
      }
    } catch (err) {
      setStatus({ kind: 'error', message: err.message })
      return null
    } finally {
      savingRef.current = false
    }
  }

  // Back from sign-in (including OAuth and passkey redirects): finish the save.
  useEffect(() => {
    if (activePrompts === undefined || !user || authLoading) return
    const flagged = takeSaveAfterSignin()
    if (!flagged) return

    const chIdx = channels.findIndex((c) => c.id === flagged)
    if (chIdx === -1) return
    if (chIdx !== activeChannelIndex) setActiveChannelIndex(chIdx)

    const local = readLocalDraft(flagged)
    if (!local || countRitualWords(local) === 0 || countRitualWords(local) > WORD_LIMIT) return
    setText(local)
    setIsWriting(true)
    // Written before they signed in, so handleChange had no member to note it for.
    noteStep(user.id, 'ritual', 'started')
    const targetChannel = channels[chIdx]
    if (targetChannel.isDbPrompt) {
      saveRitualDraft({ promptId: targetChannel.dbPromptId, userId: user.id, content: local })
        .then((id) => {
          if (id) setDraftId(id)
          clearLocalDraft(flagged)
          setStatus({ kind: 'saved' })
        })
        .catch((err) => setStatus({ kind: 'error', message: err.message }))
    }
  }, [activePrompts, user, authLoading, channels, activeChannelIndex])

  // However the box came to be open: the button, a link to this prompt, or sign-in.
  useEffect(() => {
    if (isWriting) noteStep(user?.id, 'ritual', 'opened')
  }, [isWriting, user?.id])

  const handleChange = (value) => {
    setText(value)
    noteStep(user?.id, 'ritual', 'started')
    if (activeChannel?.id) writeLocalDraft(activeChannel.id, value)
    if (status.kind !== 'idle') setStatus({ kind: 'idle' })
  }

  const handleSave = (e) => {
    e?.preventDefault()
    if (!activeChannel || wordCount === 0 || overLimit) return
    if (activeChannel.isDbPrompt && !user) {
      writeLocalDraft(activeChannel.id, text)
      setSaveAfterSignin(activeChannel.id)
      openSignin()
      setStatus({ kind: 'needs-signin' })
      return
    }
    save(text)
  }

  const handleStartPublish = () => {
    if (!activeChannel || wordCount === 0 || overLimit || tooShort) return
    if (!activeChannel.isDbPrompt) {
      setStatus({ kind: 'error', message: "This prompt isn't live yet. Save your draft; you can publish once it opens." })
      return
    }
    if (!user) {
      writeLocalDraft(activeChannel.id, text)
      setSaveAfterSignin(activeChannel.id)
      openSignin()
      setStatus({ kind: 'needs-signin', message: 'Sign in to publish your story for critique. Your draft is kept on this device.' })
      return
    }
    setIsPublishing(true)
  }

  const handleConfirmPublish = async () => {
    const trimmedTitle = storyTitle.trim()
    if (!trimmedTitle || trimmedTitle.length > 200 || !user || !activeChannel) return
    if (savingRef.current) return
    noteStep(user.id, 'ritual', 'submitted')
    savingRef.current = true
    setStatus({ kind: 'saving', message: 'Posting to the Forum…' })

    try {
      let threadId
      if (activeChannel.isDbPrompt) {
        const savedId = await saveRitualDraft({ promptId: activeChannel.dbPromptId, userId: user.id, content: text })
        const activeDraftId = savedId || draftId
        if (activeDraftId) {
          threadId = await shareRitualDraft({ draftId: activeDraftId, title: trimmedTitle })
        } else {
          threadId = await publishRitualToForum({
            title: trimmedTitle,
            content: text,
            promptId: activeChannel.dbPromptId,
          })
        }
      } else {
        throw new Error("This prompt isn't live yet, so it can't take entries.")
      }

      const entryId = await fetchMyLatestEntryId(threadId, user.id)
      await screenContent(supabase, 'post', entryId)
      clearLocalDraft(activeChannel.id)
      setStatus({ kind: 'published' })
      window.location.assign(`/forum/thread/${threadId}/${entryId ? `#post-${entryId}` : ''}`)
    } catch (err) {
      setStatus({ kind: 'error', message: err.message || 'Failed to publish draft.' })
    } finally {
      savingRef.current = false
    }
  }

  return (
    <section id="midnight-ritual" className="midnight-ritual my-16 scroll-mt-24">
      <div className="grid md:grid-cols-[minmax(0,17rem)_1fr] lg:grid-cols-[minmax(0,22rem)_1fr] gap-8 lg:gap-16 items-center">
        <div className="arch hidden md:block aspect-[3/4]">
          <img src={ART.bell.src} width="440" height="600" alt="" loading="lazy" />
        </div>

        <div>
          <h2 className="text-5xl lg:text-6xl mb-2">The Midnight Ritual</h2>
          <p className="text-[var(--color-ash)] mb-6">
            {activeChannel.showLiveSince
              ? `Live since ${formatSlot(activeChannel.goes_live_at)}. `
              : ''}
            {`${MIN_WORDS} to ${WORD_LIMIT} words to publish.`}
            {activeChannelIndex === 0 && nextUnlock && ` Next: ${formatSlot(nextUnlock)}.`}
          </p>

          <blockquote className="text-2xl lg:text-[2rem] italic leading-[1.35] mb-8 max-w-[34ch] lg:max-w-[38ch]">
            &ldquo;{activeChannel.prompt}&rdquo;
          </blockquote>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 mb-8">
            <button type="button" onClick={() => setIsWriting(!isWriting)} className="btn btn-primary btn-lg">
              {isWriting ? 'Close the editor' : 'Write your response'}
            </button>
            <p className="text-[var(--color-ash)] max-w-xs text-xs">
              Yours, not a machine’s. Keep it private, or post it and be told the truth.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Choose a prompt">
            {channels.map((ch, idx) => {
              const count = ch.dbPromptId ? entryCounts[ch.dbPromptId] || 0 : 0
              return (
                <button
                  key={ch.freq}
                  type="button"
                  onClick={() => handleTune(idx)}
                  aria-pressed={activeChannelIndex === idx}
                  aria-label={count ? `${ch.name}, ${count} ${count === 1 ? 'entry' : 'entries'}` : ch.name}
                  title={idx === 0 ? ch.category : `Prompt from ${idx} ${idx === 1 ? 'week' : 'weeks'} ago, still open`}
                  className="chip"
                >
                  {ch.name}{' '}
                  {count > 0 && <span aria-hidden="true" className="ml-2 font-semibold">{count}</span>}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {isWriting && (
        <form onSubmit={handleSave} className="mt-10 p-5 sm:p-8 rounded-md bg-[var(--color-surface)] flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <label htmlFor="ritual-text" className="font-mono text-xs text-[var(--color-text-secondary)]">
              Your response to prompt {activeChannelIndex + 1}
            </label>
            <span className={`font-mono text-xs font-bold ${overLimit ? 'text-[var(--color-ember)]' : 'text-[var(--color-upside)]'}`}>
              {wordCount} / {WORD_LIMIT} words
            </span>
          </div>

          {/* One editor per prompt: a shared one lets undo bring back the last prompt's text. */}
          <TextEditor
            key={activeChannel?.id}
            kind="ritual"
            id="ritual-text"
            value={text}
            onChange={handleChange}
            placeholder="Begin where the prompt ends…"
            rows={7}
          />

          <div>
            <TranscribeButton
              onTranscribed={(dictated) => handleChange(text ? `${text}\n\n${dictated}` : dictated)}
            />
          </div>

          {isPublishing ? (
            <div className="p-5 rounded-md bg-[var(--color-raised)] mt-2">
              <div className="flex items-center justify-between mb-2">
                <label htmlFor="ritual-title" className="font-mono text-xs text-[var(--color-upside)] font-bold">
                  Title your story:
                </label>
                <span className="font-mono text-xs text-[var(--color-text-secondary)]">Required (max 200 chars)</span>
              </div>
              <input
                id="ritual-title"
                type="text"
                value={storyTitle}
                onChange={(e) => setStoryTitle(e.target.value)}
                placeholder="Enter a story title…"
                maxLength={200}
                className="field mb-3"
              />
              <p className="font-serif italic text-xs text-[var(--color-text-secondary)] mb-4">
                Your piece will be published as an open critique thread under Midnight Rituals in the Forum. Community writers can read and comment on your submission.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsPublishing(false)}
                  disabled={status.kind === 'saving'}
                  className="btn"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmPublish}
                  disabled={!storyTitle.trim() || status.kind === 'saving'}
                  className="btn btn-primary"
                >
                  {status.kind === 'saving' ? 'Publishing…' : 'Post to the Forum →'}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-4 mt-2">
              <p role="status" className="font-mono text-xs text-[var(--color-text-secondary)]">
                {status.kind === 'idle' && (user ? 'Kept on this device until you save.' : 'Kept on this device. Sign in to save it to your account.')}
                {status.kind === 'idle' && wordCount > 0 && tooShort && ` ${MIN_WORDS - wordCount} more ${MIN_WORDS - wordCount === 1 ? 'word' : 'words'} to publish.`}
                {status.kind === 'saving' && (status.message || 'Saving…')}
                {status.kind === 'saved' && (status.message || 'Saved to your account. Only you can see it.')}
                {status.kind === 'published' && 'Published! Taking you to the Forum…'}
                {status.kind === 'needs-signin' && (status.message || 'Sign in to save. Your draft is kept on this device and saves as soon as you’re in.')}
                {status.kind === 'error' && <span className="text-[var(--color-ember)]">{status.message}</span>}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={wordCount === 0 || overLimit || status.kind === 'saving'}
                  className="btn"
                >
                  Save draft
                </button>
                <button
                  type="button"
                  onClick={handleStartPublish}
                  disabled={wordCount === 0 || overLimit || tooShort || status.kind === 'saving'}
                  className="btn btn-primary"
                >
                  Publish for Critique →
                </button>
              </div>
            </div>
          )}
        </form>
      )}
    </section>
  )
}

export default withProviders(MidnightRitual)
