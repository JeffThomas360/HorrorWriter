import { useEffect, useState } from 'react'
import { fetchSeriesWithBooks } from '../lib/series'
import { withProviders } from '../components/Providers'
import BookCover from '../components/BookCover'
import { shelfPlates } from '../lib/coverArt'
import NameBadges from '../components/NameBadges'
import TitlePage from '../components/TitlePage'
import { storyPath } from '../lib/urls'

function SeriesHub({ seriesId }) {
  const [series, setSeries] = useState(null)
  const [books, setBooks] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    async function load() {
      try {
        const result = await fetchSeriesWithBooks(seriesId)
        if (result) {
          setSeries(result.series)
          setBooks(result.books)
        } else {
          setError('Series not found')
        }
      } catch (err) {
        console.error('Error loading series:', err)
        setError('Failed to load series')
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [seriesId])

  if (loading) {
    return <p className="py-16 text-[var(--color-ash)] animate-pulse">Loading series…</p>
  }

  if (error || !series) {
    return (
      <div className="max-w-xl py-16">
        <h1 className="title mb-8">{error || 'Series not found'}</h1>
        <a href="/library/" className="btn">Back to the Library</a>
      </div>
    )
  }

  const plates = shelfPlates(books)

  return (
    <>
      <TitlePage title={series.title} book={books[0]} className="-mt-8">
        {series.description && (
          <p className="mt-6 max-w-[34rem] text-xl leading-normal lg:text-[1.375rem]">{series.description}</p>
        )}
        <p className="mt-6 flex flex-wrap gap-x-6 text-[var(--color-ash)]">
          {series.profiles?.handle && (
            <span>
              A series by{' '}
              <a href={`/u/${series.profiles.handle}/`} className="link">@{series.profiles.handle}</a>
            </span>
          )}
          <NameBadges userId={series.author_id} />
          <span>{books.length} {books.length === 1 ? 'story' : 'stories'}</span>
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          {books[0] && <a href={storyPath(books[0].id)} className="btn btn-primary">Start reading</a>}
          <a href="/library/" className="btn">Back to the Library</a>
        </div>
      </TitlePage>

      <ol className="mt-16 grid grid-cols-2 gap-x-5 gap-y-12 sm:gap-x-8 md:grid-cols-3 lg:grid-cols-4">
        {books.map((book, idx) => (
          <li key={book.id} className="flex flex-col gap-3">
            {/* Numbered by reading order (1..n), whatever gaps the saved positions
                have. The series' own title is above, so its line says which part. */}
            <BookCover
              plate={plates[idx]}
              story={{
                ...book,
                profiles: series.profiles,
                series_books: [{ sort_order: idx, series: { id: series.id, title: `Part ${idx + 1} of ${books.length}` } }],
              }}
            />
            {book.series_teaser && (
              <p className="text-[var(--color-ash)]">&ldquo;{book.series_teaser}&rdquo;</p>
            )}
          </li>
        ))}
      </ol>
    </>
  )
}

export default withProviders(SeriesHub)
