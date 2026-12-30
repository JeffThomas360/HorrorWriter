import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react'
import { test, expect, vi, afterEach, beforeEach } from 'vitest'

// The story is server-rendered, then re-read in the browser. A re-read that
// fails must never replace a story the reader already has with "Not found".

let bookResult
let critiques = []
let authState = { session: null, profile: null }
vi.mock('../supabaseClient', () => {
  const chain = (result, rows = []) => {
    const q = { select: () => q, eq: () => q, order: () => q, single: () => result(), then: (res, rej) => Promise.resolve({ data: rows, error: null }).then(res, rej) }
    return q
  }
  return {
    supabase: {
      from: (table) => chain(() => (table === 'books' ? bookResult() : Promise.resolve({ data: null, error: null })), table === 'book_comments' ? critiques : []),
    },
  }
})
vi.mock('../components/AuthContext', () => ({
  AuthProvider: ({ children }) => children,
  useAuth: () => authState,
}))
vi.mock('../lib/series', () => ({ fetchStorySeriesContext: () => Promise.resolve(null) }))

const steps = vi.hoisted(() => ({ noteStep: vi.fn() }))
vi.mock('../lib/steps', () => steps)
vi.mock('../components/NameBadges', () => ({ default: ({ userId }) => <i data-testid="badges" data-user={userId} /> }))
// The visual editor never arrives here, so the plain box that stands in for it is what is used.
vi.mock('../components/TextEditor', () => ({ default: null }))
const { default: ReadStory } = await import('./ReadStory')

const id = '726bf613-20ea-4d2c-a0b7-f3fb044d062a'
const book = {
  id, title: 'The Cellar Door', lede: 'It was never locked.', content: 'Down the stairs she went.',
  author_id: 'u1', profiles: { handle: 'bram' }, created_at: '2026-11-01T00:00:00Z', mod_status: 'live',
}
const networkDown = () => Promise.resolve({ data: null, error: { message: 'TypeError: Failed to fetch', code: '' } })

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); critiques = [] })

test('a failed re-read keeps the server-rendered story on screen', async () => {
  const reread = vi.fn(networkDown)
  bookResult = reread
  render(<ReadStory id={id} initialBook={book} />)
  await waitFor(() => expect(reread).toHaveBeenCalled())
  // Let the failed re-read settle before asserting nothing was swapped out.
  await new Promise((r) => setTimeout(r, 50))
  expect(screen.getByRole('heading', { level: 1, name: 'The Cellar Door' })).toBeInTheDocument()
  expect(screen.queryByText('Story not found in the archives.')).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})

test('with no server-rendered story, a failed read offers a retry, not "Not found"', async () => {
  bookResult = networkDown
  render(<ReadStory id={id} />)
  expect(await screen.findByRole('alert')).toHaveTextContent("The story didn't open")
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  expect(screen.queryByText('Story not found in the archives.')).toBeNull()
  expect(screen.queryByText(/Failed to fetch/)).toBeNull()
})

test('a story the database says does not exist is Not found', async () => {
  bookResult = () => Promise.resolve({ data: null, error: { code: 'PGRST116', message: 'no rows' } })
  render(<ReadStory id={id} initialBook={book} />)
  expect(await screen.findByText('Story not found in the archives.')).toBeInTheDocument()
  expect(screen.queryByRole('heading', { level: 1, name: 'The Cellar Door' })).toBeNull()
})

test('read time on the story page matches the Library card (~230 wpm)', () => {
  const fiveMinBook = { ...book, content: 'word '.repeat(1150) }
  bookResult = () => Promise.resolve({ data: fiveMinBook, error: null })
  render(<ReadStory id={id} initialBook={fiveMinBook} />)
  expect(screen.getByText('5 min read')).toBeInTheDocument()
})

test('displays the author critique focus callout when critique_focus is set on the story', () => {
  const focusBook = { ...book, critique_focus: 'pacing' }
  bookResult = () => Promise.resolve({ data: focusBook, error: null })
  render(<ReadStory id={id} initialBook={focusBook} />)
  const banner = screen.getByTestId('author-critique-focus')
  expect(banner).toHaveTextContent('Pacing & Plot Twist')
})

// Where people give up (lib/steps.js). Opening a story notes nothing: the site does not
// record what anyone reads, only that a critique was begun.
test('reading a story notes nothing; writing and posting a critique does', async () => {
  steps.noteStep.mockClear()
  authState = { session: { user: { id: 'reader-1' } }, profile: null }
  try {
    bookResult = () => Promise.resolve({ data: book, error: null })
    render(<ReadStory id={id} initialBook={book} />)
    const box = await screen.findByPlaceholderText(/what worked/i)
    fireEvent.focus(box)
    expect(steps.noteStep).not.toHaveBeenCalled()
    fireEvent.change(box, { target: { value: 'The stairs' } })
    expect(steps.noteStep.mock.calls).toEqual([['reader-1', 'critique', 'started']])
    fireEvent.submit(screen.getByPlaceholderText(/what worked/i).closest('form'))
    expect(steps.noteStep).toHaveBeenCalledWith('reader-1', 'critique', 'submitted')
  } finally {
    authState = { session: null, profile: null }
  }
})

test('the byline carries the author\'s badges', async () => {
  bookResult = () => Promise.resolve({ data: book, error: null })
  render(<ReadStory id={id} initialBook={book} />)
  const byline = (await screen.findByText(/A story by/)).closest('p')
  expect(byline.querySelector('[data-testid=badges]').dataset.user).toBe('u1')
})

// What the critique box's Preview shows is what the author reads.
test('a critique shows its underline, highlight and line breaks, and nothing unsafe', async () => {
  critiques = [{
    id: 'c1', author_id: 'u2', profiles: { handle: 'mary' }, created_at: '2026-11-02T00:00:00Z', mod_status: 'live',
    content: 'The <u>stairs</u> are the <mark>best</mark> part.\nLess fog. <img src="x" onerror="alert(1)">',
  }]
  bookResult = () => Promise.resolve({ data: book, error: null })
  render(<ReadStory id={id} initialBook={book} />)
  const critique = (await screen.findByText('@mary')).closest('article').querySelector('.prose')
  expect(critique.querySelector('u')).toHaveTextContent('stairs')
  expect(critique.querySelector('mark')).toHaveTextContent('best')
  expect(critique.querySelector('br')).not.toBeNull()
  expect(critique.textContent).not.toContain('<u>')
  expect(critique.querySelector('[onerror]')).toBeNull()
})

test('an unposted critique is there on the next visit, for its writer only', async () => {
  bookResult = () => Promise.resolve({ data: book, error: null })
  const visit = async (userId) => {
    cleanup()
    authState = { session: { user: { id: userId } }, profile: null }
    render(<ReadStory id={id} initialBook={book} />)
    return screen.findByPlaceholderText(/what worked/i)
  }
  fireEvent.change(await visit('u2'), { target: { value: 'The door stayed with me.' } })
  expect(await visit('u3')).toHaveValue('')
  steps.noteStep.mockClear()
  expect(await visit('u2')).toHaveValue('The door stayed with me.')
  expect(steps.noteStep).not.toHaveBeenCalled()
  authState = { session: null, profile: null }
})

// Selecting words offers to quote them (QuoteSelection.jsx).
const pick = (el) => {
  Range.prototype.getClientRects = () => []
  getSelection().selectAllChildren(el)
  fireEvent(document, new Event('selectionchange'))
}

test('a line can be quoted under a critique already begun, and the draft keeps it', async () => {
  bookResult = () => Promise.resolve({ data: book, error: null })
  authState = { session: { user: { id: 'u2' } }, profile: null }
  try {
    render(<ReadStory id={id} initialBook={book} />)
    const box = await screen.findByPlaceholderText(/what worked/i)
    fireEvent.change(box, { target: { value: 'The cellar works.' } })
    pick(screen.getByText('Down the stairs she went.'))
    fireEvent.click(await screen.findByRole('button', { name: 'Quote in critique' }))
    await waitFor(() => expect(box).toHaveValue('The cellar works.\n\n> Down the stairs she went.'))
    cleanup()
    render(<ReadStory id={id} initialBook={book} />)
    expect(await screen.findByPlaceholderText(/what worked/i)).toHaveValue('The cellar works.\n\n> Down the stairs she went.')
  } finally {
    authState = { session: null, profile: null }
  }
})

test.each([['a visitor', null], ['the author', { user: { id: 'u1' } }]])('%s is not offered a quote', async (_, session) => {
  bookResult = () => Promise.resolve({ data: book, error: null })
  authState = { session, profile: null }
  try {
    render(<ReadStory id={id} initialBook={book} />)
    pick(await screen.findByText('Down the stairs she went.'))
    await new Promise((r) => setTimeout(r, 300))
    expect(screen.queryByRole('button', { name: 'Quote in critique' })).toBeNull()
  } finally {
    authState = { session: null, profile: null }
  }
})
