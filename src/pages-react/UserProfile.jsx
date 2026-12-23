import { useEffect, useState } from 'react'
import { getProfileByHandle } from '../lib/profile'
import ProfileHead from '../components/ProfileHead'
import ReportModal from '../components/ReportModal'
import FollowButton from '../components/FollowButton'
import BlockButton from '../components/BlockButton'
import { withProviders } from '../components/Providers'
import { coverPlate } from '../lib/coverArt'

// initialProfile comes from the page's server-side lookup, so the profile is in
// the HTML search engines see instead of a loading placeholder.
function UserProfile({ handle, initialProfile }) {
  const seeded = initialProfile?.handle === handle ? initialProfile : null
  const [profile, setProfile] = useState(seeded)
  const [status, setStatus] = useState(seeded ? 'found' : 'loading')
  const [reportTarget, setReportTarget] = useState(null)

  useEffect(() => {
    if (seeded) return
    let cancelled = false
    setStatus('loading')
    getProfileByHandle(handle)
      .then((p) => {
        if (cancelled) return
        if (!p) { setStatus('notfound'); return }
        setProfile(p)
        setStatus('found')
      })
      .catch(() => { if (!cancelled) setStatus('error') })
    return () => { cancelled = true }
  }, [handle])

  if (status === 'loading') {
    return (
      <div className="flex items-center min-h-[40vh]">
        <p className="text-[var(--color-ash)] animate-pulse">Loading…</p>
      </div>
    )
  }

  if (status === 'notfound') {
    return (
      <div className="flex min-h-[50vh] flex-col items-start justify-center">
        <h1 className="title mb-7 [overflow-wrap:anywhere]">No writer named @{handle} here.</h1>
        <a href="/" className="btn">Back home</a>
      </div>
    )
  }

  if (status === 'error') {
    return (
      <div className="flex min-h-[50vh] flex-col items-start justify-center">
        <h1 className="title mb-5">Something went wrong.</h1>
        <p className="text-lg">Couldn't load this profile. Try again in a moment.</p>
      </div>
    )
  }

  const joinedFmt = profile.created_at
    // Fixed locale and zone: the server and the browser must render the same text.
    ? new Date(profile.created_at).toLocaleDateString('en-US', {
        year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
      })
    : null

  return (
    <div>
      {/* The engraving is picked by the writer's id, the way a story's cover is. */}
      <div className="masthead masthead-plate bleed">
        <div className="masthead-inner">
          <div className="masthead-text min-w-0 max-sm:col-span-2">
            <ProfileHead profile={profile} as="h1" />
            {profile.bio && <p className="masthead-lede whitespace-pre-line [overflow-wrap:anywhere]">{profile.bio}</p>}
          </div>
          <div className="arch masthead-arch hidden sm:block">
            <img src={coverPlate(profile.id).src} width="440" height="600" alt="" />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-10 gap-y-5">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-[var(--color-ash)]">
          {profile.pronouns && <span>Pronouns: {profile.pronouns}</span>}
          {joinedFmt && <span>Joined {joinedFmt}</span>}
          {profile.location && <span>{profile.location}</span>}
          {profile.website_url && (
            profile.website_url.trim().startsWith('http://') || profile.website_url.trim().startsWith('https://') ? (
              <a
                href={profile.website_url.trim()}
                target="_blank"
                rel="noopener noreferrer"
                className="link py-2 [overflow-wrap:anywhere]"
              >
                {profile.website_url}
              </a>
            ) : (
              <span className="[overflow-wrap:anywhere]">{profile.website_url}</span>
            )
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <FollowButton targetProfileId={profile.id} />
          <BlockButton targetUserId={profile.id} targetHandle={profile.handle} />
          <button className="btn" onClick={() => setReportTarget({ type: 'user', id: profile.id })}>
            Report user
          </button>
        </div>
      </div>

      <ReportModal
        isOpen={!!reportTarget}
        onClose={() => setReportTarget(null)}
        targetType={reportTarget?.type}
        targetId={reportTarget?.id}
      />
    </div>
  )
}

export default withProviders(UserProfile)
