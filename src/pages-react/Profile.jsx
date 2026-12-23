import { useEffect, useState, useCallback, useId, cloneElement } from 'react'
import { useAuth } from '../components/AuthContext'
import { updateProfile } from '../lib/profile'
import { HANDLE_RE } from '../lib/handleChoice'
import { registerPasskey, deletePasskey } from '../lib/passkey'
import { supabase } from '../supabaseClient'
import ProfileHead from '../components/ProfileHead'
import ProfilePicture from '../components/ProfilePicture'
import DeleteAccount from '../components/DeleteAccount'
import EmailPrefSwitch from '../components/EmailPrefSwitch'
import SealedWritingPrompt from '../components/SealedWritingPrompt'
import KeptRitualEntries from '../components/KeptRitualEntries'
import KeptStories from '../components/KeptStories'
import DownloadMyWriting from '../components/DownloadMyWriting'
import { toast } from '../lib/notify'
import { withProviders } from '../components/Providers'
import RequireAuth from '../components/RequireAuth'

const PASSKEY_LABEL = {
  'cross-platform': 'Synced passkey',
  'platform': 'Device-bound passkey',
}

function Profile() {
  const { user, profile, refreshProfile } = useAuth()
  const [form, setForm] = useState({
    handle: '',
    display_name: '',
    bio: '',
    location: '',
    pronouns: '',
    website_url: '',
  })
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState(null)

  const [passkeys, setPasskeys] = useState([])
  const [loadingPasskeys, setLoadingPasskeys] = useState(false)
  const [enrollingPasskey, setEnrollingPasskey] = useState(false)
  const [deletingPasskeyId, setDeletingPasskeyId] = useState(null)

  const loadPasskeys = useCallback(async () => {
    if (!supabase || !user) return
    setLoadingPasskeys(true)
    try {
      const { data } = await supabase
        .from('passkey_credentials')
        .select('id, created_at, last_used_at, attachment')
        .eq('user_id', user.id)
        .order('created_at', { ascending: true })
      setPasskeys(data ?? [])
    } catch (_) {
    } finally {
      setLoadingPasskeys(false)
    }
  }, [user])

  useEffect(() => { loadPasskeys() }, [loadPasskeys])

  useEffect(() => {
    if (profile) {
      setForm({
        handle: profile.handle || '',
        display_name: profile.display_name || '',
        bio: profile.bio || '',
        location: profile.location || '',
        pronouns: profile.pronouns || '',
        website_url: profile.website_url || '',
      })
    }
    // Only when a saved field really changes: a new picture also reloads the profile, and must not
    // wipe what is typed but not saved yet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.handle, profile?.display_name, profile?.bio, profile?.location, profile?.pronouns, profile?.website_url])

  if (!profile) {
    return (
      <div className="flex items-center min-h-[40vh]">
        <p className="text-[var(--color-ash)] animate-pulse">Loading profile…</p>
      </div>
    )
  }

  const onChange = (k) => (e) => {
    let val = e.target.value
    if (k === 'handle') {
      val = val.toLowerCase().replace(/\s+/g, '')
    }
    setForm((f) => ({ ...f, [k]: val }))
  }

  const onSave = async (e) => {
    e.preventDefault()
    setStatus(null)
    if (!HANDLE_RE.test(form.handle)) {
      setStatus({ error: 'Handle must be 3-30 chars: a-z, 0-9, hyphens, underscores, or dots only.' })
      return
    }
    if (form.website_url && !/^https?:\/\//i.test(form.website_url.trim())) {
      setStatus({ error: 'Website must start with http:// or https://' })
      return
    }
    if (profile.handle && form.handle !== profile.handle) {
      const ok = window.confirm(
        `Change your handle from @${profile.handle} to @${form.handle}?\n\n` +
        `Anyone who has bookmarked or linked to your old profile URL will get a "no such writer" page.`
      )
      if (!ok) return
    }
    setSaving(true)
    try {
      await updateProfile(user.id, form)
      await refreshProfile()
      setStatus('saved')
      toast.success('Profile updated')
    } catch (err) {
      const msg = err?.message?.includes('duplicate')
        ? 'That handle is already taken.'
        : err?.message || 'Save failed.'
      setStatus({ error: msg })
      toast.error(msg)
    } finally {
      setSaving(false)
    }
  }

  const onAddPasskey = async () => {
    setEnrollingPasskey(true)
    setStatus(null)
    try {
      await registerPasskey()
      await loadPasskeys()
      setStatus('passkey_enrolled')
      toast.success('Passkey added successfully')
    } catch (err) {
      setStatus({ error: err.message })
      toast.error(err.message)
    } finally {
      setEnrollingPasskey(false)
    }
  }

  const onDeletePasskey = async (id) => {
    if (!window.confirm('Remove this passkey? You can always add a new one.')) return
    setDeletingPasskeyId(id)
    setStatus(null)
    try {
      await deletePasskey(id)
      await loadPasskeys()
      setStatus(null)
      toast.success('Passkey removed')
    } catch (err) {
      setStatus({ error: err.message })
      toast.error(err.message)
    } finally {
      setDeletingPasskeyId(null)
    }
  }

  const joinedFmt = profile.created_at
    ? new Date(profile.created_at).toLocaleDateString(undefined, {
        year: 'numeric', month: 'short', day: 'numeric',
      })
    : null

  return (
    <div className="pt-6 pb-12">
      <h1 className="title mb-10">Edit profile</h1>
      <SealedWritingPrompt />

      <div className="grid gap-x-20 gap-y-14 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <aside className="flex flex-col items-start gap-7 lg:order-last lg:sticky lg:top-28 lg:self-start">
          <ProfileHead profile={profile} as="h2">
            {joinedFmt && <p className="mt-0.5 text-xs text-[var(--color-ash)]">Joined {joinedFmt}</p>}
          </ProfileHead>
          <ProfilePicture userId={user.id} hasPicture={!!profile.avatar_url} onChanged={refreshProfile} />
          <ul className="flex flex-wrap gap-x-6 lg:flex-col">
            <li><a href="/my-stories/" className="link inline-block py-2">My stories</a></li>
            <li><a href="/my-reports/" className="link inline-block py-2">My reports</a></li>
            <li><a href="/my-tickets/" className="link inline-block py-2">My tickets</a></li>
          </ul>
        </aside>

        <div className="flex min-w-0 max-w-3xl flex-col gap-16">
          <form onSubmit={onSave} className="grid gap-x-5 gap-y-6 sm:grid-cols-2">
            <Field label="Handle" hint="Lowercase, numbers, hyphens, underscores, and dots only. Used in your profile URL.">
              <input
                value={form.handle}
                onChange={onChange('handle')}
                required
                className="field"
              />
            </Field>
            <Field label="Display name">
              <input
                value={form.display_name}
                onChange={onChange('display_name')}
                placeholder="What you'd like to be called"
                className="field"
              />
            </Field>
            <Field label="Bio" wide>
              <textarea
                value={form.bio}
                onChange={onChange('bio')}
                rows={4}
                placeholder="What you write. What you read. What gets stuck in the bath drain."
                className="field"
              />
            </Field>
            <Field label="Location">
              <input
                value={form.location}
                onChange={onChange('location')}
                placeholder="Ohio"
                className="field"
              />
            </Field>
            <Field label="Pronouns">
              <input
                value={form.pronouns}
                onChange={onChange('pronouns')}
                placeholder="she/her, they/them, …"
                className="field"
              />
            </Field>
            <Field label="Website" wide>
              <input
                value={form.website_url}
                onChange={onChange('website_url')}
                placeholder="https://…"
                type="url"
                className="field"
              />
            </Field>

            <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving…' : 'Save changes'}
              </button>
              {status === 'saved' && <span className="form-ok text-[var(--color-upside)]">Saved</span>}
              {status === 'passkey_enrolled' && <span className="form-ok text-[var(--color-upside)]">Passkey added</span>}
              {status?.error && <span className="form-err text-[var(--color-ember)]">{status.error}</span>}
            </div>
          </form>

          <EmailPrefSwitch />

          <section>
            <h2 className="text-4xl mb-4">Fast sign-in</h2>
            <p className="mb-6">
              Passkeys let you sign in with Face ID, Touch ID, your device PIN — or your Bitwarden vault. No email needed.
            </p>

            {loadingPasskeys ? (
              <p className="mb-6 text-[var(--color-ash)]">Loading passkeys…</p>
            ) : passkeys.length > 0 ? (
              <ul className="mb-6">
                {passkeys.map((pk) => (
                  <li key={pk.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-[var(--color-line)] py-4">
                    <svg className="w-6 h-6 shrink-0 text-[var(--color-ember)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
                    </svg>
                    <div className="mr-auto">
                      <p className="font-semibold">{PASSKEY_LABEL[pk.attachment] ?? 'Passkey'}</p>
                      <p className="flex flex-wrap gap-x-4 text-xs text-[var(--color-ash)]">
                        <span>Added {new Date(pk.created_at).toLocaleDateString()}</span>
                        {pk.last_used_at && <span>Last used {new Date(pk.last_used_at).toLocaleDateString()}</span>}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn"
                      disabled={deletingPasskeyId === pk.id}
                      onClick={() => onDeletePasskey(pk.id)}
                    >
                      {deletingPasskeyId === pk.id ? 'Removing…' : 'Remove'}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mb-6 text-[var(--color-ash)]">No passkeys set up yet.</p>
            )}

            <button
              type="button"
              className="btn"
              disabled={enrollingPasskey}
              onClick={onAddPasskey}
            >
              {enrollingPasskey ? 'Follow your browser prompt…' : 'Add a passkey'}
            </button>
            <p className="mt-4 text-xs text-[var(--color-ash)]">
              Your browser will ask where to save it — this device (Windows Hello, Touch ID),
              your phone, a security key, or a password manager like Bitwarden or 1Password.
            </p>

            <details className="mt-4">
              <summary className="cursor-pointer py-2 hover:text-[var(--color-ember)]">Using a password manager?</summary>
              <div className="mt-2 flex flex-col gap-3">
                <p>
                  To save it to a password manager instead of this device:
                </p>
                <ol className="list-decimal pl-5 flex flex-col gap-2 [overflow-wrap:anywhere]">
                  <li>
                    <strong>Install and unlock</strong> your manager’s browser extension, and turn on <em>“Ask to save and use passkeys”</em> in settings.
                  </li>
                  <li>
                    <strong>Chrome / Edge:</strong> open <code>chrome://settings/passkeys</code> (Edge: <code>edge://settings/passkeys</code>) and enable your manager as provider.
                  </li>
                  <li>
                    <strong>Firefox:</strong> Make sure the extension is allowed to run on all sites under <code>about:addons</code>.
                  </li>
                  <li>
                    Click <strong>Add a passkey</strong> and choose your manager.
                  </li>
                </ol>
              </div>
            </details>
          </section>

          <div>
            <DownloadMyWriting />
            <KeptStories />
            <KeptRitualEntries />
          </div>

          <DeleteAccount />
        </div>
      </div>
    </div>
  )
}

function Field({ label, hint, wide = false, children }) {
  // Associate the label with its control so screen readers (and getByLabel in
  // tests) can resolve the field by its visible name.
  const id = useId()
  return (
    <div className={`flex flex-col gap-1.5 ${wide ? 'sm:col-span-2' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {cloneElement(children, { id })}
      {hint && <span className="text-xs text-[var(--color-ash)]">{hint}</span>}
    </div>
  )
}

function ProfileWithAuth(props) {
  return (
    <RequireAuth>
      <Profile {...props} />
    </RequireAuth>
  )
}

export default withProviders(ProfileWithAuth)
