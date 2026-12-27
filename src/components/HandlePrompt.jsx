import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from './AuthContext'
import { withProviders } from './Providers'
import {
  HANDLE_RE, tidyHandle, isPlaceholderHandle,
  handleSettledFor, settleHandle, fetchHandleNeeded, chooseHandle,
} from '../lib/handleChoice'
import { ART } from '../lib/coverArt'

/**
 * "Choose your handle": the first step for a new member, and a one-time question
 * for a member whose handle was generated from their email address.
 *
 * Unlike PasskeyPrompt and ArrivalPrompt this IS a gate. It covers the page and
 * makes the rest of it inert until the member chooses, keeps their handle, or
 * signs out. Help and the House Rules stay readable, and the sign-in callback
 * page is left alone.
 *
 * It renders nothing on the server and on its first client render, and asks the
 * server only after mount, so hydration always matches. Hooks all run before the
 * early return. If the check fails, nothing is shown and nothing is remembered:
 * a failed check never locks a member out, and never excuses them either.
 */

const OPEN_PATHS = ['/auth/', '/help/', '/rules/']
const BEHIND = ['header', '#mobile-menu', 'main', 'footer']

const RULE = '3 to 30 characters: letters, numbers, dots, hyphens or underscores.'

function HandlePrompt() {
  const { user, profile, isLoading, refreshProfile } = useAuth()
  const userId = user?.id ?? null
  const [needed, setNeeded] = useState(false)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const inputRef = useRef(null)

  useEffect(() => {
    if (isLoading || !userId) {
      setNeeded(false)
      return
    }
    if (OPEN_PATHS.some((p) => window.location.pathname.startsWith(p))) return
    if (handleSettledFor(userId)) return
    let stale = false
    fetchHandleNeeded().then((answer) => {
      if (stale) return
      if (answer === true) setNeeded(true)
      // Only a clear "no" is remembered. An unanswered check is asked again on the next page.
      else if (answer === false) settleHandle(userId)
    })
    return () => { stale = true }
  }, [isLoading, userId])

  const showing = Boolean(userId && needed && profile)

  // While the question is up, nothing behind it can be reached.
  useEffect(() => {
    if (!showing) return
    const behind = BEHIND.map((sel) => document.querySelector(sel)).filter(Boolean)
    behind.forEach((el) => el.setAttribute('inert', ''))
    inputRef.current?.focus()
    return () => behind.forEach((el) => el.removeAttribute('inert'))
  }, [showing])

  async function finish(save) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await save()
      settleHandle(userId)
      await refreshProfile()
      setNeeded(false)
    } catch (err) {
      const taken = err?.code === '23505' || /duplicate/i.test(err?.message ?? '')
      setError(taken
        ? 'That handle is taken. Try another.'
        : 'That didn’t save. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  function onSubmit(e) {
    e.preventDefault()
    if (!HANDLE_RE.test(value)) {
      setError(`A handle needs ${RULE}`)
      return
    }
    // A display name made from their email address, or the "Writer" placeholder,
    // was never theirs: it follows the handle. One they set themselves is kept.
    const emailName = user?.email ? user.email.split('@')[0] : null
    const current = profile?.display_name
    const displayName = !current || current === 'Writer' || current === emailName ? value : undefined
    finish(() => chooseHandle({ userId, handle: value, displayName }))
  }

  if (!showing) return null

  const current = profile.handle
  const fromEmail = Boolean(current) && !isPlaceholderHandle(current)

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="handle-prompt-heading"
      className="fixed inset-0 z-[90] overflow-y-auto bg-[var(--color-void)]"
    >
      <div className="mx-auto grid min-h-full max-w-5xl items-center gap-16 px-6 py-10 md:grid-cols-[1fr_auto]">
        <div className="max-w-md">
          <h2 id="handle-prompt-heading" className="text-5xl sm:text-6xl">
            Choose your handle
          </h2>
          <p className="mt-5">
            Pick a name you&rsquo;d be proud to see on a horror story. It&rsquo;s how other writers will know you,
            beside everything you write here. You can change it later in your profile.
          </p>
          {fromEmail && (
            <p className="mt-4">
              Your handle is @{current} at the moment. It was made from your email address,
              so please choose one of your own.
            </p>
          )}

          <form className="mt-8 flex flex-col gap-2" onSubmit={onSubmit} noValidate>
            <label htmlFor="handle-prompt-input">
              Handle
            </label>
            {/* The focus ring is drawn on this box, so it wraps the @ as well as the field. */}
            <div className="field flex items-center p-0! focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-[var(--color-ember)]">
              <span aria-hidden="true" className="pl-4 text-[var(--color-ash)]">@</span>
              <input
                id="handle-prompt-input"
                ref={inputRef}
                type="text"
                inputMode="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={30}
                value={value}
                onChange={(e) => { setValue(tidyHandle(e.target.value)); setError(null) }}
                aria-describedby="handle-prompt-rule"
                aria-invalid={error ? 'true' : undefined}
                style={{ outline: 'none' }}
                className="min-h-[48px] w-full bg-transparent px-1.5"
              />
            </div>
            <p id="handle-prompt-rule" className="text-xs text-[var(--color-ash)]">{RULE}</p>
            {error && (
              <p role="alert" className="text-[var(--color-ember)]">{error}</p>
            )}

            <div className="mt-4">
              <button
                type="submit"
                disabled={busy || value.length === 0}
                className="btn btn-primary btn-lg"
              >
                {busy ? 'Saving…' : 'Continue'}
              </button>
            </div>
          </form>

          <div className="mt-8 flex flex-wrap items-center gap-x-6 text-xs text-[var(--color-ash)]">
            <span>
              Not now?{' '}
              <button
                type="button"
                onClick={() => supabase?.auth.signOut()}
                className="link min-h-11 cursor-pointer"
              >
                Sign out
              </button>
            </span>
            <a href="/help/" className="link py-2">Help</a>
          </div>
        </div>
        <div className="arch hidden aspect-[3/5] w-72 md:block lg:w-88">
          <img src={ART.door.src} alt="" loading="lazy" />
        </div>
      </div>
    </div>
  )
}

export default withProviders(HandlePrompt)
