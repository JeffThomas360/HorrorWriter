import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

/**
 * Shared confirmation / reason-capture modal for the moderation Terminal.
 * Replaces window.prompt()/window.confirm() everywhere in this directory —
 * those block the render thread and can't be styled. This is the one dialog every destructive mod action should route
 * through.
 *
 * Usage:
 *   <ConfirmDialog
 *     open={open}
 *     title="Permanently ban @user?"
 *     description="They can't post, and their writing is hidden from readers."
 *     danger
 *     requireReason
 *     confirmLabel="Permanent Ban"
 *     busy={busy}
 *     onCancel={() => setOpen(false)}
 *     onConfirm={(reason) => doThing(reason)}
 *   />
 */
export default function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  requireReason = false,
  withReason = false,
  reasonLabel = 'Reason (published where relevant)',
  reasonPlaceholder = 'Explain the decision…',
  busy = false,
  onConfirm,
  onCancel,
}) {
  const showReasonField = withReason || requireReason
  const [reason, setReason] = useState('')
  const dialogRef = useRef(null)

  useEffect(() => {
    if (open) setReason('')
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy) onCancel?.()
    }
    document.addEventListener('keydown', onKey)
    dialogRef.current?.focus()
    return () => document.removeEventListener('keydown', onKey)
  }, [open, busy, onCancel])

  if (!open) return null

  const canConfirm = !busy && (!requireReason || reason.trim().length > 0)

  // Drawn on the body: inside a sticky case file it would sit under the site header,
  // and inside the reader it would pick up the page theme's colours.
  return createPortal(
    <div
      className="fixed inset-0 z-[100000] flex items-center justify-center bg-black/75 p-4"
      role="presentation"
      onClick={(e) => { if (e.target === e.currentTarget && !busy) onCancel?.() }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="mod-confirm-title"
        tabIndex={-1}
        className="w-full max-w-lg max-h-full overflow-y-auto rounded-lg bg-[var(--color-raised)] p-6 text-left sm:p-8 outline-none"
      >
        <h3 id="mod-confirm-title" className="text-2xl leading-tight text-balance">
          {title}
        </h3>
        {description && (
          <div className="mt-3 text-sm text-[var(--color-ash)]">{description}</div>
        )}
        {showReasonField && (
          <div className="mt-5">
            <label className="block text-sm text-[var(--color-bone)] mb-2">
              {reasonLabel}
            </label>
            <textarea
              autoFocus
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={reasonPlaceholder}
              rows={3}
              className="field"
            />
          </div>
        )}
        <div className="mt-7 flex flex-wrap gap-3 justify-end">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="btn"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={() => onConfirm?.(showReasonField ? reason.trim() : undefined)}
            disabled={!canConfirm}
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
