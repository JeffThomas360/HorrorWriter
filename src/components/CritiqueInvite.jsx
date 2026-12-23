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
      className="fixed bottom-4 left-4 right-4 z-40 rounded-md bg-[var(--color-raised)] p-6 shadow-2xl sm:right-auto sm:max-w-sm"
    >
      <h2 id="critique-invite-heading" className="text-3xl">
        Someone is waiting for a first reader
      </h2>
      <p className="mt-3 text-[var(--color-ash)]">
        Read one story and tell its writer what you thought.
      </p>
      <p className="mt-2 text-lg">
        “{piece.title}”{piece.handle ? ` by @${piece.handle}` : ''}
      </p>
      <div className="mt-5 flex flex-wrap gap-3">
        <a href={piece.href} onClick={() => markCritiqueInvited(userId)} className="btn btn-primary">
          Read it
        </a>
        <button type="button" onClick={settle} className="btn">
          Not now
        </button>
      </div>
    </section>
  )
}

export default withProviders(CritiqueInvite)
