import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { test, expect, vi, afterEach } from 'vitest'

const h = vi.hoisted(() => ({ roster: [], fail: false }))
vi.mock('../../lib/modActions', () => ({
  searchUsers: vi.fn(async () => []),
  fetchActiveSanctions: vi.fn(async () => {
    if (h.fail) throw new Error('Bad Gateway')
    return h.roster
  }),
}))
vi.mock('./UserModProfile', () => ({ default: () => null }))

const SanctionsTab = (await import('./SanctionsTab')).default

afterEach(() => { cleanup(); h.fail = false; vi.restoreAllMocks() })

test('the roster calls a permanent sanction a ban, and the tab never says shadowban', async () => {
  h.roster = [{ id: '1', handle: 'perma', banned_until: '2099-12-31T23:59:59+00:00' }]
  const { container } = render(<SanctionsTab />)
  expect(await screen.findByText('Permanent ban')).toBeInTheDocument()
  expect(container.textContent).not.toMatch(/shadowban/i)
})

test('an empty roster reads as a real zero', async () => {
  h.roster = []
  render(<SanctionsTab />)
  expect(await screen.findByText('Nobody is currently suspended.')).toBeInTheDocument()
  expect(screen.getByText('Currently sanctioned (0)')).toBeInTheDocument()
})

test('a roster that fails to load is not shown as nobody, and can be retried', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.fail = true
  render(<SanctionsTab />)
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(screen.queryByText('Nobody is currently suspended.')).toBeNull()
  expect(screen.queryByText(/currently sanctioned \(\d/i)).toBeNull()
  h.fail = false
  h.roster = [{ id: '1', handle: 'spooky', banned_until: '2099-12-31T23:59:59+00:00' }]
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Currently sanctioned (1)')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).toBeNull()
})
