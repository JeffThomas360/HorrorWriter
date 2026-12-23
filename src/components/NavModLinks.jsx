import { useAuth } from './AuthContext'
import { supabase } from '../supabaseClient'
import { withProviders } from './Providers'
import { isMod } from '../lib/moderation'

/**
 * The nav links that depend on who is signed in. The nav itself is static Astro markup
 * with no access to the client auth session, hence a small island.
 *
 * Moderation and Admin show for mods and the Keeper only (gated client-side; the data is
 * governed by RLS). The phone menu also carries Help and Sign out, which the header has
 * no room for at that width.
 */
function NavModLinks({ variant = 'desktop' }) {
  const { session, profile, isLoading } = useAuth()
  const mobile = variant === 'mobile'
  const mod = !isLoading && isMod(profile)
  const linkClass = mobile ? 'py-3' : 'py-2'

  return (
    <>
      {mod && <a href="/moderation/" className={linkClass}>Moderation</a>}
      {mod && profile?.mod_role === 'keeper' && <a href="/admin/" className={linkClass}>Admin</a>}
      {mobile && <a href="/help/" className={linkClass}>Help</a>}
      {mobile && !isLoading && session && (
        <button
          type="button"
          className="py-3 text-left cursor-pointer hover:text-[var(--color-ember)]"
          onClick={() => supabase?.auth.signOut()}
        >
          Sign out
        </button>
      )}
    </>
  )
}

export default withProviders(NavModLinks)
