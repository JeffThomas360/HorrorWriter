import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from './AuthContext'
import { withProviders } from './Providers'
import {
  HANDLE_RE, tidyHandle, isPlaceholderHandle,
  handleSettledFor, settleHandle, fetchHandleNeeded, chooseHandle, keepHandle,
} from '../lib/handleChoice'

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

const BUTTON =
  'inline-flex items-center justify-center font-mono text-sm px-5 min-h-[44px] border cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed'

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
  const canKeep = Boolean(current) && !isPlaceholderHandle(current)

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="handle-prompt-heading"
      className="fixed inset-0 z-[90] overflow-y-auto bg-[var(--color-void)]"
    >
      <div className="mx-auto flex min-h-full max-w-md flex-col justify-center px-6 py-10">
        <h2 id="handle-prompt-heading" className="font-serif text-3xl font-black text-[var(--color-bone)]">
          Choose your handle
        </h2>
        <p className="mt-3 font-serif text-base leading-relaxed text-[var(--color-ash)]">
          This is the name other writers see beside your stories and critiques, like a pen name.
          You can change it later in your profile.
        </p>
        {canKeep && (
          <p className="mt-3 font-serif text-base leading-relaxed text-[var(--color-ash)]">
            Your handle is @{current} at the moment. It was made from your email address,
            so you may want a different one.
          </p>
        )}

        <form className="mt-6 flex flex-col gap-3" onSubmit={onSubmit} noValidate>
          <label htmlFor="handle-prompt-input" className="font-mono text-sm text-[var(--color-bone)]">
            Handle
          </label>
          {/* The focus ring is drawn on this box, so it wraps the @ as well as the field. */}
          <div className="flex min-h-[48px] items-center border border-[var(--color-line-hi)] bg-[var(--color-surface)] focus-within:border-[var(--color-ember)] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--color-ember)]">
            <span aria-hidden="true" className="pl-3 font-mono text-base text-[var(--color-ash)]">@</span>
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
              className="min-h-[48px] w-full bg-transparent px-2 font-mono text-base text-[var(--color-bone)]"
            />
          </div>
          <p id="handle-prompt-rule" className="font-serif text-sm text-[var(--color-ash)]">{RULE}</p>
          {error && (
            <p role="alert" className="font-serif text-sm text-[var(--color-ember)]">{error}</p>
          )}

          <div className="mt-2 flex flex-wrap gap-3">
            <button
              type="submit"
              disabled={busy || value.length === 0}
              className={`${BUTTON} border-[var(--color-ember)] text-[var(--color-ember)] hover:bg-[var(--color-ember)] hover:text-[var(--color-void)]`}
            >
              {busy ? 'Saving…' : 'Continue'}
            </button>
            {canKeep && (
              <button
                type="button"
                disabled={busy}
                onClick={() => finish(() => keepHandle(userId))}
                className={`${BUTTON} border-[var(--color-line-hi)] text-[var(--color-bone)] hover:border-[var(--color-ember)] hover:text-[var(--color-ember)]`}
              >
                Keep @{current}
              </button>
            )}
          </div>
        </form>

        <p className="mt-8 font-serif text-sm text-[var(--color-ash)]">
          Not now?{' '}
          <button
            type="button"
            onClick={() => supabase?.auth.signOut()}
            className="min-h-[44px] cursor-pointer underline hover:text-[var(--color-ember)]"
          >
            Sign out
          </button>
          {' · '}
          <a href="/help/" className="underline hover:text-[var(--color-ember)]">Help</a>
        </p>
      </div>
    </div>
  )
}

export default withProviders(HandlePrompt)
