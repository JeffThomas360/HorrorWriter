import { useEffect, useState } from 'react'
import { useAuth } from './AuthContext'
import { withProviders } from './Providers'
import { getDraft } from '../lib/draftAutosave'
import { countWords } from '../lib/storyValidation'

/**
 * Home, for a member with an unpublished story on this device: the way back to it.
 * Storage is read after mount, so hydration always matches.
 */
function UnfinishedStory() {
  const { user } = useAuth()
  const [draft, setDraft] = useState(null)
  useEffect(() => { setDraft(user ? getDraft('new_story') : null) }, [user])

  if (!draft?.title && !draft?.content) return null
  const words = countWords(draft.content)

  return (
    <section className="unfinished" aria-label="Your unfinished story">
      <div className="min-w-0">
        <p className="text-[var(--color-ash)]">You left this unfinished.</p>
        <h2 className="text-4xl sm:text-5xl break-words">{draft.title || 'Untitled'}</h2>
        <p className="mt-2 text-[var(--color-ash)]">{words.toLocaleString()} {words === 1 ? 'word' : 'words'}, kept on this device</p>
      </div>
      <a href="/library/publish/" className="btn btn-primary btn-lg shrink-0">Keep writing</a>
    </section>
  )
}

export default withProviders(UnfinishedStory)
