import { render, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { test, expect, vi, afterEach } from 'vitest'

let authState = {
  session: { user: { id: 'u1' } },
  profile: { handle: 'writer', mod_role: null },
  isLoading: false,
}

vi.mock('../components/AuthContext', () => ({
  AuthProvider: ({ children }) => children,
  useAuth: () => authState,
}))

vi.mock('../components/RequireAuth', () => ({
  default: ({ children }) => children,
}))

const categoryRows = [
  { id: 'rituals', name: 'Midnight Rituals Critique Room', sort_order: 0 },
  { id: 'crypt', name: 'The Crypt · Critique', sort_order: 1 },
  { id: 'seance', name: 'The Writing Desk · Craft', sort_order: 2 },
  { id: 'coven', name: 'Notice Board · Announcements', sort_order: 5 },
]

const catQuery = {
  select: () => catQuery,
  order: () => Promise.resolve({ data: categoryRows, error: null }),
}

vi.mock('../supabaseClient', () => ({
  supabase: {
    from: () => catQuery,
    rpc: vi.fn(() => Promise.resolve({ data: 'new-thread-id', error: null })),
  },
}))

// The visual editor never arrives here, so the plain box that stands in for it is what is used.
vi.mock('../components/TextEditor', () => ({ default: null }))
const steps = vi.hoisted(() => ({ noteStep: vi.fn() }))
vi.mock('../lib/steps', () => steps)
const CreateThread = (await import('./CreateThread')).default

afterEach(() => {
  cleanup()
  localStorage.clear()
  window.history.replaceState({}, '', '/forum/new/')
})

test('hides Rituals from everyone and Notice Board (coven) from non-moderators', async () => {
  authState = {
    session: { user: { id: 'u1' } },
    profile: { handle: 'writer', mod_role: null },
    isLoading: false,
  }
  const { findByRole, findByText, getByTestId } = render(<CreateThread />)
  await findByText('First Lines & Snags · Workshop')
  const select = await findByRole('combobox', { name: /Category/i })
  const optionTexts = Array.from(select.querySelectorAll('option')).map((o) => o.textContent)

  expect(optionTexts).toContain('First Lines & Snags · Workshop')
  expect(optionTexts).toContain('The Writing Desk · Craft & Anatomy')
  expect(optionTexts).not.toContain('Midnight Rituals · Weekly Prompts')
  expect(optionTexts).not.toContain('Notice Board · Keeper Dispatches')

  // Shows the room mission and starter prompt for the selected category
  expect(getByTestId('create-thread-category-guide').textContent).toMatch(/opening 250 words/i)
})

test('allows a moderator to select Notice Board (coven) and pre-fills ?seed= into the editor', async () => {
  window.history.replaceState({}, '', '/forum/new/?cat=coven&seed=The+wood+bled')
  authState = {
    session: { user: { id: 'k1' } },
    profile: { handle: 'keeper', mod_role: 'keeper' },
    isLoading: false,
  }
  const { findByRole, findByText, container } = render(<CreateThread />)
  await findByText('Notice Board · Keeper Dispatches')
  const select = await findByRole('combobox', { name: /Category/i })
  const optionTexts = Array.from(select.querySelectorAll('option')).map((o) => o.textContent)

  expect(optionTexts).toContain('Notice Board · Keeper Dispatches')
  expect(select.value).toBe('coven')

  const textarea = container.querySelector('textarea')
  expect(textarea.value).toContain('> "The wood bled"')
})

// Where people give up (lib/steps.js). A ?seed= line is ours, not their writing.
test('notes opening the form, the first writing, and pressing Post', async () => {
  steps.noteStep.mockClear()
  window.history.replaceState({}, '', '/forum/new/?seed=The+wood+bled')
  authState = { session: { user: { id: 'u1' } }, profile: { handle: 'writer', mod_role: null }, isLoading: false }
  const { findByText, container } = render(<CreateThread />)
  await findByText('First Lines & Snags · Workshop')
  const noted = () => steps.noteStep.mock.calls.map((c) => c.join('.'))
  expect(noted()).toContain('u1.post.opened')
  expect(noted()).not.toContain('u1.post.started')
  fireEvent.change(container.querySelector('textarea'), { target: { value: 'Has anyone else heard it?' } })
  expect(noted()).toContain('u1.post.started')
  // No title yet, so the browser refuses the form. Still a press.
  fireEvent.click(container.querySelector('button[type="submit"]'))
  expect(noted()).toContain('u1.post.submitted')
})

// An unposted thread is kept on the device. Restoring it is not writing, and a seed link
// (a Void Whisper) must neither show it nor replace it.
test('an unposted thread is there on the next visit, and gone once posted', async () => {
  const visit = async (url = '/forum/new/') => {
    cleanup()
    window.history.replaceState({}, '', url)
    const view = render(<CreateThread />)
    await view.findByText('First Lines & Snags · Workshop')
    return { ...view, title: view.container.querySelector('input'), box: view.container.querySelector('textarea') }
  }
  authState = { session: { user: { id: 'u1' } }, profile: { handle: 'writer', mod_role: null }, isLoading: false }
  let page = await visit()
  fireEvent.change(page.title, { target: { value: 'The hum' } })
  fireEvent.change(page.box, { target: { value: 'Has anyone else heard it?' } })

  steps.noteStep.mockClear()
  page = await visit()
  expect(page.title.value).toBe('The hum')
  expect(page.box.value).toBe('Has anyone else heard it?')
  expect(steps.noteStep.mock.calls.map((c) => c[2])).not.toContain('started')

  page = await visit('/forum/new/?seed=The+wood+bled')
  expect(page.box.value).toBe('> "The wood bled"\n\n')

  authState = { ...authState, session: { user: { id: 'someone-else' } } }
  page = await visit()
  expect(page.box.value).toBe('')

  authState = { ...authState, session: { user: { id: 'u1' } } }
  page = await visit()
  fireEvent.submit(page.container.querySelector('form'))
  await waitFor(() => expect(localStorage.length).toBe(0))
})
