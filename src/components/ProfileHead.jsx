import { useState } from 'react'
import ModBadge from './ModBadge'
import MemberBadges from './MemberBadges'

/**
 * Avatar + name + handle + optional meta block. Shared between the editable
 * Profile page and the public UserProfile page.
 *
 * Falls back to the initial letter when avatar_url is missing OR fails to
 * load (broken image, 404, CORS). A new avatar_url gets a fresh try.
 */
// `as` sets the name's heading level: the public profile page makes it the h1, page-title size.
export default function ProfileHead({ profile, children, as: Heading = 'h3' }) {
  const [brokenUrl, setBrokenUrl] = useState(null)
  const initial = (profile.display_name?.[0] || profile.handle?.[0] || '?').toUpperCase()
  const showImage = profile.avatar_url && profile.avatar_url !== brokenUrl

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-4 min-w-0">
      {showImage ? (
        <img
          src={profile.avatar_url}
          alt=""
          width="80"
          height="80"
          className="w-20 h-20 shrink-0 rounded-full object-cover"
          onError={() => setBrokenUrl(profile.avatar_url)}
        />
      ) : (
        <div aria-hidden="true" className="w-20 h-20 shrink-0 rounded-full bg-[var(--color-raised)] flex items-center justify-center font-display text-5xl leading-none">{initial}</div>
      )}
      <div className="min-w-0">
        <Heading className={`[overflow-wrap:anywhere] ${Heading === 'h1' ? 'title' : 'text-3xl'}`}>
          {profile.display_name || profile.handle}
        </Heading>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 text-[var(--color-ash)]">
          <span className="[overflow-wrap:anywhere]">@{profile.handle}</span>
          <ModBadge role={profile.mod_role} />
          <MemberBadges userId={profile.id} />
        </div>
        {children}
      </div>
    </div>
  )
}
