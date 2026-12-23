import { useEffect, useState } from 'react'
import { loadSealModules } from '../lib/sealLoader'
import { keepRitualEntry } from '../lib/ritualKeep'

const COPY_FAILED = 'Copy failed. Select the code and copy it.'

/**
 * "Keep it" from the delete dialog: shows a fresh recovery code, makes the writer tick that
 * they saved it, then locks the entry (and its critiques, their replies and mentor conversation) away.
 * The code never leaves the browser.
 */
export default function KeepRitualEntry({ entry, critiqueCount = 0, code, onCode, onBack, onKept }) {
  const [api, setApi] = useState(null)
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [copyStatus, setCopyStatus] = useState('')
  const [kept, setKept] = useState(null) // { threadGone }

  useEffect(() => {
    let cancelled = false
    loadSealModules()
      .then((mod) => {
        if (cancelled) return
        setApi(mod)
        // Same code after Back: a writer who already saved the first one must keep seeing it.
        if (!code) onCode?.(mod.generateRecoveryCode())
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
    const blob = new Blob([`${code}\n\nKept Midnight Ritual entry: ${entry.title || 'Untitled'}\n`], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'horrorwriter-kept-entry-code.txt'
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
      const result = await keepRitualEntry({ postId: entry.id, threadId: entry.thread_id, code, sealApi: api })
      setKept(result)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  if (kept) {
    return (
      <div role="status" className="flex flex-col gap-4 rounded-md bg-[var(--color-surface)] p-5 sm:p-8">
        <p>
          Kept. Your entry is locked away and has left the thread. Restore it any time from{' '}
          <a href="/profile/#kept-entries" className="link">your profile</a> with your recovery code.
        </p>
        <div>
          <button type="button" onClick={() => onKept?.(kept)} className="btn btn-primary">Done</button>
        </div>
      </div>
    )
  }

  const what = critiqueCount > 0
    ? `This entry and its ${critiqueCount} ${critiqueCount === 1 ? 'critique leave' : 'critiques leave'}`
    : 'This entry leaves'

  return (
    <div role="alertdialog" aria-label="Keep this entry" className="flex flex-col gap-4 rounded-md bg-[var(--color-surface)] p-5 sm:p-8">
      <p>
        {what} the thread{critiqueCount === 0 ? ' and is' : ', along with any replies, and are'} locked with the recovery code below.
        Nobody can open {critiqueCount === 0 ? 'it' : 'them'} without it, including us. Restore any time and
        {critiqueCount === 0
          ? ' it returns to its place.'
          : ' it all returns to its place, except anything by members who have since left, and replies to their critiques.'}
      </p>
      <p className="font-semibold text-[var(--color-ember)]">
        Lose this code and the piece is gone for good. We can&rsquo;t reset it.
      </p>
      {code ? (
        <code aria-label="Your recovery code" className="block rounded-md bg-[var(--color-void)] px-4 py-3 text-lg break-all">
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
      <label className="flex items-start gap-3 py-2 cursor-pointer">
        <input
          type="checkbox"
          checked={saved}
          disabled={!code || busy}
          onChange={(e) => setSaved(e.target.checked)}
          className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-ember)]"
        />
        <span>I&rsquo;ve saved my recovery code. Without it, this entry can&rsquo;t be brought back.</span>
      </label>
      {error && <p role="alert" className="text-[var(--color-ember)]">{error}</p>}
      <div className="flex items-center gap-3">
        <button type="button" disabled={!api || !saved || busy} onClick={keep} className="btn btn-primary">
          {busy ? 'Locking it away…' : 'Lock it away'}
        </button>
        <button type="button" disabled={busy} onClick={onBack} className="btn">Back</button>
      </div>
    </div>
  )
}
