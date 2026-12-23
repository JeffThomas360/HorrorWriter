import { useState } from 'react'
import ModBadge from './ModBadge'

/**
 * Avatar + name + handle + optional meta block. Shared between the editable
 * Profile page and the public UserProfile page.
 *
 * Falls back to the initial letter when avatar_url is missing OR fails to
 * load (broken image, 404, CORS). A new avatar_url gets a fresh try.
 */
// `as` sets the name's heading level: the public profile page makes it the h1.
export default function ProfileHead({ profile, children, as: Heading = 'h3' }) {
  const [brokenUrl, setBrokenUrl] = useState(null)
  const initial = (profile.display_name?.[0] || profile.handle?.[0] || '?').toUpperCase()
  const showImage = profile.avatar_url && profile.avatar_url !== brokenUrl

  return (
    <div className="flex items-center gap-4 min-w-0">
      {showImage ? (
        <img
          src={profile.avatar_url}
          alt=""
          width="80"
          height="80"
          className="w-20 h-20 shrink-0 rounded-full object-cover border border-[var(--color-line)]"
          onError={() => setBrokenUrl(profile.avatar_url)}
        />
      ) : (
        <div aria-hidden="true" className="w-20 h-20 shrink-0 rounded-full border border-[var(--color-line)] bg-[var(--color-bg-surface)] flex items-center justify-center font-serif text-3xl">{initial}</div>
      )}
      <div className="min-w-0">
        <Heading>
          {profile.display_name || profile.handle}
          <ModBadge role={profile.mod_role} />
        </Heading>
        <div className="handle">@{profile.handle}</div>
        {children}
      </div>
    </div>
  )
}
