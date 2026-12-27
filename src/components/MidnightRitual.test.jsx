import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { test, expect, vi, beforeEach, afterEach } from 'vitest'

let auth = { user: null, isLoading: false }
vi.mock('./AuthContext', () => ({
  useAuth: () => auth,
  AuthProvider: ({ children }) => children,
}))
vi.mock('../lib/screenContent', () => ({ screenContent: vi.fn(async () => {}) }))
vi.mock('../supabaseClient', () => ({ supabase: {} }))
// The real editor is ProseMirror; these tests are about the box around it.
vi.mock('./LazyTextEditor', () => ({
  default: ({ id, value, onChange, placeholder }) => (
    <textarea id={id} aria-label={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}))

let current = null
let next = null
let serverDraft = null
const api = {
  fetchCurrentPrompt: vi.fn(async () => current),
  fetchActivePrompts: vi.fn(async () => current ? [current] : []),
  fetchNextUnlock: vi.fn(async () => next),
  fetchMyDraft: vi.fn(async () => serverDraft),
  saveRitualDraft: vi.fn(async () => 'draft-1'),
  shareRitualDraft: vi.fn(async () => 'thread-new-1'),
  publishRitualToForum: vi.fn(async () => 'thread-new-1'),
  fetchMyLatestEntryId: vi.fn(async () => 'post-9'),
  fetchEntryCounts: vi.fn(async () => ({ p1: 3 })),
}
vi.mock('../lib/ritualDraft', async (importOriginal) => ({ ...(await importOriginal()), ...api }))

const steps = vi.hoisted(() => ({ noteStep: vi.fn() }))
vi.mock('../lib/steps', () => steps)
const MidnightRitual = (await import('./MidnightRitual')).default

const LONG = Array(100).fill('wall').join(' ')
const PROMPT = { id: 'p1', body: 'A tenant hears scratching behind the new wallpaper.', goes_live_at: '2026-10-09T07:00:00Z' }

beforeEach(() => {
  auth = { user: null, isLoading: false }
  current = null
  next = null
  serverDraft = null
  window.localStorage.clear()
  Object.values(api).forEach((f) => f.mockClear())
})
afterEach(cleanup)

const open = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /write your response/i }))
  return screen.findByRole('textbox')
}

test('offers this week\'s prompt and the four still open, by name', async () => {
  render(<MidnightRitual />)
  expect(screen.getByRole('button', { name: 'This week' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Prompt 2 of 5' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Prompt 3 of 5' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Prompt 4 of 5' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Prompt 5 of 5' })).toBeInTheDocument()
})

test('choosing the second prompt shows it', async () => {
  render(<MidnightRitual />)
  fireEvent.click(screen.getByRole('button', { name: 'Prompt 2 of 5' }))
  expect((await screen.findAllByText(/prompt 2/i)).length).toBeGreaterThan(0)
  expect(await screen.findByText(/Every year, the village buries a carved wooden effigy/i)).toBeInTheDocument()
})

test('shows the current prompt from the database and the next unlock', async () => {
  current = PROMPT
  next = '2026-10-16T07:00:00Z'
  render(<MidnightRitual />)
  expect(await screen.findByText(new RegExp(PROMPT.body))).toBeInTheDocument()
  expect(await screen.findByText(/next: fri 16 oct, 03:00 et/i)).toBeInTheDocument()
})

test('shows an entry count on a prompt that has entries', async () => {
  current = PROMPT
  render(<MidnightRitual />)
  const chBtn = await screen.findByRole('button', { name: /^(This week|Latest), 3 entries$/ })
  expect(chBtn).toBeInTheDocument()
  // A space sits between the name and the count, so they do not run together.
  expect(chBtn.textContent).toMatch(/^(This week|Latest) 3$/)
  expect(screen.getByRole('button', { name: 'Prompt 2 of 5' })).toBeInTheDocument()
})

test('counts words against 2000 and blocks saving over the cap', async () => {
  current = PROMPT
  render(<MidnightRitual />)
  const box = await open()
  expect(screen.getByText('0 / 2000 words')).toBeInTheDocument()
  fireEvent.change(box, { target: { value: Array(2001).fill('w').join(' ') } })
  expect(screen.getByText('2001 / 2000 words')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /save draft/i })).toBeDisabled()
})

test('autosaves to this device as the writer types, and restores it', async () => {
  current = PROMPT
  render(<MidnightRitual />)
  fireEvent.change(await open(), { target: { value: 'the walls breathe' } })
  expect(window.localStorage.getItem('hw.ritual.draft.p1')).toBe('the walls breathe')
  cleanup()
  render(<MidnightRitual />)
  expect((await open()).value).toBe('the walls breathe')
})

test('signed out: Save asks to sign in and remembers to save afterwards', async () => {
  current = PROMPT
  const heard = vi.fn()
  window.addEventListener('open-signin', heard)
  render(<MidnightRitual />)
  fireEvent.change(await open(), { target: { value: 'the walls breathe' } })
  fireEvent.click(screen.getByRole('button', { name: /save draft/i }))
  expect(heard).toHaveBeenCalled()
  expect(window.localStorage.getItem('hw.ritual.saveAfterSignin')).toBe('p1')
  expect(api.saveRitualDraft).not.toHaveBeenCalled()
  expect(screen.getByText(/sign in to save/i)).toBeInTheDocument()
  window.removeEventListener('open-signin', heard)
})

test('after sign-in, the remembered draft saves itself', async () => {
  current = PROMPT
  window.localStorage.setItem('hw.ritual.draft.p1', 'kept through the redirect')
  window.localStorage.setItem('hw.ritual.saveAfterSignin', 'p1')
  auth = { user: { id: 'u1' }, isLoading: false }
  render(<MidnightRitual />)
  await waitFor(() =>
    expect(api.saveRitualDraft).toHaveBeenCalledWith({ promptId: 'p1', userId: 'u1', content: 'kept through the redirect' })
  )
  expect(window.localStorage.getItem('hw.ritual.saveAfterSignin')).toBeNull()
  expect(await screen.findByText(/saved to your account/i)).toBeInTheDocument()
})

test('signed in: Save writes the draft to the account', async () => {
  current = PROMPT
  auth = { user: { id: 'u1' }, isLoading: false }
  render(<MidnightRitual />)
  fireEvent.change(await open(), { target: { value: 'the walls breathe' } })
  fireEvent.click(screen.getByRole('button', { name: /save draft/i }))
  await waitFor(() =>
    expect(api.saveRitualDraft).toHaveBeenCalledWith({ promptId: 'p1', userId: 'u1', content: 'the walls breathe' })
  )
  expect(await screen.findByText(/saved to your account/i)).toBeInTheDocument()
})

test('signed in: opening the box brings back the saved draft', async () => {
  current = PROMPT
  serverDraft = { content: 'from my account' }
  auth = { user: { id: 'u1' }, isLoading: false }
  render(<MidnightRitual />)
  const box = await open()
  await waitFor(() => expect(box.value).toBe('from my account'))
})

test('a failed save says so and keeps the text', async () => {
  current = PROMPT
  auth = { user: { id: 'u1' }, isLoading: false }
  api.saveRitualDraft.mockRejectedValueOnce(new Error("It's still kept on this device."))
  render(<MidnightRitual />)
  const box = await open()
  fireEvent.change(box, { target: { value: 'the walls breathe' } })
  fireEvent.click(screen.getByRole('button', { name: /save draft/i }))
  expect(await screen.findByText(/still kept on this device/i)).toBeInTheDocument()
  expect(box.value).toBe('the walls breathe')
})

test('signed out: clicking Publish for Critique prompts to sign in', async () => {
  current = PROMPT
  const heard = vi.fn()
  window.addEventListener('open-signin', heard)
  render(<MidnightRitual />)
  fireEvent.change(await open(), { target: { value: LONG } })
  fireEvent.click(screen.getByRole('button', { name: /publish for critique/i }))
  expect(heard).toHaveBeenCalled()
  expect(window.localStorage.getItem('hw.ritual.saveAfterSignin')).toBe('p1')
  expect(screen.getByText(/sign in to publish your story for critique/i)).toBeInTheDocument()
  window.removeEventListener('open-signin', heard)
})

test('signed in: clicking Publish for Critique prompts for title and publishes', async () => {
  current = PROMPT
  auth = { user: { id: 'u1' }, isLoading: false }
  const assignSpy = vi.fn()
  delete window.location
  window.location = { assign: assignSpy }

  render(<MidnightRitual />)
  fireEvent.change(await open(), { target: { value: LONG } })
  fireEvent.click(screen.getByRole('button', { name: /publish for critique/i }))

  expect(await screen.findByLabelText(/title your story/i)).toBeInTheDocument()
  fireEvent.change(screen.getByPlaceholderText(/enter a story title/i), { target: { value: 'Scratching Walls' } })
  fireEvent.click(screen.getByRole('button', { name: /post to the forum/i }))

  await waitFor(() => {
    expect(api.shareRitualDraft).toHaveBeenCalledWith({ draftId: 'draft-1', title: 'Scratching Walls' })
    expect(assignSpy).toHaveBeenCalledWith('/forum/thread/thread-new-1/#post-post-9')
  })
})

test('Publish for Critique waits for 100 words, and says how many are left', async () => {
  current = PROMPT
  auth = { user: { id: 'u1' }, isLoading: false }
  render(<MidnightRitual />)
  const box = await open()
  fireEvent.change(box, { target: { value: 'the walls breathe' } })
  expect(screen.getByRole('button', { name: /publish for critique/i })).toBeDisabled()
  expect(screen.getByRole('button', { name: /save draft/i })).toBeEnabled()
  expect(screen.getByText(/97 more words to publish/i)).toBeInTheDocument()
  fireEvent.change(box, { target: { value: LONG } })
  expect(screen.getByRole('button', { name: /publish for critique/i })).toBeEnabled()
  expect(screen.getByRole('button', { name: /dictate/i })).toBeInTheDocument()
})

// ── Where people give up (lib/steps.js) ──────────────────
const noted = () => steps.noteStep.mock.calls.filter(([id]) => id).map(([, flow, step]) => `${flow}.${step}`)

test('a member\'s entry notes opening the box, writing, and pressing Post', async () => {
  steps.noteStep.mockClear()
  auth = { user: { id: 'u1' }, isLoading: false }
  current = PROMPT
  render(<MidnightRitual />)
  await screen.findByText(new RegExp(PROMPT.body))
  expect(noted()).toEqual([])
  const box = await open()
  expect(noted()).toContain('ritual.opened')
  expect(noted()).not.toContain('ritual.started')
  fireEvent.change(box, { target: { value: LONG } })
  expect(noted()).toContain('ritual.started')
  fireEvent.click(screen.getByRole('button', { name: /publish for critique/i }))
  expect(noted()).not.toContain('ritual.submitted')
  fireEvent.change(screen.getByLabelText(/title your story/i), { target: { value: 'Paper' } })
  fireEvent.click(screen.getByRole('button', { name: /post to the forum/i }))
  expect(noted()).toContain('ritual.submitted')
  await waitFor(() => expect(api.shareRitualDraft).toHaveBeenCalled())
})

test('a visitor who writes and then signs in is noted from there', async () => {
  steps.noteStep.mockClear()
  current = PROMPT
  const { rerender } = render(<MidnightRitual />)
  await screen.findByText(new RegExp(PROMPT.body))
  fireEvent.change(await open(), { target: { value: LONG } })
  expect(noted()).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: /save draft/i }))
  auth = { user: { id: 'u1' }, isLoading: false }
  rerender(<MidnightRitual />)
  await waitFor(() => expect(noted()).toEqual(expect.arrayContaining(['ritual.opened', 'ritual.started'])))
})

// One editor kept across prompts also kept its undo history: Ctrl+Z after switching put
// the last prompt's text in this prompt's box, and saved it there.
test('each prompt gets its own editor, so undo cannot bring back another prompt\'s text', async () => {
  current = PROMPT
  render(<MidnightRitual />)
  const first = await open()
  fireEvent.change(first, { target: { value: 'the walls breathe' } })
  fireEvent.click(screen.getByRole('button', { name: 'Prompt 2 of 5' }))
  const second = await screen.findByRole('textbox')
  expect(second).not.toBe(first)
  expect(second.value).toBe('')
  fireEvent.click(screen.getByRole('button', { name: /^(This week|Latest)/ }))
  expect((await screen.findByRole('textbox')).value).toBe('the walls breathe')
})
