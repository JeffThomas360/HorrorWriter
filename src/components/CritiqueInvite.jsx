import { useEffect, useState } from 'react'
import { useAuth } from './AuthContext'
import { withProviders } from './Providers'
import { fetchWaiting } from '../lib/firstReader'
import { handleSettledFor } from '../lib/handleChoice'
import { passkeyPromptFor } from '../lib/passkeyPrompt'
import { isPlaywrightTest } from '../lib/testMode'
import { critiqueInviteDue, markCritiqueInvited, noteNothingWaiting, isBusyPath, pickWaiting } from '../lib/firstCritique'

/**
 * "Read one story and tell its writer what you thought": an invitation, never a
 * gate. It offers one piece that is still waiting for a first reader, chosen at
 * random, at most once a week, and only when someone is waiting. Either button
 * settles it for the week.
 *
 * It waits its turn: never before the member has chosen a handle, never on top
 * of the passkey prompt, and never on a page where they are reading or writing.
 * It renders nothing on the server and on its first client render, and reads
 * storage only after mount, so hydration always matches. Hooks all run before
 * the early return.
 */

const BUTTON =
  'inline-flex items-center font-mono text-xs px-4 min-h-[44px] border cursor-pointer'

function CritiqueInvite() {
  const { user, isLoading } = useAuth()
  const userId = user?.id ?? null
  const [piece, setPiece] = useState(null)

  useEffect(() => {
    if (isLoading || !userId) {
      setPiece(null)
      return
    }
    if (isPlaywrightTest() || isBusyPath(window.location.pathname)) return
    if (!handleSettledFor(userId) || passkeyPromptFor() === userId) return
    if (!critiqueInviteDue(userId)) return
    let stale = false
    fetchWaiting({ excludeAuthor: userId })
      .then((waiting) => {
        if (stale) return
        const chosen = pickWaiting(waiting)
        if (chosen) setPiece(chosen)
        else noteNothingWaiting(userId)
      })
      .catch(() => {})
    return () => { stale = true }
  }, [isLoading, userId])

  if (!userId || !piece) return null

  const settle = () => { markCritiqueInvited(userId); setPiece(null) }

  return (
    <section
      role="region"
      aria-labelledby="critique-invite-heading"
      className="fixed bottom-4 left-4 right-4 z-40 border border-[var(--color-line-hi)] bg-[var(--color-surface)] p-4 shadow-lg sm:right-auto sm:max-w-sm"
    >
      <h2 id="critique-invite-heading" className="font-serif text-sm font-bold text-[var(--color-bone)]">
        Someone is waiting for a first reader
      </h2>
      <p className="mt-1 font-serif text-sm text-[var(--color-ash)]">
        Read one story and tell its writer what you thought.
      </p>
      <p className="mt-2 font-serif text-sm text-[var(--color-bone)]">
        “{piece.title}”{piece.handle ? ` by @${piece.handle}` : ''}
      </p>
      <div className="mt-3 flex flex-wrap gap-3">
        <a
          href={piece.href}
          onClick={() => markCritiqueInvited(userId)}
          className={`${BUTTON} border-[var(--color-ember)] text-[var(--color-ember)] hover:bg-[var(--color-ember)] hover:text-[var(--color-void)]`}
        >
          Read it
        </a>
        <button
          type="button"
          onClick={settle}
          className={`${BUTTON} border-[var(--color-line-hi)] text-[var(--color-bone)] hover:border-[var(--color-ember)] hover:text-[var(--color-ember)]`}
        >
          Not now
        </button>
      </div>
    </section>
  )
}

export default withProviders(CritiqueInvite)
