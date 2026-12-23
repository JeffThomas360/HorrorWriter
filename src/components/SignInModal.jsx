import { useState, useEffect } from 'react'
import { supabase } from '../supabaseClient'
import { signInWithPasskey, prefetchPasskeyChallenge } from '../lib/passkey'
import { rememberReturnPath } from '../lib/returnPath'
import { MIN_AGE, PASSED, BLOCKED, meetsMinimumAge, selectableYears, readGate, writeGate } from '../lib/ageGate'
import Turnstile from './Turnstile'
import { TURNSTILE_FAILED } from '../lib/turnstile'
import { markEmailLinkRequested } from '../lib/passkeyPrompt'
import { noteJoinStep } from '../lib/steps'

// What a stranger is told after asking for a link. It must read the same whether or
// not the address has an account, so it never says which.
const LINK_ON_ITS_WAY = 'If that email has an account, a sign-in link is on its way. Check your inbox (and spam).'
// Account creation (age gate passed) always sends a link, so it can say so plainly.
const LINK_SENT = 'Link sent. Check your inbox (and spam) and click it to sign in.'

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
]

const DISPOSABLE_DOMAINS = [
  'mailinator.com', 'yopmail.com', '10minutemail.com', 'tempmail.com',
  'guerrillamail.com', 'sharklasers.com', 'dispostable.com', 'getairmail.com'
]

const getEmailCookie = () => {
  if (typeof document === 'undefined') return ''
  const match = document.cookie.match(/(?:^|; )hw_last_email=([^;]*)/)
  return match ? decodeURIComponent(match[1]) : ''
}

const saveEmailCookie = (emailToSave) => {
  if (typeof document === 'undefined') return
  document.cookie = `hw_last_email=${encodeURIComponent(emailToSave)}; max-age=${60 * 60 * 24 * 365}; path=/; SameSite=Strict`
}

// The switch between Join and Sign in, and the collapsed email option: full-size
// tap targets (44px), not small text links.
const SWITCH_CLASS = 'inline-flex items-center justify-center min-h-11 px-3 underline cursor-pointer bg-transparent'

// The Join screen is coming up. A browser that passed the age check before isn't asked
// again, so it counts as past it. (Google on a browser with no verdict comes this way
// too, returning members included: until they sign in there is no telling them apart.)
function noteJoinOpened() {
  const verdict = readGate()
  if (verdict === BLOCKED) return
  noteJoinStep('opened')
  if (verdict === PASSED) noteJoinStep('age_passed')
}

// `initialMode` is the screen it opens on: 'signup' (Join) or 'signin'.
export default function SignInModal({ isOpen, onClose, initialMode = 'signin' }) {
  const [email, setEmail] = useState('')
  const [honeypot, setHoneypot] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isPasskeySubmitting, setIsPasskeySubmitting] = useState(false)
  const [isGoogleSubmitting, setIsGoogleSubmitting] = useState(false)
  const [message, setMessage] = useState(null)
  const [error, setError] = useState(null)

  // Age gate. `null` until the client reads storage, so SSR renders nothing
  // that assumes a verdict either way.
  const [gate, setGate] = useState(null)
  // 'signin' needs no gate: passkeys and a create-off email link only reach
  // existing accounts. 'signup' shows the gate until this browser has passed,
  // then the Join screen.
  const [mode, setMode] = useState(initialMode)
  const [showEmail, setShowEmail] = useState(false)
  const [birthMonth, setBirthMonth] = useState('')
  const [birthYear, setBirthYear] = useState('')
  const [gateError, setGateError] = useState(null)
  // Turnstile token for the email link. Good for one send: `captchaKey` is bumped
  // after each attempt so the widget issues a fresh one.
  const [captchaToken, setCaptchaToken] = useState(null)
  const [captchaKey, setCaptchaKey] = useState(0)
  // The widget itself is broken (script blocked, errored, timed out): it will never
  // give a token. The send is then allowed without one, and Supabase Auth's captcha,
  // once enabled, is what refuses it. Otherwise a blocked script would silently lock
  // a member out of the one way back in.
  const [widgetFailed, setWidgetFailed] = useState(false)

  // The email form (and the widget inside it) is on screen only in these views.
  const emailFormShown = isOpen && showEmail && gate !== BLOCKED && (gate === PASSED || mode === 'signin')

  // A token (or a failure) belongs to a mounted widget. When the form goes away (age
  // gate, close) the widget goes with it, and neither may outlive it.
  useEffect(() => {
    if (!emailFormShown) {
      setCaptchaToken(null)
      setWidgetFailed(false)
    }
  }, [emailFormShown])

  function handleToken(token) {
    setCaptchaToken(token)
    // A widget that recovers on its own (it retries) takes its own warning back.
    if (token) {
      setWidgetFailed(false)
      setError((current) => (current === TURNSTILE_FAILED ? null : current))
    }
  }

  function handleWidgetFail() {
    setWidgetFailed(true)
    setError(TURNSTILE_FAILED)
  }

  // Load email cookie and the stored age verdict only on client mount
  useEffect(() => {
    setEmail(getEmailCookie())
    setGate(readGate())
  }, [])

  const enableGoogle = import.meta.env.VITE_ENABLE_GOOGLE_LOGIN === 'true'

  // Close on Escape key
  useEffect(() => {
    const handleEsc = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handleEsc)
    return () => window.removeEventListener('keydown', handleEsc)
  }, [onClose])

  // Listen for Google Auth postMessages from the popup
  useEffect(() => {
    const handleMessage = (e) => {
      if (e.origin !== window.location.origin) return
      if (e.data?.type === 'AUTH_SUCCESS') {
        setIsGoogleSubmitting(false)
        onClose()
      } else if (e.data?.type === 'AUTH_FAILURE') {
        setIsGoogleSubmitting(false)
        setError(e.data.message || 'Google sign-in failed.')
      }
    }
    window.addEventListener('message', handleMessage)
    return () => window.removeEventListener('message', handleMessage)
  }, [onClose])

  // Start the passkey handshake as soon as the modal opens, so the button
  // click goes straight to the device instead of waiting on a cold function.
  useEffect(() => {
    if (isOpen && gate !== BLOCKED) prefetchPasskeyChallenge()
  }, [isOpen, gate])

  // Open on the screen asked for; reset everything when the modal closes.
  useEffect(() => {
    if (isOpen) {
      setMode(initialMode)
      if (initialMode === 'signup') noteJoinOpened()
    } else {
      setEmail(getEmailCookie())
      setError(null)
      setMessage(null)
      setShowEmail(false)
    }
  }, [isOpen, initialMode])

  if (!isOpen) return null

  const anyBusy = isSubmitting || isPasskeySubmitting || isGoogleSubmitting
  // The Join screen: asked to sign up, and past the birth-date check.
  const joining = mode === 'signup' && gate === PASSED

  // The birth date is used to compute a verdict and then dropped. It is never
  // stored, never sent anywhere: keeping the birth date of someone rejected as
  // under-age would be collecting a child's personal information.
  const handleAgeSubmit = (e) => {
    e.preventDefault()
    const year = parseInt(birthYear, 10)
    const month = parseInt(birthMonth, 10)

    if (!birthYear || !birthMonth) {
      setGateError('Select a month and year.')
      return
    }
    if (meetsMinimumAge(year, month, new Date())) {
      writeGate(PASSED)
      setGate(PASSED)
      setGateError(null)
      noteJoinStep('age_passed')
    } else {
      writeGate(BLOCKED)
      setGate(BLOCKED)
    }
    setBirthMonth('')
    setBirthYear('')
  }

  const handlePasskey = async () => {
    setIsPasskeySubmitting(true)
    setError(null)
    setMessage(null)
    try {
      await signInWithPasskey()
      onClose()
    } catch (err) {
      const msg = err?.message || ''
      if (/rp\.?id|cannot be used with the current origin/i.test(msg)) {
        setError('Passkeys only work on horrorwriter.org. Use Google or the email link here.')
      } else if (err?.name === 'NotAllowedError') {
        setError('Passkey sign-in was cancelled or timed out.')
      } else {
        setError(msg || 'Passkey sign-in failed.')
      }
    } finally {
      setIsPasskeySubmitting(false)
    }
  }

  const handleGoogleSignIn = async () => {
    // Google creates an account silently for a new address, so it is a
    // sign-up path: a browser that hasn't passed the gate takes it first.
    if (gate !== PASSED) {
      setMode('signup')
      noteJoinOpened()
      return
    }
    if (joining) noteJoinStep('method_chosen')
    setIsGoogleSubmitting(true)
    setError(null)
    setMessage(null)
    if (!supabase) {
      setError('Supabase is not connected yet.')
      setIsGoogleSubmitting(false)
      return
    }
    rememberReturnPath()
    // Open the popup NOW, inside the click. Opened after the await below,
    // Safari, Firefox and most phones treat it as unrequested and block it.
    const width = 500, height = 650
    const left  = window.screen.width  / 2 - width  / 2
    const top   = window.screen.height / 2 - height / 2
    let win = null
    try {
      win = window.open(
        'about:blank',
        'google_signin',
        `width=${width},height=${height},left=${left},top=${top},status=no,resizable=yes,scrollbars=yes`
      )
    } catch {
      win = null
    }
    try {
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          skipBrowserRedirect: true,
          redirectTo: window.location.origin + '/auth/callback',
          // Always show Google's account chooser; otherwise it silently reuses
          // the last account, and members with several can't pick another.
          queryParams: { prompt: 'select_account' },
        }
      })
      if (error) throw error
      if (!data?.url) throw new Error('OAuth URL not returned.')

      if (win && !win.closed) {
        win.location.href = data.url
      } else {
        // Popup blocked anyway: do it in this tab. /auth/callback brings the
        // writer back to this page afterwards.
        window.location.assign(data.url)
      }
    } catch (err) {
      try { win?.close() } catch {}
      setError(err.message || 'Failed to initiate Google sign-in.')
      setIsGoogleSubmitting(false)
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setIsSubmitting(true)
    setError(null)
    setMessage(null)

    // A bot filled the hidden field: send nothing, leave no marker, and answer exactly as
    // a real send would for this gate, so it can't tell it was caught.
    if (honeypot.trim()) {
      setTimeout(() => {
        setMessage(gate === PASSED ? LINK_SENT : LINK_ON_ITS_WAY)
        setIsSubmitting(false)
      }, 500)
      return
    }

    // Again here: the email field may have been opened on the sign-in screen.
    if (joining) noteJoinStep('method_chosen')

    // The button is disabled without a token (unless the widget failed); this covers a
    // submit that gets around it.
    if (!captchaToken && !widgetFailed) {
      setIsSubmitting(false)
      return
    }

    const domain = email.split('@')[1]?.toLowerCase().trim()
    if (DISPOSABLE_DOMAINS.includes(domain)) {
      setError('Temporary or disposable email addresses are not allowed.')
      setIsSubmitting(false)
      return
    }

    if (!supabase) {
      setError('Supabase is not connected yet.')
      setIsSubmitting(false)
      return
    }

    try {
      saveEmailCookie(email)
      rememberReturnPath()
      // Only a browser that has passed the gate may create an account by email;
      // otherwise the link can only sign in to an account that already exists.
      // `via=email` tells /auth/callback this was an email-link sign-in, so it can
      // leave the add-a-passkey nudge. Supabase Auth verifies `captchaToken` once
      // captcha is enabled for the project; the check here is only a convenience.
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: {
          emailRedirectTo: window.location.origin + '/auth/callback?via=email',
          shouldCreateUser: gate === PASSED,
          // Absent, not undefined, after a widget failure: the server decides.
          ...(captchaToken ? { captchaToken } : {}),
        }
      })
      if (error && (error.code === 'otp_disabled' || /signups not allowed/i.test(error.message || ''))) {
        // An address with no account must look exactly like one with an account.
        setMessage(LINK_ON_ITS_WAY)
        return
      }
      if (error && /captcha/i.test(error.message || '')) {
        setError(TURNSTILE_FAILED)
        return
      }
      // GoTrue's per-address limit ("you can only request this after N seconds") fires
      // only for an address that already has an account, when account creation is off.
      // Raw, it would reveal that; a link really was sent a moment ago, so say so.
      if (error && gate !== PASSED && /only request this after/i.test(error.message || '')) {
        // A link did go out inside the window, so this browser did ask for one.
        markEmailLinkRequested()
        setMessage(LINK_ON_ITS_WAY)
        return
      }
      if (error) throw error
      // A link is on its way: /auth/callback will only offer the add-a-passkey nudge to
      // a browser that asked for one (the honeypot path above never reaches here).
      markEmailLinkRequested()
      setMessage(gate === PASSED ? LINK_SENT : LINK_ON_ITS_WAY)
    } catch (err) {
      setError(err.message)
    } finally {
      setIsSubmitting(false)
      // The token was spent on this attempt; ask the widget for a new one.
      setCaptchaToken(null)
      setCaptchaKey((k) => k + 1)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-[#000]/80 flex items-center justify-center p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="modal-content w-full max-w-md bg-[var(--color-bg-surface)] border border-[var(--color-line)] p-8 relative vintage-border" onClick={e => e.stopPropagation()}>
        <button className="absolute top-4 right-4 text-2xl text-[var(--color-text-secondary)] hover:text-[var(--color-bone)] cursor-pointer" onClick={onClose} aria-label="Close modal">×</button>

        {gate === BLOCKED && (
          <div className="text-center">
            <h2 className="text-2xl font-serif mb-3">You can&rsquo;t join <em className="text-[var(--color-ember)] not-italic">yet</em></h2>
            <p className="text-sm font-serif text-[var(--color-text-secondary)] leading-relaxed">
              You must be at least {MIN_AGE} to join Horror Writer. Come back when the years have caught up.
            </p>
            <p className="text-xs font-serif text-[var(--color-text-secondary)] mt-6">
              The <a href="/rules/" className="underline hover:text-[var(--color-ember)]" onClick={onClose}>House Rules</a> explain why.
            </p>
          </div>
        )}

        {gate !== BLOCKED && gate !== PASSED && mode === 'signup' && (
          <div>
            <div className="mb-6 text-center">
              <h2 className="text-2xl font-serif mb-2">Before you <em className="text-[var(--color-ember)] not-italic">join</em></h2>
              <p className="text-xs text-[var(--color-text-secondary)] font-serif">When were you born?</p>
              {gateError && <div className="text-[var(--color-ember)] text-xs mt-3 font-mono">{gateError}</div>}
            </div>

            <form onSubmit={handleAgeSubmit} className="flex flex-col gap-4">
              <div className="flex gap-3">
                <div className="flex flex-col gap-2 flex-1">
                  <label htmlFor="birth-month" className="text-xs font-mono text-[var(--color-text-secondary)]">Month</label>
                  <select
                    id="birth-month"
                    value={birthMonth}
                    onChange={e => setBirthMonth(e.target.value)}
                    className="bg-[var(--color-bg-primary)] text-[var(--color-text-primary)] border border-[var(--color-line)] px-3 py-2 text-sm focus:border-[var(--color-accent-crimson)] focus:outline-none"
                  >
                    <option value="">—</option>
                    {MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
                  </select>
                </div>
                <div className="flex flex-col gap-2 flex-1">
                  <label htmlFor="birth-year" className="text-xs font-mono text-[var(--color-text-secondary)]">Year</label>
                  <select
                    id="birth-year"
                    value={birthYear}
                    onChange={e => setBirthYear(e.target.value)}
                    className="bg-[var(--color-bg-primary)] text-[var(--color-text-primary)] border border-[var(--color-line)] px-3 py-2 text-sm focus:border-[var(--color-accent-crimson)] focus:outline-none"
                  >
                    <option value="">—</option>
                    {selectableYears().map(y => <option key={y} value={y}>{y}</option>)}
                  </select>
                </div>
              </div>

              <button
                type="submit"
                className="w-full bg-[var(--color-text-primary)] text-[var(--color-bg-primary)] font-mono text-xs py-3 hover:bg-white cursor-pointer"
              >
                Continue
              </button>
            </form>

            <p className="text-center text-xs text-[var(--color-text-secondary)] mt-6 font-serif">
              We use this once, to check you are old enough. It is not stored.
            </p>
            <p className="text-center text-xs font-serif mt-3">
              <button
                type="button"
                onClick={() => setMode('signin')}
                className={`${SWITCH_CLASS} text-[var(--color-text-secondary)] hover:text-[var(--color-ember)]`}
              >
                Already a member? Sign in
              </button>
            </p>
          </div>
        )}

        {gate !== BLOCKED && (gate === PASSED || mode === 'signin') && (<>
        <div className="mb-6 text-center">
          {joining ? (
            <h2 className="text-2xl font-serif mb-2">Join <em className="text-[var(--color-ember)] not-italic">Horror Writer</em></h2>
          ) : (
            <h2 className="text-2xl font-serif mb-2">Sign <em className="text-[var(--color-ember)] not-italic">in</em></h2>
          )}
          <p className="text-xs text-[var(--color-text-secondary)] font-serif">{joining ? 'Free, and no password needed.' : 'No password needed.'}</p>
          {error   && <div className="text-[var(--color-ember)] text-xs mt-3 font-mono">{error}</div>}
          {message && <div className="text-[var(--color-text-primary)] text-xs mt-3 font-mono">{message}</div>}
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div style={{ position: 'absolute', left: '-5000px' }} aria-hidden="true">
            <input
              type="text"
              name="website_url_hp"
              value={honeypot}
              onChange={e => setHoneypot(e.target.value)}
              tabIndex="-1"
              autoComplete="off"
            />
          </div>

          {enableGoogle && (
            <button
              type="button"
              className="w-full bg-[var(--color-text-primary)] text-[var(--color-bg-primary)] font-mono text-xs py-3 flex items-center justify-center gap-2 hover:bg-white cursor-pointer"
              onClick={handleGoogleSignIn}
              disabled={anyBusy}
            >
              <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09zM12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23zM5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63zM12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
              </svg>
              {isGoogleSubmitting ? 'Opening Google…' : 'Continue with Google'}
            </button>
          )}

          {/* A newcomer has no passkey yet; it is offered after their first sign-in. */}
          {!joining && (
            <button
              type="button"
              onClick={handlePasskey}
              disabled={anyBusy}
              className="w-full border border-[var(--color-line)] text-[var(--color-text-primary)] font-mono text-xs py-3 flex items-center justify-center gap-2 cursor-pointer hover:border-[var(--color-ember)]"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/>
                </svg>
              {isPasskeySubmitting ? 'Awaiting your device…' : 'Sign in with passkey'}
            </button>
          )}

          {/* Email link: below the main buttons, opened on request. */}
          {showEmail ? (
            <div className="flex flex-col gap-2 border-t border-[var(--color-line)] pt-4">
              <label htmlFor="email" className="text-xs font-mono text-[var(--color-text-secondary)]">Email Address</label>
              <input
                id="email"
                type="email"
                autoComplete="email webauthn"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="writer@thedark.com"
                required
                autoFocus
                className="bg-[var(--color-bg-primary)] text-[var(--color-text-primary)] border border-[var(--color-line)] px-3 py-2 text-sm focus:border-[var(--color-accent-crimson)] focus:outline-none"
              />
              <Turnstile action="email_link" onToken={handleToken} onFail={handleWidgetFail} resetKey={captchaKey} />
              <button
                type="submit"
                className="w-full border border-[var(--color-line)] text-[var(--color-text-primary)] font-mono text-xs py-3 cursor-pointer hover:border-[var(--color-ember)] disabled:opacity-40 disabled:cursor-not-allowed"
                disabled={anyBusy || (!captchaToken && !widgetFailed)}
              >
                {isSubmitting ? 'Sending…' : joining ? 'Email me a link to join' : 'Email me a sign-in link'}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setShowEmail(true)
                if (joining) noteJoinStep('method_chosen')
              }}
              disabled={anyBusy}
              className="w-full min-h-11 border border-[var(--color-line)] text-[var(--color-text-primary)] font-mono text-xs py-3 flex items-center justify-center gap-2 cursor-pointer hover:border-[var(--color-ember)]"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="5" width="18" height="14" rx="1" />
                <path d="M3 7l9 6 9-6" />
              </svg>
              {joining ? 'Continue with email' : 'Sign in with email'}
            </button>
          )}
        </form>

        <p className="text-center text-xs font-serif mt-4">
          <button
            type="button"
            onClick={() => {
              setMode(joining ? 'signin' : 'signup')
              if (!joining) noteJoinOpened()
            }}
            className={`${SWITCH_CLASS} text-[var(--color-text-primary)] hover:text-[var(--color-ember)]`}
          >
            {joining ? 'Already a member? Sign in' : 'New here? Create an account'}
          </button>
        </p>

        <p className="text-center text-xs text-[var(--color-text-secondary)] mt-6 font-serif">
          By entering, you agree to the <a href="/rules/" className="underline hover:text-[var(--color-ember)]" onClick={onClose}>House Rules</a>. No algorithms, no ads.
        </p>
        </>)}
      </div>
    </div>
  )
}
