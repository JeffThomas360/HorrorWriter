import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'
import { test, expect, vi, beforeEach, afterEach } from 'vitest'

let counts = {}
let countsFail = false
let recentFail = false
vi.mock('../../lib/modActions', () => ({
  fetchOverviewCounts: vi.fn(async () => {
    if (countsFail) throw new Error('Supabase not configured')
    return counts
  }),
  fetchRecentModActions: vi.fn(async () => {
    if (recentFail) throw new Error('Bad Gateway')
    return []
  }),
  contentHref: () => null,
}))

const OverviewTab = (await import('./OverviewTab')).default

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={qc}><OverviewTab profile={{ mod_role: 'keeper' }} onNavigate={vi.fn()} /></QueryClientProvider>)
}

// The label and the value are separate spans, so jsdom reads a tile as "Open reports0".
const tile = (name) => screen.getByRole('button', { name })

beforeEach(() => {
  counts = { openReports: 0, openAppeals: 0, pendingStorms: 0, activeSanctions: 0 }
  countsFail = false
  recentFail = false
  vi.spyOn(console, 'error').mockImplementation(() => {}) // LoadError logs what it was given
})
afterEach(() => { cleanup(); onlineManager.setOnline(true); vi.restoreAllMocks() })

test('has no Support tickets tile: tickets live in the Work Queue', async () => {
  renderIt()
  expect(await screen.findByText('Open reports')).toBeInTheDocument()
  expect(screen.queryByText(/support tickets/i)).toBeNull()
  expect(screen.getAllByRole('button')).toHaveLength(4)
})

test('says the queue is quiet when reports, appeals and storms are all zero', async () => {
  // A stale openSupport must no longer keep the "quiet" line away.
  counts = { ...counts, openSupport: 5 }
  renderIt()
  expect(await screen.findByText(/the queue is quiet/i)).toBeInTheDocument()
})

test('does not call the queue quiet while a report is open', async () => {
  counts = { ...counts, openReports: 2 }
  renderIt()
  await screen.findByText('Open reports')
  expect(screen.queryByText(/the queue is quiet/i)).toBeNull()
})

test('real zeros are shown as 0, with no failure notice', async () => {
  renderIt()
  await screen.findByText('Open reports')
  for (const name of [/^Open reports ?0$/, /^Open appeals ?0$/, /^Storm alerts ?0$/, /^Active sanctions ?0$/]) {
    expect(tile(name)).toBeInTheDocument()
  }
  expect(screen.queryByRole('alert')).toBeNull()
})

test('one failed count is marked, and the other three keep their numbers', async () => {
  counts = { openReports: 2, openAppeals: 1, pendingStorms: 0, activeSanctions: null }
  renderIt()
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent(/active sanctions/i)
  expect(alert).not.toHaveTextContent(/open reports/i)
  expect(tile(/^Active sanctions/)).toHaveTextContent(/couldn't load/i)
  expect(tile(/^Active sanctions/)).not.toHaveTextContent(/\d/)
  expect(tile(/^Open reports ?2$/)).toBeInTheDocument()
  expect(tile(/^Open appeals ?1$/)).toBeInTheDocument()
  expect(tile(/^Storm alerts ?0$/)).toBeInTheDocument()
})

test.each(['openReports', 'openAppeals', 'pendingStorms', 'activeSanctions'])(
  'never calls the queue quiet when %s failed and the rest are zero', async (key) => {
    counts = { ...counts, [key]: null }
    renderIt()
    await screen.findByRole('alert')
    expect(screen.queryByText(/the queue is quiet/i)).toBeNull()
  })

test('Try again refetches, and a recovered count replaces the notice', async () => {
  counts = { ...counts, activeSanctions: null }
  renderIt()
  await screen.findByRole('alert')
  counts = { ...counts, activeSanctions: 1 }
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('button', { name: /^Active sanctions ?1$/ })).toBeInTheDocument()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByText(/the queue is quiet/i)).toBeInTheDocument()
})

test('when the whole read fails, no tile shows a number', async () => {
  countsFail = true
  renderIt()
  await screen.findByRole('alert')
  for (const name of [/^Open reports/, /^Open appeals/, /^Storm alerts/, /^Active sanctions/]) {
    expect(tile(name)).not.toHaveTextContent(/\d/)
  }
  expect(screen.queryByText(/the queue is quiet/i)).toBeNull()
})

// React Query pauses a query while the browser is offline: no data, no error, not loading.
test('offline shows no numbers and does not call the queue quiet', async () => {
  onlineManager.setOnline(false)
  renderIt()
  expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0)
  expect(tile(/^Open reports/)).not.toHaveTextContent(/\d/)
  expect(screen.queryByText(/the queue is quiet/i)).toBeNull()
  expect(screen.queryByText(/no recorded actions yet/i)).toBeNull()
})

test('a failed activity read says so instead of "no recorded actions", and can be retried', async () => {
  recentFail = true
  renderIt()
  expect(await screen.findByRole('alert')).toHaveTextContent(/recent activity/i)
  expect(screen.queryByText(/no recorded actions yet/i)).toBeNull()
  recentFail = false
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText(/no recorded actions yet/i)).toBeInTheDocument()
})
