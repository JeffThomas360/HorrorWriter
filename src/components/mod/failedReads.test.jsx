import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'

// A tab whose list failed to load must say so. "No open appeals" on a failed read
// hides the very thing the moderator opened the tab to find.
const h = vi.hoisted(() => ({ read: null }))
vi.mock('../../supabaseClient', () => {
  const q = { then: (ok, no) => Promise.resolve(h.read).then(ok, no) }
  for (const m of ['select', 'eq', 'order']) q[m] = () => q
  return { supabase: { from: () => q } }
})
vi.mock('./UserModProfile', () => ({ default: () => null }))
vi.mock('../../lib/notify', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const AppealsTab = (await import('./AppealsTab')).default
const StormAlertsTab = (await import('./StormAlertsTab')).default
const FilterRulesTab = (await import('./FilterRulesTab')).default

const EMPTY = { data: [], error: null }
const FAILURES = [
  ['a 502', { data: null, error: { message: '<html>502 Bad Gateway</html>' } }],
  ['a 404 with no body, which carries no error', { data: null, error: null }],
]
const at = '2026-12-01T00:00:00Z'

const TABS = [
  ['AppealsTab', AppealsTab, 'No open appeals.', { id: 'a1', details: 'Please look again', created_at: at, profiles: { handle: 'bram' } }, /please look again/i],
  ['StormAlertsTab', StormAlertsTab, 'No pending storm alerts detected.', { id: 's1', target_type: 'story', target_id: 'x', report_count: 3, reply_count: 4, window_start: at, created_at: at }, /3 reports \+ 4 replies/i],
  ['FilterRulesTab', FilterRulesTab, 'No rules configured yet.', { id: 'r1', kind: 'phrase', value: 'crypto', enabled: true, created_at: at }, 'crypto'],
]

function renderIt(Tab) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={qc}><Tab /></QueryClientProvider>)
}

beforeEach(() => {
  h.read = EMPTY
  vi.spyOn(console, 'error').mockImplementation(() => {}) // LoadError logs what it was given
})
afterEach(() => { cleanup(); onlineManager.setOnline(true); vi.restoreAllMocks() })

describe.each(TABS)('%s', (_name, Tab, emptyLine, row, rowText) => {
  test('a list that is really empty says so, with no failure notice', async () => {
    renderIt(Tab)
    expect(await screen.findByText(emptyLine)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test.each(FAILURES)('after %s it reports the failure, and Try again loads the list', async (_, failure) => {
    h.read = failure
    renderIt(Tab)
    const alert = await screen.findByRole('alert')
    expect(alert).not.toHaveTextContent(/bad gateway/i)
    expect(screen.queryByText(emptyLine)).toBeNull()
    h.read = { data: [row], error: null }
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText(rowText)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

// React Query pauses a query while the browser is offline: no data, no error, not loading.
test('AppealsTab offline does not claim there are no appeals', async () => {
  onlineManager.setOnline(false)
  renderIt(AppealsTab)
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(screen.queryByText('No open appeals.')).toBeNull()
})
