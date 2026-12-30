import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react'
import { test, expect, vi, afterEach } from 'vitest'

// AuthContext hands out a NEW session object on every auth event, including
// the hourly token refresh. The edit form must not reload the story (and wipe
// the author's unsaved changes) just because that object changed.

let authState = { session: { user: { id: 'author-1' }, access_token: 't1' }, isLoading: false }
vi.mock('../components/AuthContext', () => ({
  AuthProvider: ({ children }) => children,
  useAuth: () => authState,
}))
vi.mock('../components/RequireAuth', () => ({ default: ({ children }) => children }))
vi.mock('../lib/series', () => ({
  fetchAuthorSeriesOptions: vi.fn().mockResolvedValue([]),
  addBookToSeries: vi.fn(),
  applySeriesChoice: vi.fn(),
}))
vi.mock('../lib/notify', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const single = vi.fn().mockResolvedValue({
  data: { id: 'b1', title: 'Original title', lede: '', cover: 'blood', content: 'Body', version: 1, series_books: [] },
  error: null,
})
const insertSingle = vi.fn().mockResolvedValue({ data: { id: 'new-1' }, error: null })
const from = vi.fn(() => ({
  select: () => ({ eq: () => ({ single }) }),
  insert: () => ({ select: () => ({ single: insertSingle }) }),
}))
vi.mock('../supabaseClient', () => ({ supabase: { from: (...a) => from(...a) } }))
vi.mock('../lib/screenContent', () => ({ screenContent: vi.fn().mockResolvedValue(undefined) }))
// The tracker is real; only the call that sends its counts is watched.
const recordComposeSignals = vi.fn().mockResolvedValue(undefined)
vi.mock('../lib/composeSignals', async (importOriginal) => ({
  ...(await importOriginal()),
  recordComposeSignals: (...a) => recordComposeSignals(...a),
}))

// The visual editor never arrives here, so the plain box that stands in for it is what is used.
vi.mock('../components/TextEditor', () => ({ default: null }))
const steps = vi.hoisted(() => ({ noteStep: vi.fn() }))
vi.mock('../lib/steps', () => steps)
const PublishStory = (await import('./PublishStory')).default

afterEach(() => {
  cleanup()
  localStorage.clear()
  recordComposeSignals.mockClear()
})

test('a token refresh does not reload the story over unsaved edits', async () => {
  const { rerender } = render(<PublishStory bookId="b1" />)
  const titleInput = await screen.findByDisplayValue('Original title')
  expect(from).toHaveBeenCalledTimes(1)

  fireEvent.change(titleInput, { target: { value: 'Edited title' } })

  // Same user, new session object: what TOKEN_REFRESHED produces.
  authState = { session: { user: { id: 'author-1' }, access_token: 't2' }, isLoading: false }
  rerender(<PublishStory bookId="b1" />)
  await act(async () => { await Promise.resolve() })

  expect(from).toHaveBeenCalledTimes(1)
  await waitFor(() => expect(screen.getByDisplayValue('Edited title')).toBeInTheDocument())
})

test('opening an existing story without changes does not autosave a phantom draft', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    render(<PublishStory bookId="b1" />)
    const titleInput = await screen.findByDisplayValue('Original title')

    // Advance past the 1500ms autosave debounce without touching any field.
    await act(async () => {
      vi.advanceTimersByTime(2000)
    })
    expect(localStorage.getItem('hw_draft_edit_b1')).toBeNull()

    // Now make a real edit; after 1500ms the draft is saved.
    fireEvent.change(titleInput, { target: { value: 'Changed title' } })
    await act(async () => {
      vi.advanceTimersByTime(2000)
    })
    expect(localStorage.getItem('hw_draft_edit_b1')).toContain('Changed title')
  } finally {
    vi.useRealTimers()
  }
})

// House Rule 4: stories are written by the member. The promise is made at publish.
const fillStory = async () => {
  fireEvent.change(await screen.findByLabelText('Story title'), { target: { value: 'The Lighthouse' } })
  fireEvent.change(screen.getByLabelText('Story manuscript'), { target: { value: Array(60).fill('word').join(' ') } })
  finish()
  fireEvent.change(await screen.findByPlaceholderText(/In the Rue d'Auseil/), { target: { value: 'A keeper alone.' } })
}
const finish = () => fireEvent.click(screen.getByRole('button', { name: /it’s finished/i }))
const promise = () => screen.getByRole('checkbox', { name: /I wrote this myself/i })

test('asks the writer to promise the story is their own, on a new story and on an edit', async () => {
  render(<PublishStory />)
  await fillStory()
  expect(promise()).not.toBeChecked()
  expect(screen.getByRole('link', { name: /House Rule 4/i })).toHaveAttribute('href', '/rules/#house-rules')
  cleanup()

  render(<PublishStory bookId="b1" />)
  await screen.findByDisplayValue('Original title')
  expect(promise()).not.toBeChecked()
})

test('will not publish until the box is ticked', async () => {
  render(<PublishStory />)
  await fillStory()
  from.mockClear()

  fireEvent.submit(document.querySelector('form'))

  expect(await screen.findByText('Tick the box to confirm you wrote this story yourself.')).toBeInTheDocument()
  expect(from).not.toHaveBeenCalledWith('books')
})

test('publishes once the box is ticked', async () => {
  render(<PublishStory />)
  await fillStory()
  from.mockClear()

  fireEvent.click(promise())
  fireEvent.submit(document.querySelector('form'))

  await waitFor(() => expect(from).toHaveBeenCalledWith('books'))
  expect(screen.queryByText('Tick the box to confirm you wrote this story yourself.')).toBeNull()
})

// The evidence record: how the text reached the editor, sent once at publish.
const publish = () => {
  fireEvent.click(promise())
  fireEvent.submit(document.querySelector('form'))
}

test('publishing sends how the text reached the editor', async () => {
  render(<PublishStory />)
  await fillStory()

  publish()

  await waitFor(() => expect(recordComposeSignals).toHaveBeenCalledTimes(1))
  const [, storyId, snapshot] = recordComposeSignals.mock.calls[0]
  expect(storyId).toBe('new-1')
  expect(snapshot.typed).toBeGreaterThan(0)
  expect(snapshot.sittings).toBe(1)
  expect(snapshot.chars_final).toBe(Array(60).fill('word').join(' ').length)
})

test('the autosaved draft keeps the counts', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    render(<PublishStory />)
    await fillStory()
    await act(async () => { vi.advanceTimersByTime(2000) })

    const draft = JSON.parse(localStorage.getItem('hw_draft_new_story'))
    expect(draft.compose.typed).toBeGreaterThan(0)
    expect(draft.compose.sittings).toBe(1)
  } finally {
    vi.useRealTimers()
  }
})

test('a restored draft carries its counts on as a new sitting', async () => {
  localStorage.setItem('hw_draft_new_story', JSON.stringify({
    title: 'The Lighthouse',
    lede: 'A keeper alone.',
    content: Array(60).fill('word').join(' '),
    compose: {
      typed: 500, pasted: 0, pastes: 0, largest_paste: 0, dictated: 0, imported: 0,
      active_ms: 60000, sittings: 1, chars_at_open: 0, chars_final: 299,
    },
    savedAt: new Date().toISOString(),
  }))
  render(<PublishStory />)
  await screen.findByDisplayValue('The Lighthouse')
  finish()

  publish()

  await waitFor(() => expect(recordComposeSignals).toHaveBeenCalledTimes(1))
  const snapshot = recordComposeSignals.mock.calls[0][2]
  expect(snapshot.sittings).toBe(2)
  expect(snapshot.typed).toBeGreaterThanOrEqual(500)
  expect(snapshot.chars_at_open).toBe(0)
})

test('a failed publish sends nothing', async () => {
  insertSingle.mockResolvedValueOnce({ data: null, error: { message: 'refused' } })
  render(<PublishStory />)
  await fillStory()

  publish()

  expect(await screen.findByText('refused')).toBeInTheDocument()
  expect(recordComposeSignals).not.toHaveBeenCalled()
})

// ── Where people give up (lib/steps.js) ──────────────────
const noted = () => steps.noteStep.mock.calls.map(([, flow, step]) => `${flow}.${step}`)

test('a new story notes opening, the first writing, and pressing Publish', async () => {
  steps.noteStep.mockClear()
  render(<PublishStory />)
  await waitFor(() => expect(steps.noteStep).toHaveBeenCalledWith('author-1', 'publish', 'opened'))
  expect(noted()).not.toContain('publish.started')
  fireEvent.change(screen.getByLabelText('Story manuscript'), { target: { value: 'It was dark.' } })
  expect(noted()).toContain('publish.started')
  expect(noted()).not.toContain('publish.submitted')
  await fillStory()
  // Pressed with the promise still unticked: refused, and still a press.
  insertSingle.mockClear()
  fireEvent.click(screen.getByRole('button', { name: /publish story/i }))
  expect(noted()).toContain('publish.submitted')
  await act(async () => { await Promise.resolve() })
  expect(insertSingle).not.toHaveBeenCalled()
})

test('editing a published story is not publishing one', async () => {
  steps.noteStep.mockClear()
  render(<PublishStory bookId="b1" />)
  await screen.findByDisplayValue('Original title')
  fireEvent.change(screen.getByDisplayValue('Body'), { target: { value: 'Body, revised' } })
  fireEvent.click(screen.getByRole('button', { name: /save revisions/i }))
  expect(noted()).toEqual([])
})

// ── A story is never lost ──────────────────
const keepOld = (key) => localStorage.setItem(`hw_draft_${key}`, JSON.stringify({
  title: 'The Lighthouse', lede: '', content: 'A long night of work.', savedAt: new Date().toISOString(),
}))
const kept = (key) => JSON.parse(localStorage.getItem(`hw_draft_${key}`))

test('an unfinished story opens where it was left, and typing goes on from it', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    keepOld('new_story')
    render(<PublishStory />)
    fireEvent.change(await screen.findByDisplayValue('The Lighthouse'), { target: { value: 'The Lighthouse II' } })
    await act(async () => { vi.advanceTimersByTime(2000) })
    expect(kept('new_story')).toMatchObject({ title: 'The Lighthouse II', content: 'A long night of work.' })
  } finally {
    vi.useRealTimers()
  }
})

test('typing in an edit does not overwrite unsaved changes the author has not answered for', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    keepOld('edit_b1')
    render(<PublishStory bookId="b1" />)
    fireEvent.change(await screen.findByDisplayValue('Original title'), { target: { value: 'x' } })
    await act(async () => { vi.advanceTimersByTime(2000) })
    expect(kept('edit_b1').title).toBe('The Lighthouse')
    fireEvent.click(screen.getByRole('button', { name: 'Bring them back' }))
    expect(screen.getByDisplayValue('The Lighthouse')).toBeInTheDocument()
  } finally {
    vi.useRealTimers()
  }
})

test('closing the page keeps the last words typed', async () => {
  render(<PublishStory />)
  fireEvent.change(await screen.findByLabelText('Story title'), { target: { value: 'Gone in a second' } })
  fireEvent(window, new Event('pagehide'))
  expect(kept('new_story').title).toBe('Gone in a second')
})

test('a published story does not come back as a draft when the page closes', async () => {
  render(<PublishStory />)
  await fillStory()
  publish()
  await waitFor(() => expect(recordComposeSignals).toHaveBeenCalledTimes(1))
  fireEvent(window, new Event('pagehide'))
  expect(kept('new_story')).toBeNull()
})

test('a story too short to publish says so before the rest is asked for', async () => {
  render(<PublishStory />)
  fireEvent.change(await screen.findByLabelText('Story title'), { target: { value: 'Short' } })
  finish()
  expect(await screen.findByText(/at least 50 words/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /publish story/i })).toBeNull()
})
