import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'
import { test, expect, vi, afterEach } from 'vitest'

let result
let fail = false
const fetchPulse = vi.fn(async () => {
  if (fail) throw new Error('permission denied for table posts')
  return result
})
vi.mock('../../lib/pulse', () => ({ fetchPulse: (...a) => fetchPulse(...a) }))

const PulsePanel = (await import('./PulsePanel')).default

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={qc}><PulsePanel /></QueryClientProvider>)
}

const base = () => ({
  newMembers: { this: 3, last: 1 },
  firstTimePosters: { this: 2, last: 2 },
  ritualEntries: { this: 0, last: 4 },
  critiques: { this: 5, last: 0 },
  firstTimersThisWeek: ['srhollister13-37cb'],
  waiting: [],
  quietNewcomers: [],
  waitingTickets: [],
  siteErrors: { this: 0, last: 0 },
  topErrors: [],
})

afterEach(() => { cleanup(); onlineManager.setOnline(true); fail = false; fetchPulse.mockClear() })

test('shows this week with the change from last week', async () => {
  result = base()
  renderIt()
  expect(await screen.findByTestId('pulse-newMembers')).toHaveTextContent('3')
  expect(screen.getByTestId('pulse-newMembers')).toHaveTextContent('▲ 2 vs last week (1)')
  expect(screen.getByTestId('pulse-firstTimePosters')).toHaveTextContent('same as last week')
  expect(screen.getByTestId('pulse-ritualEntries')).toHaveTextContent('▼ 4 vs last week (4)')
  expect(screen.getByRole('link', { name: '@srhollister13-37cb' })).toHaveAttribute('href', '/u/srhollister13-37cb/')
})

test('empty lists read as good news, not as an error', async () => {
  result = base()
  renderIt()
  expect(await screen.findByText('Everyone has heard back.')).toBeInTheDocument()
  expect(screen.getByText('No one waiting in the wings.')).toBeInTheDocument()
})

test('lists what is waiting for a reply, with a link to each', async () => {
  result = {
    ...base(),
    waiting: [{ kind: 'Story', title: 'The Cellar', href: '/library/read/s1/', handle: 'bram', created_at: new Date(Date.now() - 3 * 86400000).toISOString() }],
    quietNewcomers: [{ handle: 'capt_yugoslavia', href: '/u/capt_yugoslavia/', created_at: new Date().toISOString() }],
  }
  renderIt()
  expect(await screen.findByRole('link', { name: 'The Cellar' })).toHaveAttribute('href', '/library/read/s1/')
  expect(screen.getByText('Story by @bram')).toBeInTheDocument()
  expect(screen.getByText('3 days ago')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '@capt_yugoslavia' })).toHaveAttribute('href', '/u/capt_yugoslavia/')
  expect(screen.getByText('Waiting for a reply (1)')).toBeInTheDocument()
})

test('a failed read says so and can be retried', async () => {
  fail = true
  renderIt()
  expect(await screen.findByRole('alert')).toHaveTextContent(/couldn't read the pulse/i)
  fail = false
  result = base()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByTestId('pulse-newMembers')).toBeInTheDocument()
})

test('shows tickets waiting on the Keeper and this week\'s site errors', async () => {
  result = {
    ...base(),
    waitingTickets: [{ id: 't1', since: new Date(Date.now() - 9 * 86400000).toISOString() }],
    siteErrors: { this: 13, last: 33 },
    topErrors: [{ message: 'Minified React error #418', count: 13, last: new Date().toISOString() }],
  }
  renderIt()
  expect(await screen.findByText('Tickets waiting on you (1)')).toBeInTheDocument()
  expect(screen.getByTestId('pulse-tickets')).toHaveTextContent('Oldest has waited since 9 days ago.')
  expect(screen.getByRole('link', { name: 'Open the work queue' })).toHaveAttribute('href', '/admin/?tab=queue')
  expect(screen.getByText('Site errors (13)')).toBeInTheDocument()
  expect(screen.getByText(/13× Minified React error #418/)).toBeInTheDocument()
  expect(screen.getByText('▼ 20 vs last week (33)')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Open Site Errors' })).toHaveAttribute('href', '/admin/?tab=errors')
})

test('no tickets and no errors read as good news', async () => {
  result = base()
  renderIt()
  expect(await screen.findByText('No one is waiting on you.')).toBeInTheDocument()
  expect(screen.getByText('Nothing reported this week.')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Open Site Errors' })).toHaveAttribute('href', '/admin/?tab=errors')
})

// React Query pauses a query while the browser is offline: no data, no error, not loading.
test('offline says it could not read the pulse, instead of crashing', async () => {
  onlineManager.setOnline(false)
  renderIt()
  expect(await screen.findByRole('alert')).toHaveTextContent(/couldn't read the pulse/i)
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
})
