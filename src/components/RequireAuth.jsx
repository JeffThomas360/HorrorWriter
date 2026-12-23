import { useEffect } from 'react'
import { useAuth } from './AuthContext'

/**
 * Wraps a route that requires the visitor to be signed in. If the auth
 * state is still loading, render a placeholder; if the visitor is not
 * signed in, pop the sign-in modal (via global window custom event)
 * and show a friendly prompt.
 */
export default function RequireAuth({ children }) {
  const { user, isLoading } = useAuth()

  useEffect(() => {
    if (!isLoading && !user) {
      window.dispatchEvent(new CustomEvent('open-signin'))
    }
  }, [isLoading, user])

  if (isLoading) {
    return (
      <section className="flex min-h-[40vh] items-center">
        <p className="text-[var(--color-ash)] animate-pulse">Loading…</p>
      </section>
    )
  }

  if (!user) {
    return (
      <section className="flex min-h-[50vh] flex-col items-start justify-center">
        <h2 className="text-5xl sm:text-6xl mb-4">Sign in required</h2>
        <p className="text-lg mb-7">You need to be signed in to view this page.</p>
        <button
          className="btn btn-primary btn-lg"
          onClick={() => window.dispatchEvent(new CustomEvent('open-signin'))}
        >
          Sign In
        </button>
      </section>
    )
  }

  return children
}
