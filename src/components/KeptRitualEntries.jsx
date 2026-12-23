import { useCallback, useEffect, useState } from 'react'
import { useAuth } from './AuthContext'
import { loadSealModules } from '../lib/sealLoader'
import { saveTextFile } from '../lib/writingExport'
import { reportClientError } from '../lib/errorReporter'
import { screenContent } from '../lib/screenContent'
import { supabase } from '../supabaseClient'
import { listKeptEntries, restoreKeptEntry, openKeptEntry, keptEntryFile, deleteKeptEntry } from '../lib/ritualKeep'

const WRONG_CODE_ERROR = "That code doesn't open this entry."
const CORRUPT_ERROR = "This kept entry looks damaged. Please contact the keeper — don't delete it."

function excerpt(text, max = 140) {
  if (!text) return 'A Midnight Ritual prompt'
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text
}

function KeptRow({ item, onGone }) {
  const [mode, setMode] = useState('idle') // idle | restore | download | delete
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [restored, setRestored] = useState(null)
  const [saved, setSaved] = useState(false)
  const codeId = `kept-code-${item.id}`
  const errorId = `kept-error-${item.id}`

  const restore = async (e) => {
    e.preventDefault()
    if (!code.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      const api = await loadSealModules()
      const result = await restoreKeptEntry({ vaultId: item.id, code, sealApi: api })
      // Back in its thread: screen it again, as a new entry would be. A hidden one is left as it is.
      await screenContent(supabase, 'post', result?.entry_id)
      setRestored(result)
    } catch (err) {
      // The typed code never reaches an error message: only these fixed strings do.
      if (err?.message === 'wrong-code') setError(WRONG_CODE_ERROR)
      else if (err?.message === 'corrupt-bundle') setError(CORRUPT_ERROR)
      else setError(err?.message || 'Nothing was restored. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  // Download only opens the bundle and saves a file. It makes no RPC, so it works while restore is refused.
  const download = async (e) => {
    e.preventDefault()
    if (!code.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      const api = await loadSealModules()
      const payload = await openKeptEntry({ vaultId: item.id, code, sealApi: api })
      const file = keptEntryFile(payload)
      saveTextFile(file.name, file.text)
      setCode('')
      setMode('idle')
      setSaved(true)
    } catch (err) {
      // The typed code never reaches an error message: only these fixed strings do.
      if (err?.message === 'wrong-code') setError(WRONG_CODE_ERROR)
      else if (err?.message === 'corrupt-bundle') setError(CORRUPT_ERROR)
      else {
        // Not a wrong code or a damaged bundle, so worth logging. Nothing in this path carries the typed code.
        reportClientError('promise', err)
        setError('Nothing was saved. Your kept entry is safe; please try again.')
      }
    } finally {
      setBusy(false)
    }
  }

  const openMode = (next) => {
    setError(null)
    setSaved(false)
    setMode(next)
  }

  const remove = async () => {
    setBusy(true)
    setError(null)
    try {
      await deleteKeptEntry(item.id)
      onGone(item.id)
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  const kept = new Date(item.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

  if (restored) {
    // Skipped items are critiques or replies whose writer has left, and replies under such a critique.
    const n = restored.critiques_skipped
    const skipped = n > 0
      ? ` ${n} ${n === 1 ? 'critique or reply was' : 'critiques and replies were'} left out because ${n === 1 ? 'its writer, or the writer it answered, has' : 'their writers, or the writers they answered, have'} left the site.`
      : ''
    return (
      <li role="status" className="flex flex-col gap-2 rounded-md bg-[var(--color-surface)] p-5">
        <p>
          Brought back from the dead.{restored.mod_status === 'hidden' ? ' It is back under revision with your mentor.' : ''}{skipped}
        </p>
        <a href={`/forum/thread/${restored.thread_id}/#post-${restored.entry_id}`} className="link self-start">
          Go to your entry
        </a>
      </li>
    )
  }

  return (
    <li className="flex flex-col gap-4 rounded-md bg-[var(--color-surface)] p-5">
      <div className="flex flex-col gap-1">
        <span className="text-xs text-[var(--color-ash)]">Kept {kept}</span>
        <p className="text-lg">&ldquo;{excerpt(item.prompt_body)}&rdquo;</p>
      </div>

      {mode === 'idle' && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => openMode('restore')} className="btn">Restore</button>
          <button type="button" onClick={() => openMode('download')} className="btn">Download</button>
          <button type="button" onClick={() => openMode('delete')} className="btn">Delete from vault</button>
        </div>
      )}

      {saved && mode === 'idle' && (
        <p role="status" className="text-[var(--color-ash)]">Saved.</p>
      )}

      {(mode === 'restore' || mode === 'download') && (
        <form onSubmit={mode === 'download' ? download : restore} className="flex flex-col gap-2">
          <label htmlFor={codeId} className="font-semibold">Recovery code</label>
          <input
            id={codeId}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck="false"
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? errorId : undefined}
            className="field"
          />
          {error && <p id={errorId} role="alert" className="text-[var(--color-ember)]">{error}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={!code.trim() || busy} className="btn btn-primary">
              {busy ? (mode === 'download' ? 'Opening…' : 'Restoring…') : (mode === 'download' ? 'Download' : 'Restore')}
            </button>
            <button type="button" disabled={busy} onClick={() => setMode('idle')} className="btn">Cancel</button>
          </div>
        </form>
      )}

      {mode === 'delete' && (
        <div role="alertdialog" aria-label="Delete from vault" className="flex flex-col gap-2">
          <p>
            Delete this kept entry for good? It and its critiques can&rsquo;t be brought back, with or without your code.
          </p>
          {error && <p role="alert" className="text-[var(--color-ember)]">{error}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={remove}
              className="btn btn-danger"
            >
              {busy ? 'Deleting…' : 'Delete forever'}
            </button>
            <button type="button" disabled={busy} onClick={() => setMode('idle')} className="btn">Cancel</button>
          </div>
        </div>
      )}
    </li>
  )
}

/** The signed-in writer's vault of kept Midnight Ritual entries. Renders nothing when it is empty. */
export default function KeptRitualEntries() {
  const { session } = useAuth()
  const userId = session?.user?.id
  const [items, setItems] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    if (!userId) return
    try {
      setItems(await listKeptEntries())
    } catch (err) {
      setError(err.message)
    }
  }, [userId])

  useEffect(() => { load() }, [load])

  if (error) {
    return <p id="kept-entries" role="alert" className="mb-8 text-[var(--color-ember)]">{error}</p>
  }
  if (!items?.length) return null

  return (
    <section id="kept-entries" aria-labelledby="kept-entries-heading" className="mb-8 scroll-mt-24">
      <h2 id="kept-entries-heading" className="text-4xl mb-3">Your kept Ritual entries</h2>
      <p className="mb-5 max-w-2xl">
        Locked with your recovery code; nobody else can open them. Restore one and it returns to its thread with its
        critiques, marked &ldquo;Brought back from the dead&rdquo;.
      </p>
      <ul className="flex flex-col gap-4">
        {items.map((item) => (
          <KeptRow key={item.id} item={item} onGone={(id) => setItems((cur) => cur.filter((i) => i.id !== id))} />
        ))}
      </ul>
    </section>
  )
}
