import { useRef, useState } from 'react'
import { savePicture, removePicture } from '../lib/avatar'
import { toast } from '../lib/notify'

/** The add / change / remove controls beside the picture on your own profile page. */
export default function ProfilePicture({ userId, hasPicture, onChanged }) {
  const input = useRef(null)
  const [busy, setBusy] = useState(null) // 'save' | 'remove'
  const [error, setError] = useState(null)
  const [done, setDone] = useState(null)

  const run = async (kind, work, message) => {
    setBusy(kind)
    setError(null)
    setDone(null)
    try {
      await work()
      await onChanged()
      setDone(message)
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    } finally {
      setBusy(null)
    }
  }

  const onPick = async (e) => {
    const field = e.target
    const file = field.files?.[0]
    if (!file) return
    await run('save', () => savePicture(userId, file), 'Picture saved.')
    field.value = '' // so choosing the same file again still counts as a change
  }

  const onRemove = () => {
    if (!window.confirm('Remove your profile picture? The file is deleted for good.')) return
    run('remove', () => removePicture(userId), 'Picture removed.')
  }

  return (
    <div className="flex flex-col gap-3">
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        aria-label="Choose a picture"
        onChange={onPick}
        className="hidden"
      />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" disabled={!!busy} onClick={() => input.current.click()}>
          {busy === 'save' ? 'Saving picture…' : hasPicture ? 'Change picture' : 'Add a picture'}
        </button>
        {hasPicture && (
          <button type="button" className="btn" disabled={!!busy} onClick={onRemove}>
            {busy === 'remove' ? 'Removing…' : 'Remove picture'}
          </button>
        )}
      </div>
      <p className="text-xs text-[var(--color-ash)]">
        Any size photo. We crop it to a square and strip its location.
      </p>
      <p role="status" className="text-[var(--color-upside)] empty:hidden">{done}</p>
      {error && <p role="alert" className="text-[var(--color-ember)] max-w-xs">{error}</p>}
    </div>
  )
}
