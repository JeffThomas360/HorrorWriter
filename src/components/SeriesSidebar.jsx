import { useEffect } from 'react'
import { storyPath } from '../lib/urls'

function PartsList({ allBooks, currentIndex, onClose }) {
  return (
    <>
      <ol className="flex flex-col gap-1">
        {allBooks.map((book, idx) => {
          const isCurrentPart = idx === currentIndex
          return (
            <li key={book.id} className={`-mx-3 rounded-md px-3 py-2.5 ${isCurrentPart ? 'bg-[var(--color-raised)]' : ''}`}>
              <a href={storyPath(book.id)} onClick={onClose} className={`block leading-snug ${isCurrentPart ? 'font-semibold' : ''}`}>
                {idx + 1}. {book.title}
              </a>
              <span className="text-xs text-[var(--color-ash)]">
                {isCurrentPart ? 'You are here' : idx < currentIndex ? 'Earlier part' : 'Later part'}
              </span>
            </li>
          )
        })}
      </ol>

      <div className="mt-6 flex gap-3">
        {currentIndex > 0 && (
          <a href={storyPath(allBooks[currentIndex - 1].id)} onClick={onClose} className="btn flex-1">Previous</a>
        )}
        {currentIndex < allBooks.length - 1 && (
          <a href={storyPath(allBooks[currentIndex + 1].id)} onClick={onClose} className="btn flex-1">Next</a>
        )}
      </div>
    </>
  )
}

export default function SeriesSidebar({ seriesContext, isOpen, onClose, isMobile }) {
  useEffect(() => {
    // Close sidebar on escape key
    const handleEscape = (e) => {
      if (e.key === 'Escape') {
        onClose()
      }
    }
    if (isOpen) {
      window.addEventListener('keydown', handleEscape)
    }
    return () => window.removeEventListener('keydown', handleEscape)
  }, [isOpen, onClose])

  if (!seriesContext) return null

  const { series, allBooks, currentIndex } = seriesContext

  // Desktop: beside the text, staying in view while it scrolls
  if (!isMobile) {
    return (
      <aside className="sticky top-24 mt-8 max-h-[calc(100vh-8rem)] overflow-y-auto rounded-md bg-[var(--color-surface)] p-6">
        <h3 className="text-xl leading-snug">{series.title}</h3>
        {series.profiles?.handle && (
          <p className="text-xs text-[var(--color-ash)]">by @{series.profiles.handle}</p>
        )}
        <div className="mt-5">
          <PartsList allBooks={allBooks} currentIndex={currentIndex} onClose={onClose} />
        </div>
      </aside>
    )
  }

  // Mobile: a sheet from the bottom of the screen
  if (!isOpen) return null
  return (
    <>
      <div onClick={onClose} className="fixed inset-0 z-[997] bg-black/70" />
      <div className="fixed inset-x-0 bottom-0 z-[998] max-h-[80vh] overflow-y-auto rounded-t-2xl bg-[var(--color-surface)] p-6">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h3 className="text-xl leading-snug">{series.title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close the parts list"
            className="-mr-2 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full cursor-pointer hover:bg-[var(--color-raised)]"
          >
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <PartsList allBooks={allBooks} currentIndex={currentIndex} onClose={onClose} />
      </div>
    </>
  )
}
