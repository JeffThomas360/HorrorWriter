import { seriesPath } from '../lib/urls'

/**
 * Where a story sits in its series, above the title page. On phones it stays
 * under the site header, because it holds the button that opens the parts list.
 */
export default function SeriesContextBar({ seriesContext, onToggleSidebar, isMobile }) {
  if (!seriesContext) return null

  const { series, allBooks, currentIndex } = seriesContext
  const currentBook = allBooks[currentIndex]
  const totalParts = allBooks.length
  const partNumber = currentIndex + 1

  return (
    <div className="bleed sticky top-18 z-40 -mt-8 bg-[var(--color-raised)] lg:static">
      <div className="mx-auto flex max-w-[74rem] items-center justify-between gap-4 px-6 py-2 lg:py-3">
        <div className="flex min-w-0 flex-col leading-snug lg:flex-row lg:items-baseline lg:gap-6">
          <a href={seriesPath(series.id)} className="link truncate">{series.title}</a>
          <span className="truncate">Part {partNumber} of {totalParts}: {currentBook.title}</span>
        </div>
        {isMobile && (
          <button type="button" onClick={onToggleSidebar} className="btn shrink-0">Expand series</button>
        )}
      </div>
    </div>
  )
}
