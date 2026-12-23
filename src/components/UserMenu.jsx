import { useAuth } from './AuthContext';
import { supabase } from '../supabaseClient';
import { withProviders } from './Providers';

/**
 * The right-hand end of the header. Space is tight below 1024px, so there the handle is
 * read out but not shown and Sign Out is an icon; on phones Help and Sign Out sit in
 * the menu instead (NavModLinks, mobile).
 */
function UserMenu() {
  const { session, profile, isLoading } = useAuth();

  if (isLoading) {
    return <span className="text-xs text-[var(--color-ash)]">Loading…</span>;
  }

  if (!session) {
    return (
      <div className="flex items-center gap-4">
        <a href="/help/" className="hidden md:block py-2 text-sm">Help</a>
        <button
          className="btn px-4! lg:px-5! whitespace-nowrap"
          onClick={() => {
            window.dispatchEvent(new CustomEvent('open-signin'));
          }}
        >
          Sign In
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1 lg:gap-4">
      <a href="/profile/" className="relative flex min-h-11 min-w-10 items-center justify-center gap-2.5">
        {profile?.avatar_url ? (
          <img
            src={profile.avatar_url}
            alt=""
            className="w-9 h-9 shrink-0 rounded-full object-cover"
            width="36"
            height="36"
          />
        ) : (
          <span aria-hidden="true" className="w-9 h-9 shrink-0 rounded-full bg-[var(--color-raised)] flex items-center justify-center text-xs font-semibold">
            {profile?.handle ? profile.handle.slice(0, 2).toUpperCase() : '??'}
          </span>
        )}
        <span className="sr-only lg:not-sr-only">
          <span className="block max-w-20 xl:max-w-48 truncate text-sm">@{profile?.handle}</span>
        </span>
      </a>
      <a href="/help/" className="hidden lg:block py-2 text-sm">Help</a>
      <div className="hidden md:block">
        <button
          className="btn relative px-3! lg:px-5! border-transparent! lg:border-[var(--color-line-hi)]! whitespace-nowrap"
          title="Sign Out"
          onClick={() => supabase?.auth.signOut()}
        >
          <svg className="w-5 h-5 lg:hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9" />
          </svg>
          <span className="sr-only lg:not-sr-only">Sign Out</span>
        </button>
      </div>
    </div>
  );
}

export default withProviders(UserMenu);
