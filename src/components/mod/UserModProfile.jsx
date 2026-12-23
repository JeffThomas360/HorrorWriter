import { useEffect, useState } from 'react'
import { toast } from '../../lib/notify'
import { supabase } from '../../supabaseClient'
import { useAuth } from '../AuthContext'
import { modCan, isPermanentBan } from '../../lib/moderation'
import { fetchUserCaseFile, contentHref, applyUserSanction, revokeUserSanction, assignRole, revokeRole } from '../../lib/modActions'
import { authorLabel } from '../../lib/storyHelpers'
import { isMissingRow } from '../../lib/loadFailure'
import ConfirmDialog from './ConfirmDialog'
import CaseFileTabs from './CaseFileTabs'
import UserSubmissions from './UserSubmissions'
import UserDossier from './UserDossier'
import LoadError from '../LoadError'

const CASE_FILE_TABS = [
  { id: 'admin', label: 'Administrative' },
  { id: 'submissions', label: 'Submissions' },
]
// What happened after they joined. Keeper only: the database refuses anyone else.
const DOSSIER_TAB = { id: 'dossier', label: 'Dossier' }

const GHOST_BTN = 'border border-[var(--color-line-hi)] px-3 py-2 font-mono text-xs text-[var(--color-bone)] transition-colors hover:border-[var(--color-bone)] cursor-pointer disabled:opacity-50'

const SANCTION_OPTIONS = [
  { key: '1d', label: '1 Day', days: 1 },
  { key: '7d', label: '7 Days', days: 7 },
  { key: '30d', label: '30 Days', days: 30 },
  { key: 'perm', label: 'Permanent Ban', days: null },
]

const ROLE_OPTIONS = ['sentinel', 'moderator', 'warden']
const SCOPE_OPTIONS = ['all', 'forum', 'library']

// fetchUserCaseFile gives null for a list whose request failed: no count, and not "none on file".
const countLabel = (list) => (list ? ` (${list.length})` : '')
const LIST_FAILED = <p className="text-xs text-[var(--color-ember)]">Couldn't load.</p>

/** How long a logged sanction was for, from the metadata mod_apply_sanction wrote. */
function sanctionDuration(a) {
  if (a.action === 'ban') return 'permanent'
  if (a.action !== 'suspend' || !a.metadata?.days) return null
  return a.metadata.days === 1 ? '1 day' : `${a.metadata.days} days`
}

/**
 * The moderation "case file" for one user. The Administrative tab has identity,
 * current sanction status with quick sanction actions, reports filed against them,
 * reports they've filed themselves (for spotting bad-faith reporters), the audit
 * trail of actions taken against them (Warden+ only), and free-form mod notes. The
 * Submissions tab lists what they've put on the site. A Keeper also gets a Dossier
 * tab; `initialTab="dossier"` opens straight onto it.
 *
 * Used as a slide-in drawer from Reports/Sanctions ("View User Context") and
 * can be dropped in anywhere a userId is known.
 */
export default function UserModProfile({ userId, onClose, initialTab = 'admin' }) {
  const { user, profile: viewerProfile } = useAuth()
  const canReadAudit = modCan(viewerProfile, 'read_audit', 'all')
  const canSanction = modCan(viewerProfile, 'ban', 'all')
  const isKeeper = viewerProfile?.mod_role === 'keeper'

  const [profile, setProfile] = useState(null)
  const [profileError, setProfileError] = useState(null)
  const [caseFile, setCaseFile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [newNote, setNewNote] = useState('')
  const [pendingSanction, setPendingSanction] = useState(null) // a SANCTION_OPTIONS entry, or { key: 'revoke', label }
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState(initialTab)
  const [roleDraft, setRoleDraft] = useState('')
  const [scopeDraft, setScopeDraft] = useState('all')

  const load = async () => {
    if (!userId) return
    setLoading(true)
    const [profRes, cf] = await Promise.all([
      supabase.rpc('mod_get_profile', { p_id: userId }).single(),
      fetchUserCaseFile(userId, { includeAudit: canReadAudit }),
    ])
    // Clear it on a failure: this drawer is reused, and the buttons below act on `userId`,
    // so the last member's name must not stay above them.
    setProfile(profRes.data ?? null)
    setProfileError(profRes.error)
    if (profRes.data) {
      setRoleDraft(profRes.data.mod_role ?? '')
      setScopeDraft(profRes.data.mod_scope ?? 'all')
    }
    setCaseFile(cf)
    setLoading(false)
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId])

  const handleAddNote = async (e) => {
    e.preventDefault()
    if (!newNote.trim()) return
    const { data, error } = await supabase.from('mod_notes').insert([{
      target_user_id: userId,
      author_id: user.id,
      note: newNote.trim()
    }]).select('*, profiles!author_id(handle)').single()

    if (error) toast.error(error.message)
    else {
      setNewNote('')
      if (caseFile?.notes) setCaseFile((cf) => ({ ...cf, notes: [data, ...cf.notes] }))
      else await load() // the earlier notes never loaded: don't show this one as if it were all of them
    }
  }

  const tabs = isKeeper ? [...CASE_FILE_TABS, DOSSIER_TAB] : CASE_FILE_TABS
  // A tab this viewer has no right to (or a name that is no tab) falls back to the first.
  const activeTab = tabs.some((t) => t.id === tab) ? tab : 'admin'

  const listFailed = !!caseFile && Object.values(caseFile).includes(null)

  const isSanctioned = profile?.banned_until && new Date(profile.banned_until) > new Date()
  const isPermanent = isPermanentBan(profile?.banned_until)
  const revokeLabel = isPermanent ? 'Revoke Ban' : 'Revoke Suspension'

  const confirmSanction = async (reason) => {
    const choice = pendingSanction
    setBusy(true)
    try {
      if (choice.key === 'revoke') {
        await revokeUserSanction(userId, reason)
        toast.success(isPermanent ? 'Ban revoked' : 'Suspension revoked')
      } else {
        await applyUserSanction(userId, choice.days, reason)
        toast.success(choice.key === 'perm' ? 'User permanently banned' : `User suspended for ${choice.label}`)
      }
    } catch (err) {
      toast.error(err.message)
      return
    } finally {
      setBusy(false)
      setPendingSanction(null)
    }
    // Re-read rather than assume: this shows the saved status and the new log row.
    await load()
  }

  const dialogTitle = (handle) => {
    if (pendingSanction?.key === 'revoke') return `${revokeLabel} on @${handle}?`
    if (pendingSanction?.key === 'perm') return `Permanently ban @${handle}?`
    return `Suspend @${handle} for ${pendingSanction?.label}?`
  }

  // Only the database saying "no such row" means not found; anything else is a failed read.
  if (!loading && !profile && !isMissingRow(profileError)) {
    return (
      <div className="card-raised p-6">
        <LoadError
          title="Couldn't load this case file"
          message="The request failed, so this member's record can't be shown."
          onRetry={load}
          error={profileError}
        />
        {onClose && <button onClick={onClose} className={`${GHOST_BTN} mt-3`}>Close</button>}
      </div>
    )
  }

  if (loading) {
    return (
      <div className="card-raised p-6">
        <p className="font-mono text-xs text-[var(--color-ash)] animate-pulse">Loading case file…</p>
      </div>
    )
  }
  if (!profile) {
    return (
      <div className="card-raised p-6">
        <p className="text-sm text-[var(--color-blood)]">User not found.</p>
        {onClose && <button onClick={onClose} className={`${GHOST_BTN} mt-3`}>Close</button>}
      </div>
    )
  }

  return (
    <div className="card-raised flex flex-col gap-6 p-5 max-h-[calc(100vh-6rem)] overflow-y-auto">
      <ConfirmDialog
        open={!!pendingSanction}
        title={dialogTitle(profile.handle)}
        description={pendingSanction?.key === 'perm' ? "They can't post, and their writing is hidden from readers, with no end date. It can be revoked here later, but treat it as a last resort." : undefined}
        danger={pendingSanction?.key === 'perm'}
        requireReason
        reasonLabel="Reason (kept in the case file, not published)"
        confirmLabel={pendingSanction?.label}
        busy={busy}
        onCancel={() => setPendingSanction(null)}
        onConfirm={confirmSanction}
      />

      <div className="flex items-center justify-between gap-3">
        <h3 className="font-['Fraunces'] font-bold text-lg text-[var(--color-bone)]">
          @{profile.handle}
        </h3>
        {onClose && <button onClick={onClose} className={GHOST_BTN} aria-label="Close case file">✕</button>}
      </div>

      <CaseFileTabs label="Case file sections" idPrefix="case-file" tabs={tabs} active={activeTab} onChange={setTab} />

      <div role="tabpanel" id="case-file-panel" aria-labelledby={`case-file-tab-${activeTab}`}>
        {activeTab === 'submissions' ? (
          <UserSubmissions userId={userId} bannedUntil={profile.banned_until} />
        ) : activeTab === 'dossier' ? (
          <UserDossier userId={userId} handle={profile.handle} />
        ) : (
          <div className="flex flex-col gap-6">
            {listFailed && (
              <LoadError
                title="Part of this case file didn't load"
                message="Check the full record before you act on it."
                onRetry={load}
              />
            )}

            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <span className="block font-mono text-xs text-[var(--color-ash)]">Joined</span>
                <span className="text-[var(--color-bone)]">{new Date(profile.created_at).toLocaleDateString()}</span>
              </div>
              <div>
                <span className="block font-mono text-xs text-[var(--color-ash)]">Status</span>
                {isSanctioned ? (
                  <span className="text-[var(--color-blood)]">
                    {isPermanent ? 'Permanently banned' : `Suspended until ${new Date(profile.banned_until).toLocaleString()}`}
                  </span>
                ) : (
                  <span className="text-[var(--color-upside)]">Active</span>
                )}
              </div>
            </div>

            {canSanction ? (
              <div className="flex flex-wrap gap-2">
                {SANCTION_OPTIONS.map((opt) => (
                  <button key={opt.key} className={GHOST_BTN} onClick={() => setPendingSanction(opt)}>{opt.label}</button>
                ))}
                {isSanctioned && (
                  <button className={GHOST_BTN} disabled={busy} onClick={() => setPendingSanction({ key: 'revoke', label: revokeLabel })}>{revokeLabel}</button>
                )}
              </div>
            ) : (
              <p className="text-xs text-[var(--color-ash)]">Suspending or banning requires Warden access.</p>
            )}

            {isKeeper && user?.id !== userId && profile?.mod_role !== 'keeper' && (
              <section>
                <h4 className="font-mono text-xs text-[var(--color-ash)] border-b border-[var(--color-line)] pb-2 mb-2">
                  Moderator role
                </h4>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={`Role for ${profile.handle}`}
                    value={roleDraft}
                    onChange={(e) => setRoleDraft(e.target.value)}
                    className="bg-[var(--color-void)] text-[var(--color-bone)] border border-[var(--color-line)] px-3 py-1.5 text-xs font-mono focus:border-[var(--color-ember)] outline-none"
                  >
                    <option value="">— none —</option>
                    {ROLE_OPTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                  {(roleDraft === 'sentinel' || roleDraft === 'moderator') && (
                    <select
                      aria-label={`Scope for ${profile.handle}`}
                      value={scopeDraft}
                      onChange={(e) => setScopeDraft(e.target.value)}
                      className="bg-[var(--color-void)] text-[var(--color-bone)] border border-[var(--color-line)] px-3 py-1.5 text-xs font-mono focus:border-[var(--color-ember)] outline-none"
                    >
                      {SCOPE_OPTIONS.map((sc) => <option key={sc} value={sc}>{sc}</option>)}
                    </select>
                  )}
                  <button
                    type="button"
                    className={GHOST_BTN}
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true)
                      try {
                        if (roleDraft === '') await revokeRole(userId)
                        else await assignRole(userId, roleDraft, scopeDraft)
                        toast.success(roleDraft === '' ? 'Role revoked' : `Assigned ${roleDraft}`)
                        await load()
                      } catch (err) {
                        toast.error(err.message)
                      } finally {
                        setBusy(false)
                      }
                    }}
                  >
                    Save Role
                  </button>
                </div>
              </section>
            )}

            <section>
              <h4 className="font-mono text-xs text-[var(--color-ash)] border-b border-[var(--color-line)] pb-2 mb-2">
                Reports against this user{countLabel(caseFile?.reportsAgainst)}
              </h4>
              {!caseFile?.reportsAgainst ? LIST_FAILED : caseFile.reportsAgainst.length === 0 ? (
                <p className="text-xs text-[var(--color-ash)] italic font-serif">None on file.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {caseFile.reportsAgainst.map((r) => (
                    <li key={r.id} className="text-xs text-[var(--color-bone)]">
                      <span className="font-mono text-[var(--color-ash)]">{new Date(r.created_at).toLocaleDateString()}</span>{' '}
                      <span className="text-[var(--color-blood)]">{r.category}</span> — {r.details || 'no details'}{' '}
                      <span className="font-mono text-[var(--color-ash)]">[{r.status}]</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h4 className="font-mono text-xs text-[var(--color-ash)] border-b border-[var(--color-line)] pb-2 mb-2">
                Reports filed by this user{countLabel(caseFile?.reportsFiled)}
              </h4>
              {!caseFile?.reportsFiled ? LIST_FAILED : caseFile.reportsFiled.length === 0 ? (
                <p className="text-xs text-[var(--color-ash)] italic font-serif">None on file.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {caseFile.reportsFiled.map((r) => {
                    const href = contentHref(r.target_type, r.target_id)
                    return (
                      <li key={r.id} className="text-xs text-[var(--color-bone)]">
                        <span className="font-mono text-[var(--color-ash)]">{new Date(r.created_at).toLocaleDateString()}</span>{' '}
                        reported a <span>{r.target_type}</span> for <span className="text-[var(--color-blood)]">{r.category}</span>{' '}
                        <span className="font-mono text-[var(--color-ash)]">[{r.status}]</span>
                        {href && <a href={href} className="underline ml-1 hover:text-[var(--color-blood)]">view</a>}
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>

            <section>
              <h4 className="font-mono text-xs text-[var(--color-ash)] border-b border-[var(--color-line)] pb-2 mb-2">
                Actions taken against this user
              </h4>
              {!canReadAudit ? (
                <p className="text-xs text-[var(--color-ash)]">Requires Warden access.</p>
              ) : !caseFile?.actionsAgainst ? LIST_FAILED : caseFile.actionsAgainst.length === 0 ? (
                <p className="text-xs text-[var(--color-ash)] italic font-serif">None on file.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {caseFile.actionsAgainst.map((a) => (
                    <li key={a.id} className="text-xs text-[var(--color-bone)]">
                      <span className="font-mono text-[var(--color-ash)]">{new Date(a.created_at).toLocaleDateString()}</span>{' '}
                      <span className="text-[var(--color-blood)]">{a.action.replace(/_/g, ' ')}</span>
                      {sanctionDuration(a) && <span className="text-[var(--color-ash)]"> · {sanctionDuration(a)}</span>}
                      {a.reason && <span className="text-[var(--color-ash)] italic"> — {a.reason}</span>}
                      {a.profiles?.handle && <span className="font-mono text-[var(--color-ash)]"> · by @{a.profiles.handle}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h4 className="font-mono text-xs text-[var(--color-ash)] border-b border-[var(--color-line)] pb-2 mb-2">
                Mod notes
              </h4>
              <div className="flex flex-col gap-2 mb-3">
                {!caseFile?.notes ? LIST_FAILED : caseFile.notes.length === 0 ? (
                  <p className="text-xs text-[var(--color-ash)] italic font-serif">No internal notes on this user.</p>
                ) : caseFile.notes.map((n) => (
                  <div key={n.id} className="card-surface p-3 text-xs">
                    <div className="flex justify-between mb-1">
                      <strong className="text-[var(--color-blood)]">{authorLabel(n.profiles)}</strong>
                      <span className="text-[var(--color-ash)]">{new Date(n.created_at).toLocaleString()}</span>
                    </div>
                    <div className="text-[var(--color-bone)]">{n.note}</div>
                  </div>
                ))}
              </div>
              <form onSubmit={handleAddNote} className="flex gap-2">
                <input
                  type="text"
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder="Leave a behavioral note…"
                  className="flex-1 bg-[var(--color-void)] border border-[var(--color-line)] px-3 py-2 text-xs text-[var(--color-bone)] focus:border-[var(--color-ember)] outline-none"
                />
                <button type="submit" className={GHOST_BTN}>Add</button>
              </form>
            </section>
          </div>
        )}
      </div>
    </div>
  )
}
