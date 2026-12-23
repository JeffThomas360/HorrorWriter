import { useState } from 'react'
import { useAuth } from '../components/AuthContext'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from '../lib/notify'
import { withProviders } from '../components/Providers'
import RequireAuth from '../components/RequireAuth'
import StoryRemoveControl from '../components/StoryRemoveControl'
import { seriesPath } from '../lib/urls'
import { coverPlate } from '../lib/coverArt'
import {
  fetchMySeriesWithBooks,
  fetchMyBooks,
  createSeriesWithInitialStory,
  addBookToSeries,
  removeBookFromSeries,
  updateBookSortOrder,
  deleteSeries,
} from '../lib/series'

function postedAgo(dateString) {
  if (!dateString) return null
  const d = new Date(dateString)
  const now = new Date()
  const diffDays = Math.floor((now - d) / 86400000)
  if (diffDays === 0) return 'Today'
  if (diffDays === 1) return 'Yesterday'
  if (diffDays < 30) return `${diffDays}d ago`
  const diffMonths = Math.floor(diffDays / 30)
  if (diffMonths < 12) return `${diffMonths}mo ago`
  return `${Math.floor(diffMonths / 12)}y ago`
}

function MyStories() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const [newSeriesOpen, setNewSeriesOpen] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newDescription, setNewDescription] = useState('')
  const [newInitialBookId, setNewInitialBookId] = useState('')
  const [removingId, setRemovingId] = useState(null)

  const seriesQuery = useQuery({
    queryKey: ['my-series', user?.id],
    queryFn: () => fetchMySeriesWithBooks(user.id),
    enabled: !!user,
  })

  const booksQuery = useQuery({
    queryKey: ['my-books', user?.id],
    queryFn: () => fetchMyBooks(user.id),
    enabled: !!user,
  })

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['my-series', user?.id] })
    queryClient.invalidateQueries({ queryKey: ['my-books', user?.id] })
  }

  const createMutation = useMutation({
    mutationFn: createSeriesWithInitialStory,
    onSuccess: () => {
      toast.success('Series created')
      setNewSeriesOpen(false)
      setNewTitle('')
      setNewDescription('')
      setNewInitialBookId('')
      invalidateAll()
    },
    onError: (err) => toast.error(err.message || 'Failed to create series'),
  })

  const addMutation = useMutation({
    mutationFn: addBookToSeries,
    onSuccess: () => { toast.success('Added to series'); invalidateAll() },
    onError: (err) => toast.error(err.message || 'Failed to add to series'),
  })

  const removeMutation = useMutation({
    mutationFn: removeBookFromSeries,
    onSuccess: () => { toast.success('Removed from series'); invalidateAll() },
    onError: (err) => toast.error(err.message || 'Failed to remove from series'),
  })

  const reorderMutation = useMutation({
    mutationFn: updateBookSortOrder,
    onSuccess: () => invalidateAll(),
    onError: (err) => toast.error(err.message || 'Failed to update order'),
  })

  const deleteMutation = useMutation({
    mutationFn: deleteSeries,
    onSuccess: () => { toast.success('Series deleted'); invalidateAll() },
    onError: (err) => toast.error(err.message || 'Failed to delete series'),
  })

  const loading = seriesQuery.isLoading || booksQuery.isLoading
  const series = seriesQuery.data || []
  const books = booksQuery.data || []
  const unassignedBooks = books.filter(b => !b.seriesId)

  const handleCreateSeries = (e) => {
    e.preventDefault()
    if (!newTitle.trim() || !newInitialBookId) return
    createMutation.mutate({
      authorId: user.id,
      title: newTitle,
      description: newDescription,
      initialBookId: newInitialBookId,
    })
  }

  const handleDeleteSeries = (s) => {
    if (!window.confirm(`Delete "${s.title}"? This can't be undone. Your stories won't be deleted — they'll just no longer be part of a series.`)) return
    deleteMutation.mutate(s.id)
  }

  if (loading) return (
    <div className="flex flex-col items-center justify-center min-h-[40vh]">
      <p className="text-[var(--color-ash)] animate-pulse">Loading your stories…</p>
    </div>
  )

  return (
    <div className="py-6">
      <header className="mb-16 flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
        <div>
          <h1 className="title">My stories</h1>
          <p className="mt-4 text-xl">Manage your published stories and the series they belong to.</p>
        </div>
        <a href="/library/publish/" className="btn btn-primary btn-lg">Write a new story</a>
      </header>

      {/* ── Your stories ── */}
      <section className="mb-24">
        <h2 className="mb-6 text-4xl sm:text-5xl">Your stories</h2>

        {books.length === 0 ? (
          <p>
            You haven't published any stories yet.{' '}
            <a href="/library/publish/" className="link">Write your first story</a>
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-[var(--color-line)]">
            {books.map(b => (
              <li key={b.id} className="flex flex-col gap-5 py-6">
                <div className="flex flex-wrap items-center gap-x-6 gap-y-5">
                  <Plate id={b.id} className="w-16" />
                  <div className="min-w-48 flex-1">
                    <h3 className="text-2xl leading-snug">
                      <a href={`/library/read/${b.id}/`} className="hover:underline">{b.title}</a>
                    </h3>
                    <p className="flex flex-wrap gap-x-4 text-[var(--color-ash)]">
                      <span>{postedAgo(b.created_at)}</span>
                      <span>{b.comments_count || 0} {b.comments_count === 1 ? 'critique' : 'critiques'}</span>
                      {b.seriesId
                        ? <span>In: {b.seriesTitle}</span>
                        : series.length === 0 && <span>Not in a series</span>}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {b.seriesId ? (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => removeMutation.mutate({ seriesId: b.seriesId, bookId: b.id })}
                        disabled={removeMutation.isPending}
                      >
                        Remove from series
                      </button>
                    ) : series.length > 0 && (
                      <AddToSeriesControl
                        seriesOptions={series}
                        onAdd={(seriesId) => addMutation.mutate({ seriesId, bookId: b.id })}
                        isPending={addMutation.isPending}
                      />
                    )}
                    <a href={`/library/edit/${b.id}/`} className="btn">Edit</a>
                    <button
                      type="button"
                      onClick={() => setRemovingId(b.id)}
                      aria-expanded={removingId === b.id}
                      className="btn"
                    >
                      Remove
                    </button>
                  </div>
                </div>
                {removingId === b.id && (
                  <StoryRemoveControl
                    book={b}
                    onCancel={() => setRemovingId(null)}
                    onRemoved={(how) => {
                      setRemovingId(null)
                      toast.success(how === 'kept' ? 'Story kept in your vault' : 'Story deleted')
                      invalidateAll()
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ── Your series ── */}
      <section>
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-4xl sm:text-5xl">Your series</h2>
          {!newSeriesOpen && (
            <button type="button" className="btn" onClick={() => setNewSeriesOpen(true)}>New series</button>
          )}
        </div>

        {newSeriesOpen && (
          <form onSubmit={handleCreateSeries} className="mb-12 flex max-w-2xl flex-col gap-6">
            <div className="flex flex-col gap-2">
              <label className="font-semibold">Title</label>
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                required
                placeholder="The Hollow Chronicles"
                className="field"
              />
            </div>
            <div className="flex flex-col gap-2">
              <label className="font-semibold">Description (optional)</label>
              <input
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="A three-part descent into the house that remembers."
                className="field"
              />
            </div>
            <div className="flex flex-col gap-2">
              <label className="font-semibold">Starting story</label>
              <select
                value={newInitialBookId}
                onChange={(e) => setNewInitialBookId(e.target.value)}
                required
                className="field"
              >
                <option value="">Choose a story…</option>
                {unassignedBooks.map(b => (
                  <option key={b.id} value={b.id}>{b.title}</option>
                ))}
              </select>
              {books.length === 0 ? (
                <span className="text-[var(--color-ash)]">
                  A series starts with one of your stories.{' '}
                  <a href="/library/publish/" className="link">Write your first story</a>
                  {' '}and come back to start a series with it.
                </span>
              ) : unassignedBooks.length === 0 && (
                <span className="text-[var(--color-ash)]">
                  All of your stories are already in a series.
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={createMutation.isPending || unassignedBooks.length === 0}
                className="btn btn-primary"
              >
                {createMutation.isPending ? 'Creating…' : 'Create series'}
              </button>
              <button type="button" className="btn" onClick={() => setNewSeriesOpen(false)}>Cancel</button>
            </div>
          </form>
        )}

        {series.length === 0 ? (
          <p>No series yet. Create one to start grouping your stories.</p>
        ) : (
          <div className="flex flex-col gap-6">
            {series.map(s => (
              <div key={s.id} className="rounded-md bg-[var(--color-surface)] p-6 sm:p-8">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h3 className="text-2xl leading-snug">
                      <a href={seriesPath(s.id)} className="hover:underline">{s.title}</a>
                    </h3>
                    {s.description && <p className="mt-1 max-w-2xl">{s.description}</p>}
                  </div>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => handleDeleteSeries(s)}
                    disabled={deleteMutation.isPending}
                  >
                    Delete series
                  </button>
                </div>

                {s.books.length === 0 ? (
                  <p className="mt-4 text-[var(--color-ash)]">No stories in this series yet.</p>
                ) : (
                  <ul className="mt-5 flex flex-col divide-y divide-[var(--color-line)]">
                    {s.books.map(b => (
                      <li key={b.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4">
                        <div className="flex min-w-48 flex-1 items-center gap-4">
                          <Plate id={b.id} className="w-11" />
                          <span className="shrink-0 text-[var(--color-upside)]">
                            Vol {(Number(b.sort_order) || 0) + 1}
                          </span>
                          <a href={`/library/read/${b.id}/`} className="text-lg leading-snug hover:underline">{b.title}</a>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          <label className="flex items-center gap-2 text-[var(--color-ash)]">
                            Position
                            <input
                              type="number"
                              defaultValue={b.sort_order}
                              min={0}
                              className="field w-20!"
                              onBlur={(e) => {
                                const value = Number(e.target.value)
                                if (!Number.isNaN(value) && value !== b.sort_order) {
                                  reorderMutation.mutate({ seriesId: s.id, bookId: b.id, sortOrder: value })
                                }
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            className="btn"
                            onClick={() => removeMutation.mutate({ seriesId: s.id, bookId: b.id })}
                            disabled={removeMutation.isPending}
                          >
                            Remove from series
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

/** The engraving on a story's cover, small. */
function Plate({ id, className }) {
  return (
    <div className={`arch aspect-[3/4] shrink-0 ${className}`}>
      <img src={coverPlate(id).src} width="440" height="600" alt="" loading="lazy" className="scale-105" />
    </div>
  )
}

function AddToSeriesControl({ seriesOptions, onAdd, isPending }) {
  const [selected, setSelected] = useState('')
  return (
    <div className="flex items-center gap-2">
      <select value={selected} onChange={(e) => setSelected(e.target.value)} className="field w-48!">
        <option value="">Add to series…</option>
        {seriesOptions.map(s => (
          <option key={s.id} value={s.id}>{s.title}</option>
        ))}
      </select>
      <button
        type="button"
        className="btn"
        disabled={!selected || isPending}
        onClick={() => { onAdd(selected); setSelected('') }}
      >
        Add
      </button>
    </div>
  )
}

function MyStoriesWithAuth(props) {
  return (
    <RequireAuth>
      <MyStories {...props} />
    </RequireAuth>
  )
}

export default withProviders(MyStoriesWithAuth)
