import { useEffect } from 'react'

// What a visitor sees when a page's content fails to load. The raw error
// ("TypeError: Failed to fetch", a Postgres message) goes to the console for
// debugging, never on screen: it reads as a broken site and tells a reader
// nothing they can act on. The one action that usually works is trying again.
export default function LoadError({ title, message, onRetry, error }) {
  useEffect(() => {
    if (error) console.error(error)
  }, [error])
  return (
    <div role="alert" className="py-10 max-w-2xl">
      <h2 className="text-4xl sm:text-5xl mb-4">{title}</h2>
      <p className="text-lg text-[var(--color-ash)]">{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn mt-7">
          Try again
        </button>
      )}
    </div>
  )
}
