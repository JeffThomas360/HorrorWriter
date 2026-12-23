import { useState } from 'react'
import { toast } from '../lib/notify'
import { submitAppeal } from '../lib/modActions'

export default function AppealButton({ modActionId, targetType }) {
  const [open, setOpen] = useState(false)
  const [explanation, setExplanation] = useState('')
  const [error, setError] = useState(null)
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)

  if (submitted) {
    return <p className="text-xs text-[var(--color-ash)]">Appeal submitted — a moderator will review it.</p>
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="btn">
        Appeal this
      </button>
    )
  }

  const handleSubmit = async () => {
    if (!explanation.trim()) {
      setError('Explain why this should be reconsidered.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await submitAppeal({ modActionId, targetType, explanation: explanation.trim() })
      setSubmitted(true)
      toast.success('Appeal submitted')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-3 flex flex-col gap-3">
      {error && <p className="text-[var(--color-ember)]">{error}</p>}
      <textarea
        value={explanation}
        onChange={(e) => setExplanation(e.target.value)}
        placeholder="Why should this be reconsidered?"
        rows={3}
        className="field"
      />
      <button onClick={handleSubmit} disabled={busy} className="btn btn-primary self-start">
        {busy ? 'Submitting…' : 'Submit appeal'}
      </button>
    </div>
  )
}
