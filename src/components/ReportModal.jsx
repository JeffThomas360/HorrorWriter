import { useState, useEffect } from 'react'
import { submitReport } from '../lib/modActions'
import { categoriesFor } from '../lib/reportCategories'
import { toast } from '../lib/notify'
import { useAuth } from './AuthContext'

export default function ReportModal({ isOpen, onClose, targetType, targetId }) {
  const { profile } = useAuth()
  const [category, setCategory] = useState('')
  const [details, setDetails] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState(null)
  const [success, setSuccess] = useState(false)

  // Reset state on open
  useEffect(() => {
    if (isOpen) {
      setCategory('')
      setDetails('')
      setError(null)
      setSuccess(false)
      setIsSubmitting(false)
    }
  }, [isOpen])

  // Close on Escape key
  useEffect(() => {
    const handleEsc = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handleEsc)
    return () => window.removeEventListener('keydown', handleEsc)
  }, [onClose])

  if (!isOpen) return null

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!profile) {
      setError('You must be signed in to submit a report.')
      return
    }
    if (!category) {
      setError('Please select a category.')
      return
    }
    
    setIsSubmitting(true)
    setError(null)
    try {
      await submitReport({ targetType, targetId, category, details })
      toast.success('Report submitted successfully')
      onClose()
    } catch (err) {
      setError(err.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--color-void)]/85 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="modal-content relative w-full max-w-lg max-h-full overflow-y-auto rounded-md bg-[var(--color-surface)] p-6 sm:p-10 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <button
          className="absolute right-3 top-3 grid h-11 w-11 place-items-center text-[var(--color-ash)] hover:text-[var(--color-ember)] cursor-pointer"
          onClick={onClose}
          aria-label="Close modal"
        >
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>

        <div className="mb-7 pr-10">
          <h2 className="text-4xl sm:text-5xl">Report issue</h2>
          <p className="mt-3 text-[var(--color-ash)]">
            Report content that violates our community guidelines.
          </p>
        </div>

        {success ? (
          <p>Report received. A Keeper will review it shortly.</p>
        ) : (
          <form onSubmit={handleSubmit} className="flex flex-col gap-5">
            {error && <div className="text-[var(--color-ember)]">{error}</div>}

            <div className="flex flex-col gap-2">
              <label>Category</label>
              <select
                value={category}
                onChange={e => setCategory(e.target.value)}
                required
                className="field"
              >
                <option value="" disabled>Select a reason...</option>
                {categoriesFor(targetType).map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-2">
              <label>Additional details (optional)</label>
              <textarea
                value={details}
                onChange={e => setDetails(e.target.value)}
                placeholder="Provide any helpful context..."
                rows={4}
                className="field resize-y"
              />
            </div>

            <button type="submit" disabled={isSubmitting} className="btn btn-primary self-start">
              {isSubmitting ? 'Submitting…' : 'Submit report'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
