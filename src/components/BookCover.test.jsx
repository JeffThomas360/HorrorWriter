import { render, screen, cleanup } from '@testing-library/react'
import { test, expect, describe, afterEach } from 'vitest'

const BookCover = (await import('./BookCover')).default

afterEach(() => cleanup())

const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString()

describe('BookCover', () => {
  test('renders a standalone story with real stats', () => {
    const story = {
      id: 'story-1',
      title: 'The Black Lagoon',
      lede: 'Something lurks in the water.',
      cover: 'cyan',
      content: 'word '.repeat(460),
      created_at: daysAgo(3),
      profiles: { handle: 'horrorfan' },
      comments_count: 5,
      series_books: []
    }
    const { container } = render(<BookCover story={story} />)

    expect(screen.getByText('The Black Lagoon')).toBeInTheDocument()
    expect(screen.getByText('@horrorfan')).toBeInTheDocument()
    expect(screen.getByText('5 critiques')).toBeInTheDocument()
    expect(screen.getByText('2 min read')).toBeInTheDocument()
    expect(screen.getByText('New')).toBeInTheDocument()
    expect(container.querySelector('.book-cyan')).not.toBeNull()
    expect(container.querySelector('a').getAttribute('href')).toBe('/library/read/story-1/')
  })

  // series_books.sort_order is 0-based (src/lib/series.js), so position 1 is the second story.
  test('renders a series story with its volume', () => {
    const story = {
      id: 'story-2',
      title: 'Haunted Manor Part 2',
      created_at: daysAgo(40),
      profiles: { handle: 'ghoul' },
      comments_count: 1,
      series_books: [{ sort_order: 1, series: { id: 'ser-1', title: 'Haunted Chronicles' } }]
    }
    render(<BookCover story={story} />)

    expect(screen.getByText('Vol 2')).toBeInTheDocument()
    expect(screen.getByText('Haunted Chronicles')).toBeInTheDocument()
    expect(screen.getByText('1 critique')).toBeInTheDocument()
    expect(screen.queryByText('New')).toBeNull()
  })

  // Regression: positions 0 and 1 both rendered "Vol 1", and every later story read one volume low.
  test.each([[0, 'Vol 1'], [1, 'Vol 2'], [6, 'Vol 7']])('series position %i is %s', (sortOrder, label) => {
    render(<BookCover story={{
      id: 'x', title: 'x', created_at: daysAgo(40),
      series_books: [{ sort_order: sortOrder, series: { id: 'ser-1', title: 'Haunted Chronicles' } }]
    }} />)
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  // Honesty rule: no invented numbers. Without text there is no read time.
  test('shows no read time when the story text is missing, and invites a first reader at 0 critiques', () => {
    render(<BookCover story={{ id: 's3', title: 'Untold', created_at: daysAgo(1), comments_count: 0 }} />)
    expect(screen.queryByText(/min read/)).toBeNull()
    expect(screen.getByText('Needs a first reader')).toBeInTheDocument()
  })

  test('a classic links by slug and credits its author and year', () => {
    const poe = {
      id: 'a4c1e000-0000-4000-8000-000000000001',
      slug: 'archive-tell-tale-heart',
      archive_author: 'Edgar Allan Poe',
      author_id: null,
      title: 'The Tell-Tale Heart',
      cover: 'blood',
      content: 'word '.repeat(2076),
      created_at: '1843-01-01T00:00:00Z',
      comments_count: 0
    }
    const { container } = render(<BookCover story={poe} />)

    expect(container.querySelector('a').getAttribute('href')).toBe('/library/read/archive-tell-tale-heart/')
    expect(screen.getByText('Edgar Allan Poe')).toBeInTheDocument()
    expect(screen.getByText('1843')).toBeInTheDocument()
    expect(screen.getByText('9 min read')).toBeInTheDocument()
    expect(screen.queryByText('Needs a first reader')).toBeNull()
  })

  test('preview mode draws the same card without a link', () => {
    const { container } = render(<BookCover story={{ id: 'preview', title: 'Draft', created_at: daysAgo(0) }} preview />)
    expect(container.querySelector('a')).toBeNull()
    expect(screen.getByRole('img', { name: /Preview of your Library card: Draft/ })).toBeInTheDocument()
  })

  test('the same story always gets the same engraving', () => {
    const story = { id: 'stable', title: 'Same', created_at: daysAgo(5) }
    const src = () => render(<BookCover story={story} />).container.querySelector('img').getAttribute('src')
    const first = src()
    cleanup()
    expect(src()).toBe(first)
  })

  test('a shelf can hand the book another engraving, so neighbours never match', () => {
    const story = { id: 'stable', title: 'Same', created_at: daysAgo(5) }
    const { container } = render(<BookCover story={story} plate={{ src: '/art/bell.webp' }} />)
    expect(container.querySelector('img').getAttribute('src')).toBe('/art/bell.webp')
  })
})
