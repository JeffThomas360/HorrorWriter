import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { test, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({
  auth: { user: null, isLoading: false },
  handleSettled: true,
  passkeyOwner: null,
  due: true,
  playwright: false,
  fetchWaiting: vi.fn(),
  markCritiqueInvited: vi.fn(),
  noteNothingWaiting: vi.fn(),
}))

vi.mock('./AuthContext', () => ({ useAuth: () => h.auth }))
vi.mock('./Providers', () => ({ withProviders: (C) => C }))
vi.mock('../lib/firstReader', () => ({ fetchWaiting: (...a) => h.fetchWaiting(...a) }))
vi.mock('../lib/handleChoice', () => ({ handleSettledFor: () => h.handleSettled }))
vi.mock('../lib/passkeyPrompt', () => ({ passkeyPromptFor: () => h.passkeyOwner }))
vi.mock('../lib/testMode', () => ({ isPlaywrightTest: () => h.playwright }))
vi.mock('../lib/firstCritique', async (orig) => ({
  ...(await orig()),
  critiqueInviteDue: () => h.due,
  markCritiqueInvited: (...a) => h.markCritiqueInvited(...a),
  noteNothingWaiting: (...a) => h.noteNothingWaiting(...a),
  pickWaiting: (list) => (list && list.length ? list[0] : null),
}))

const CritiqueInvite = (await import('./CritiqueInvite')).default

const PIECE = { kind: 'Story', title: 'Cortex', href: '/library/read/abc/', handle: 'jc_', days: 3 }
const card = () => screen.queryByRole('region', { name: 'Someone is waiting for a first reader' })
const settle = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  h.auth = { user: { id: 'u1' }, isLoading: false }
  h.handleSettled = true
  h.passkeyOwner = null
  h.due = true
  h.playwright = false
  h.fetchWaiting.mockReset().mockResolvedValue([PIECE])
  h.markCritiqueInvited.mockReset()
  h.noteNothingWaiting.mockReset()
  window.history.pushState({}, '', '/')
})

afterEach(() => { cleanup(); window.history.pushState({}, '', '/') })

test('offers one waiting piece, never the member\'s own', async () => {
  render(<CritiqueInvite />)
  expect(await screen.findByRole('region', { name: 'Someone is waiting for a first reader' })).toBeInTheDocument()
  expect(screen.getByText(/Cortex/)).toHaveTextContent('“Cortex” by @jc_')
  expect(screen.getByRole('link', { name: 'Read it' })).toHaveAttribute('href', '/library/read/abc/')
  expect(h.fetchWaiting).toHaveBeenCalledWith({ excludeAuthor: 'u1' })
})

test('"Not now" puts it away for the week, with nothing held back', async () => {
  render(<CritiqueInvite />)
  await screen.findByRole('region')
  fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
  expect(card()).toBeNull()
  expect(h.markCritiqueInvited).toHaveBeenCalledWith('u1')
})

test('"Read it" also settles it for the week', async () => {
  render(<CritiqueInvite />)
  await screen.findByRole('region')
  fireEvent.click(screen.getByRole('link', { name: 'Read it' }))
  expect(h.markCritiqueInvited).toHaveBeenCalledWith('u1')
})

test('when nobody is waiting it shows nothing and says so to the other cards', async () => {
  h.fetchWaiting.mockResolvedValue([])
  render(<CritiqueInvite />)
  await waitFor(() => expect(h.noteNothingWaiting).toHaveBeenCalledWith('u1'))
  expect(card()).toBeNull()
  expect(h.markCritiqueInvited).not.toHaveBeenCalled()
})

test('it waits its turn: signed out, not due, no handle yet, or the passkey prompt pending', async () => {
  const cases = [
    () => { h.auth = { user: null, isLoading: false } },
    () => { h.due = false },
    () => { h.handleSettled = false },
    () => { h.passkeyOwner = 'u1' },
    () => { h.playwright = true },
  ]
  for (const arrange of cases) {
    arrange()
    const { unmount } = render(<CritiqueInvite />)
    await settle()
    expect(card()).toBeNull()
    unmount()
    h.auth = { user: { id: 'u1' }, isLoading: false }
    h.due = true; h.handleSettled = true; h.passkeyOwner = null; h.playwright = false
  }
  expect(h.fetchWaiting).not.toHaveBeenCalled()
})

test('it stays off pages where a member is reading or writing', async () => {
  for (const path of ['/library/read/abc/', '/library/publish/', '/forum/thread/1/']) {
    window.history.pushState({}, '', path)
    const { unmount } = render(<CritiqueInvite />)
    await settle()
    expect(card()).toBeNull()
    unmount()
  }
  expect(h.fetchWaiting).not.toHaveBeenCalled()
})

test('a failed lookup shows nothing and remembers nothing', async () => {
  h.fetchWaiting.mockRejectedValue(new Error('offline'))
  render(<CritiqueInvite />)
  await settle()
  expect(card()).toBeNull()
  expect(h.noteNothingWaiting).not.toHaveBeenCalled()
})
