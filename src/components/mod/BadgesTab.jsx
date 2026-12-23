import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useModBadges } from '../../lib/useModBadges'
import { setRoleBadge } from '../../lib/modActions'
import { MEMBER_BADGES_KEY, useMemberBadges, saveMemberBadge, deleteMemberBadge } from '../../lib/memberBadges'
import { toast } from '../../lib/notify'
import ConfirmDialog from './ConfirmDialog'
import EmojiChoices from './EmojiChoices'
import LoadError from '../LoadError'

// The database returns staff badges in no set order, and a rename moves one to the end.
const STAFF_ORDER = ['keeper', 'warden', 'moderator', 'sentinel']

const members = (n) => (n === 1 ? '1 member' : `${n} members`)

export default function BadgesTab() {
  return (
    <div className="flex max-w-4xl flex-col gap-14">
      <StaffBadges />
      <MemberBadges />
    </div>
  )
}

/** The four badges that mark a staff role. They can be renamed, never added to or removed. */
function StaffBadges() {
  const { data, isLoading, error, refetch } = useModBadges()
  const qc = useQueryClient()

  const save = async (role, { emoji, label }) => {
    await setRoleBadge(role, emoji, label)
    await qc.invalidateQueries({ queryKey: ['mod_role_badges'] })
  }

  return (
    <section>
      <h3 className="text-xl mb-1">Staff badges</h3>
      <p className="mb-3 text-sm text-[var(--color-ash)]">
        One for each staff role. You can change the emoji and name, but not add or remove any.
      </p>
      {isLoading ? <Loading /> : !data ? (
        <LoadError compact title="Couldn't load the staff badges" message="The request failed. Nothing has changed." onRetry={refetch} error={error} />
      ) : (
        <ul className="divide-y divide-[var(--color-line)]">
          {[...data].sort((a, b) => STAFF_ORDER.indexOf(a.role) - STAFF_ORDER.indexOf(b.role)).map((b) => (
            <BadgeRow key={b.role} name={b.role} badge={b} onSave={(draft) => save(b.role, draft)}>
              <span className="text-base font-medium capitalize">{b.role}</span>
            </BadgeRow>
          ))}
        </ul>
      )}
    </section>
  )
}

/** Recognition badges: added, changed and removed here, given out from a member's case file. */
function MemberBadges() {
  const { data, isLoading, error, refetch } = useMemberBadges()
  const qc = useQueryClient()
  const [removing, setRemoving] = useState(null)
  const [busy, setBusy] = useState(false)
  const reload = () => qc.invalidateQueries({ queryKey: MEMBER_BADGES_KEY })

  const save = async (badge) => {
    await saveMemberBadge(badge)
    await reload()
  }

  // The warning says how many members lose the badge, so count again rather than trust the page.
  const askToRemove = async (id) => {
    const fresh = await refetch()
    if (fresh.isError) toast.error("Couldn't check who has this badge. Nothing was removed.")
    else setRemoving(fresh.data.find((b) => b.id === id) ?? null)
  }

  const remove = async () => {
    setBusy(true)
    try {
      await deleteMemberBadge(removing.id)
      toast.success(`Removed ${removing.label}`)
      await reload()
    } catch (err) {
      toast.error(err.message)
    } finally {
      setBusy(false)
      setRemoving(null)
    }
  }

  return (
    <section>
      <ConfirmDialog
        open={!!removing}
        title={`Remove ${removing?.emoji} ${removing?.label}?`}
        description={removing?.holders
          ? `${members(removing.holders)} will lose it. This can't be undone.`
          : "Nobody has it yet. This can't be undone."}
        danger
        confirmLabel="Remove badge"
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={remove}
      />
      <h3 className="text-xl mb-1">Member badges</h3>
      <p className="mb-3 text-sm text-[var(--color-ash)]">
        Recognition only: these give no powers. To give one, open the member in{' '}
        <a href="/admin/?tab=users" className="link">Admin → Users</a>.
      </p>
      {isLoading ? <Loading /> : !data ? (
        <LoadError compact title="Couldn't load the member badges" message="The request failed. Nothing has changed." onRetry={refetch} error={error} />
      ) : (
        <ul className="divide-y divide-[var(--color-line)]">
          {data.map((b) => (
            <BadgeRow key={b.id} name={b.label} badge={b} onSave={(draft) => save({ id: b.id, ...draft })} onRemove={() => askToRemove(b.id)}>
              <span className="text-sm tabular-nums text-[var(--color-ash)]">{members(b.holders)}</span>
            </BadgeRow>
          ))}
          <BadgeRow name="the new badge" badge={{ emoji: '', label: '' }} saveLabel="Add badge" onSave={save}>
            <span className="text-base font-medium">New badge</span>
          </BadgeRow>
        </ul>
      )}
    </section>
  )
}

const Loading = () => <p className="text-[var(--color-ash)] animate-pulse">Loading badges…</p>

/** One badge's emoji and name, with Save for a change that hasn't been saved. */
function BadgeRow({ name, badge, saveLabel = 'Save', onSave, onRemove, children }) {
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState(false)
  const emojiButton = useRef(null)
  const value = draft ?? { emoji: badge.emoji, label: badge.label }
  const set = (patch) => setDraft({ ...value, ...patch })
  const ready = draft && value.emoji.trim() && value.label.trim()

  const submit = async (e) => {
    e.preventDefault()
    if (!ready || busy) return
    setPicking(false)
    setBusy(true)
    try {
      await onSave(value)
      setDraft(null)
      toast.success(`Saved ${value.label.trim()}`)
    } catch (err) {
      toast.error(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="mod-user-row grid gap-x-6 gap-y-2 py-3 sm:grid-cols-[9rem_1fr] sm:items-baseline">
      {children}
      <form onSubmit={submit} className="flex flex-wrap items-center gap-3">
        <button
          ref={emojiButton}
          type="button"
          aria-label={`Emoji for ${name}: ${value.emoji || 'none yet'}`}
          aria-expanded={picking}
          onClick={() => setPicking(!picking)}
          className="field w-16! shrink-0 cursor-pointer px-2! text-center"
        >
          {value.emoji || <span className="text-[var(--color-ash)]">Emoji</span>}
        </button>
        {picking && (
          <EmojiChoices
            name={name}
            value={value.emoji}
            onChange={(emoji) => set({ emoji })}
            onClose={() => { setPicking(false); emojiButton.current?.focus() }}
          />
        )}
        <input value={value.label} onChange={(e) => set({ label: e.target.value })} aria-label={`Label for ${name}`} placeholder="Name" maxLength={40} className="field min-w-0 max-w-xs flex-1 basis-40" />
        <button type="submit" className="btn" disabled={busy || !ready}>{saveLabel}</button>
        {onRemove && <button type="button" className="btn" disabled={busy} onClick={onRemove} aria-label={`Remove ${name}`}>Remove</button>}
      </form>
    </li>
  )
}
