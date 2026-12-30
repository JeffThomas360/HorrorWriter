import { useEffect } from 'react'
import { useAuth } from './AuthContext'
import { openSignin } from '../lib/openSignin'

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
      openSignin()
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
        <h2 className="text-5xl sm:text-6xl mb-4">Members only from here</h2>
        <p className="text-lg mb-7">Joining is free. You’ll come straight back to this page.</p>
        <button
          className="btn btn-primary btn-lg"
          onClick={() => openSignin()}
        >
          Join or sign in
        </button>
      </section>
    )
  }

  return children
}
