import { useEffect, useState } from 'react'
import { loadSealModules } from '../lib/sealLoader'
import { keepStory, deleteStoryForever } from '../lib/storyKeep'

const COPY_FAILED = 'Copy failed — select the code and copy it'

/** Keep it: a fresh recovery code, a "saved it" tick, then the story is locked away. */
function KeepStory({ book, code, onCode, onBack, onKept }) {
  const [api, setApi] = useState(null)
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [copyStatus, setCopyStatus] = useState('')

  useEffect(() => {
    let cancelled = false
    loadSealModules()
      .then((mod) => {
        if (cancelled) return
        setApi(mod)
        // Same code after Back: a writer who already saved the first one must keep seeing it.
        if (!code) onCode(mod.generateRecoveryCode())
      })
      .catch(() => !cancelled && setError('Could not prepare a recovery code. Please try again.'))
    return () => { cancelled = true }
  }, [])

  const copyCode = () => {
    setCopyStatus('')
    const clip = navigator.clipboard?.writeText ? navigator.clipboard.writeText(code) : Promise.reject()
    clip.then(() => setCopyStatus('Copied'), () => setCopyStatus(COPY_FAILED))
  }

  const downloadCode = () => {
    const blob = new Blob([`${code}\n\nKept story: ${book.title || 'Untitled'}\n`], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'horrorwriter-kept-story-code.txt'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    // Keep the blob alive long enough for iOS Safari to read it after the download prompt.
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }

  const keep = async () => {
    if (!api || !saved || busy) return
    setBusy(true)
    setError(null)
    try {
      await keepStory({ bookId: book.id, code, sealApi: api })
      onKept()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  const n = book.comments_count || 0
  const what = n > 0 ? `“${book.title}” and its ${n} ${n === 1 ? 'critique leave' : 'critiques leave'}` : `“${book.title}” leaves`

  return (
    <div role="alertdialog" aria-label="Keep this story" className="flex flex-col gap-4 rounded-md bg-[var(--color-raised)] p-5">
      <p>
        {what} the Library and {n === 0 ? 'is' : 'are'} locked with the recovery code below.
        Nobody can open {n === 0 ? 'it' : 'them'} without it, including us. Restore any time from your profile and it all returns.
      </p>
      <p className="font-semibold text-[var(--color-ember)]">
        Lose this code and the story is gone for good. We can&rsquo;t reset it.
      </p>
      {code ? (
        <code aria-label="Your recovery code" className="field block break-all font-['IBM_Plex_Mono',monospace]!">
          {code}
        </code>
      ) : (
        !error && <p role="status" className="text-[var(--color-ash)]">Preparing your code…</p>
      )}
      {code && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={busy} onClick={copyCode} className="btn">Copy</button>
          <button type="button" disabled={busy} onClick={downloadCode} className="btn">Download</button>
          {copyStatus && <span role="status" className="text-[var(--color-ash)]">{copyStatus}</span>}
        </div>
      )}
      <label className="flex min-h-10 items-start gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={saved}
          disabled={!code || busy}
          onChange={(e) => setSaved(e.target.checked)}
          className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-ember)]"
        />
        <span>I&rsquo;ve saved my recovery code. Without it, this story can&rsquo;t be brought back.</span>
      </label>
      {error && <p role="alert" className="text-[var(--color-ember)]">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={!api || !saved || busy} onClick={keep} className="btn btn-primary">
          {busy ? 'Locking it away…' : 'Lock it away'}
        </button>
        <button type="button" disabled={busy} onClick={onBack} className="btn">Back</button>
      </div>
    </div>
  )
}

/**
 * Opened by "Remove" on a story in My Stories. Asks first: Delete forever (permanent),
 * Keep it (locked in the author's vault), or Cancel.
 */
export default function StoryRemoveControl({ book, onRemoved, onCancel }) {
  const [mode, setMode] = useState('ask') // ask | keep | kept
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const removeForever = async () => {
    setBusy(true)
    setError(null)
    try {
      await deleteStoryForever(book.id)
      onRemoved?.('deleted')
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  if (mode === 'kept') {
    return (
      <div role="status" className="flex flex-col gap-4 rounded-md bg-[var(--color-raised)] p-5">
        <p>
          Kept. &ldquo;{book.title}&rdquo; is locked away and has left the Library. Restore it any time from{' '}
          <a href="/profile/#kept-stories" className="link">your profile</a> with your recovery code.
        </p>
        <div>
          <button type="button" onClick={() => onRemoved?.('kept')} className="btn">Done</button>
        </div>
      </div>
    )
  }

  if (mode === 'keep') {
    return <KeepStory book={book} code={code} onCode={setCode} onBack={() => setMode('ask')} onKept={() => setMode('kept')} />
  }

  const n = book.comments_count || 0
  return (
    <div role="alertdialog" aria-label={`Remove ${book.title}`} className="flex flex-col gap-4 rounded-md bg-[var(--color-raised)] p-5">
      <p>
        Remove &ldquo;{book.title}&rdquo;{n > 0 ? ` and its ${n} ${n === 1 ? 'critique' : 'critiques'}` : ''} from the Library?
      </p>
      <ul className="flex list-disc flex-col gap-1 pl-5">
        <li><strong>Delete forever</strong>: gone for good. Nobody can bring it back, including us.</li>
        <li><strong>Keep it</strong>: locked away with a code only you hold. Bring it back whenever you like.</li>
      </ul>
      {error && <p role="alert" className="text-[var(--color-ember)]">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy} onClick={removeForever} className="btn btn-danger">
          {busy ? 'Deleting…' : 'Delete forever'}
        </button>
        <button type="button" disabled={busy} onClick={() => setMode('keep')} className="btn">
          Keep it
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className="btn">Cancel</button>
      </div>
    </div>
  )
}
