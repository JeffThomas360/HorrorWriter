import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { test, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  auth: { user: null, profile: null, isLoading: false, refreshProfile: async () => {} },
  settled: null,
  fetchHandleNeeded: vi.fn(),
  chooseHandle: vi.fn(),
  keepHandle: vi.fn(),
  settleHandle: vi.fn(),
  signOut: vi.fn(),
  refreshProfile: vi.fn(),
}))

vi.mock('../supabaseClient', () => ({ supabase: { auth: { signOut: (...a) => h.signOut(...a) } } }))
vi.mock('./AuthContext', () => ({ useAuth: () => h.auth }))
vi.mock('./Providers', () => ({ withProviders: (C) => C }))
vi.mock('../lib/handleChoice', async (orig) => ({
  ...(await orig()),
  handleSettledFor: (id) => h.settled === id,
  settleHandle: (...a) => h.settleHandle(...a),
  fetchHandleNeeded: (...a) => h.fetchHandleNeeded(...a),
  chooseHandle: (...a) => h.chooseHandle(...a),
  keepHandle: (...a) => h.keepHandle(...a),
}))

const HandlePrompt = (await import('./HandlePrompt')).default

const member = (profile) => ({
  user: { id: 'u1', email: 'jane.doe@example.com' },
  profile: { id: 'u1', ...profile },
  isLoading: false,
  refreshProfile: h.refreshProfile,
})
const NEW = { handle: 'writer-1a2b3c4d', display_name: 'Writer' }
const OLD = { handle: 'jane.doe-3fa1', display_name: 'jane.doe' }

const dialog = () => screen.queryByRole('dialog', { name: 'Choose your handle' })
const settle = () => new Promise((r) => setTimeout(r, 0))
const type = (text) => fireEvent.change(screen.getByLabelText('Handle'), { target: { value: text } })

beforeEach(() => {
  h.auth = { user: null, profile: null, isLoading: false, refreshProfile: h.refreshProfile }
  h.settled = null
  h.fetchHandleNeeded.mockReset().mockResolvedValue(true)
  h.chooseHandle.mockReset().mockResolvedValue({})
  h.keepHandle.mockReset().mockResolvedValue({})
  h.settleHandle.mockReset()
  h.signOut.mockReset()
  h.refreshProfile.mockReset().mockResolvedValue(undefined)
  window.history.pushState({}, '', '/')
  document.body.innerHTML = '<header></header><main></main><footer></footer>'
})

afterEach(() => { cleanup(); document.body.innerHTML = ''; window.history.pushState({}, '', '/') })

test('signed out: nothing is shown and the server is not asked', async () => {
  render(<HandlePrompt />)
  await settle()
  expect(dialog()).toBeNull()
  expect(h.fetchHandleNeeded).not.toHaveBeenCalled()
})

test('a member who has already chosen is remembered and never asked', async () => {
  h.auth = member(NEW)
  h.settled = 'u1'
  render(<HandlePrompt />)
  await settle()
  expect(dialog()).toBeNull()
  expect(h.fetchHandleNeeded).not.toHaveBeenCalled()
})

test('when the server says no, nothing is shown and this browser remembers', async () => {
  h.auth = member(OLD)
  h.fetchHandleNeeded.mockResolvedValue(false)
  render(<HandlePrompt />)
  await waitFor(() => expect(h.settleHandle).toHaveBeenCalledWith('u1'))
  expect(dialog()).toBeNull()
})

test('when the check fails, nothing is shown and nothing is remembered, so the next page asks again', async () => {
  h.auth = member(OLD)
  h.fetchHandleNeeded.mockResolvedValue(null)
  render(<HandlePrompt />)
  await settle()
  expect(dialog()).toBeNull()
  expect(h.settleHandle).not.toHaveBeenCalled()
})

test('a new member is stopped: the question covers the page and the rest is inert', async () => {
  h.auth = member(NEW)
  render(<HandlePrompt />)
  expect(await screen.findByRole('dialog', { name: 'Choose your handle' })).toBeInTheDocument()
  for (const sel of ['header', 'main', 'footer']) expect(document.querySelector(sel)).toHaveAttribute('inert')
  // A placeholder is not a handle anyone would keep.
  expect(screen.queryByRole('button', { name: /^Keep @/ })).toBeNull()
  expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled()
})

test('typing is tidied, and a handle that breaks the rule is refused before any save', async () => {
  h.auth = member(NEW)
  render(<HandlePrompt />)
  await screen.findByRole('dialog')
  type('@Night Owl')
  expect(screen.getByLabelText('Handle')).toHaveValue('nightowl')
  type('no')
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/3 to 30 characters/)
  expect(h.chooseHandle).not.toHaveBeenCalled()
})

test('choosing saves it, takes the display name along, and lets the member through', async () => {
  h.auth = member(NEW)
  render(<HandlePrompt />)
  await screen.findByRole('dialog')
  type('nightowl')
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await waitFor(() => expect(dialog()).toBeNull())
  expect(h.chooseHandle).toHaveBeenCalledWith({ userId: 'u1', handle: 'nightowl', displayName: 'nightowl' })
  expect(h.settleHandle).toHaveBeenCalledWith('u1')
  expect(h.refreshProfile).toHaveBeenCalled()
  for (const sel of ['header', 'main', 'footer']) expect(document.querySelector(sel)).not.toHaveAttribute('inert')
})

test('a display name made from the email address follows the handle; one they set is kept', async () => {
  h.auth = member(OLD)
  const { unmount } = render(<HandlePrompt />)
  await screen.findByRole('dialog')
  type('nightowl')
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await waitFor(() => expect(h.chooseHandle).toHaveBeenCalledWith({ userId: 'u1', handle: 'nightowl', displayName: 'nightowl' }))
  unmount()

  h.chooseHandle.mockClear()
  h.auth = member({ handle: 'jane.doe-3fa1', display_name: 'Jane of the Marsh' })
  render(<HandlePrompt />)
  await screen.findByRole('dialog')
  type('nightowl')
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  await waitFor(() => expect(h.chooseHandle).toHaveBeenCalledWith({ userId: 'u1', handle: 'nightowl', displayName: undefined }))
})

test('an existing member is told where their handle came from and may keep it', async () => {
  h.auth = member(OLD)
  render(<HandlePrompt />)
  await screen.findByRole('dialog')
  expect(screen.getByText(/made from your email address/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Keep @jane.doe-3fa1' }))
  await waitFor(() => expect(dialog()).toBeNull())
  expect(h.keepHandle).toHaveBeenCalledWith('u1')
  expect(h.chooseHandle).not.toHaveBeenCalled()
})

test('a taken handle says so and keeps the member on the question', async () => {
  h.auth = member(NEW)
  h.chooseHandle.mockRejectedValue({ code: '23505', message: 'duplicate key value violates unique constraint' })
  render(<HandlePrompt />)
  await screen.findByRole('dialog')
  type('nightowl')
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('That handle is taken. Try another.')
  expect(dialog()).not.toBeNull()
  expect(h.settleHandle).not.toHaveBeenCalled()
})

test('any other failure asks them to try again', async () => {
  h.auth = member(NEW)
  h.chooseHandle.mockRejectedValue(new Error('Failed to fetch'))
  render(<HandlePrompt />)
  await screen.findByRole('dialog')
  type('nightowl')
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/didn.t save/)
})

test('Help, the House Rules and the sign-in callback are never covered', async () => {
  h.auth = member(NEW)
  for (const path of ['/help/', '/rules/', '/auth/callback/']) {
    window.history.pushState({}, '', path)
    const { unmount } = render(<HandlePrompt />)
    await settle()
    expect(dialog()).toBeNull()
    unmount()
  }
  expect(h.fetchHandleNeeded).not.toHaveBeenCalled()
})

test('signing out is the only other way off the question', async () => {
  h.auth = member(NEW)
  render(<HandlePrompt />)
  await screen.findByRole('dialog')
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  expect(h.signOut).toHaveBeenCalled()
})
