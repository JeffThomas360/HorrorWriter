import { useState } from 'react'
import { useAuth } from './AuthContext'
import { downloadMyWriting } from '../lib/writingExport'
import { reportClientError } from '../lib/errorReporter'

const FAILED = "The download didn't finish, so nothing was saved. Please try again."

/** Everything the signed-in member has written, as one .zip of plain text files. */
export default function DownloadMyWriting() {
  const { user, profile } = useAuth()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)

  const download = async () => {
    if (busy || !user?.id) return
    setBusy(true)
    setFailed(false)
    setMessage('Gathering your writing…')
    try {
      const { count } = await downloadMyWriting({ userId: user.id, handle: profile?.handle })
      setMessage(count === 0 ? "There's nothing to download yet. Anything you've kept has its own Download." : `Saved ${count} ${count === 1 ? 'piece' : 'pieces'}.`)
    } catch (err) {
      // Only fixed "Could not read your writing" messages and library errors reach here; no member text.
      reportClientError('promise', err)
      setMessage('')
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section id="download-writing" aria-labelledby="download-writing-heading" className="mb-8 scroll-mt-24">
      <h2 id="download-writing-heading" className="text-4xl mb-3">Your writing</h2>
      <p className="mb-5 max-w-2xl">
        Everything you&apos;ve written here, in one .zip of plain text files. Kept stories and entries aren&apos;t in it. Each has its own Download, because it needs your recovery code.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy} onClick={download} className="btn">Download my writing</button>
        <span role="status" className="text-[var(--color-ash)]">{message}</span>
      </div>
      {failed && <p role="alert" className="mt-3 text-[var(--color-ember)]">{FAILED}</p>}
    </section>
  )
}
