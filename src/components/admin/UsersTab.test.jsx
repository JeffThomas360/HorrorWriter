import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { test, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({ fetchAllUsers: vi.fn(), fetchMemberFunnel: vi.fn(), fetchStepFunnel: vi.fn(), grants: null }))
vi.mock('../../supabaseClient', () => ({
  supabase: { from: () => ({ select: () => ({ order: async () => h.grants }) }) },
}))
vi.mock('../../lib/siteSettings', () => ({ fetchAllUsers: h.fetchAllUsers }))
vi.mock('../../lib/dossierApi', () => ({
  fetchMemberFunnel: (...a) => h.fetchMemberFunnel(...a),
  fetchStepFunnel: (...a) => h.fetchStepFunnel(...a),
}))
vi.mock('../mod/UserModProfile', () => ({ default: () => <p>case file</p> }))

const UsersTab = (await import('./UsersTab')).default

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={qc}><UsersTab /></QueryClientProvider>)
}

const user = (id, banned_until) => ({ id, handle: id, banned_until, created_at: '2026-01-01T00:00:00Z' })

beforeEach(() => {
  h.fetchMemberFunnel.mockReset().mockResolvedValue({ members: 11, wrote: 3, got_response: 1, came_back: 2 })
  h.fetchStepFunnel.mockReset().mockResolvedValue([])
  h.grants = { data: [], error: null }
})
afterEach(() => { cleanup(); h.fetchAllUsers.mockReset() })

const member = (id, submissions, created_at = '2026-01-01T00:00:00Z') => ({ id, handle: id, created_at, submissions })
const cellsOf = (handle) => screen.getByRole('button', { name: `Open case file for ${handle}` }).closest('tr').querySelectorAll('td')

test('the directory has a column for each kind of submission', async () => {
  h.fetchAllUsers.mockResolvedValue([member('writer', {})])
  renderIt()
  await screen.findByText('@writer')
  const headings = screen.getAllByRole('columnheader').map((c) => c.textContent)
  expect(headings).toEqual(['Handle', 'Role', 'Badges', 'Status', 'Stories', 'Rituals', 'Threads', 'Replies', 'Critiques', 'Joined'])
})

test('each column shows that member\'s own count, in column order', async () => {
  h.fetchAllUsers.mockResolvedValue([member('writer', {
    story: { total: 3, hidden: 0, screening: 0 },
    ritual: { total: 2, hidden: 0, screening: 0 },
    reply: { total: 1, hidden: 0, screening: 0 },
    critique: { total: 4, hidden: 0, screening: 0 },
  })])
  renderIt()
  await screen.findByText('@writer')
  const counts = [...cellsOf('writer')].slice(4, 9).map((c) => c.textContent)
  expect(counts).toEqual(['3', '2', '0', '1', '4'])
})

test('a member with no submissions reads as zeros, not blanks', async () => {
  h.fetchAllUsers.mockResolvedValue([member('quiet', undefined)])
  renderIt()
  await screen.findByText('@quiet')
  const counts = [...cellsOf('quiet')].slice(4, 9).map((c) => c.textContent)
  expect(counts).toEqual(['0', '0', '0', '0', '0'])
})

test('a count with something hidden or in screening is marked and says what', async () => {
  h.fetchAllUsers.mockResolvedValue([member('writer', {
    story: { total: 3, hidden: 1, screening: 0 },
    critique: { total: 4, hidden: 0, screening: 0 },
  })])
  renderIt()
  await screen.findByText('@writer')
  const [stories, , , , critiques] = [...cellsOf('writer')].slice(4, 9)
  expect(stories).toHaveAttribute('title', '1 hidden')
  expect(stories.className).toContain('--color-ember')
  expect(critiques).not.toHaveAttribute('title')
  expect(critiques.className).not.toContain('--color-ember')
})

test('Most submissions puts the busiest member first and breaks ties by newest', async () => {
  h.fetchAllUsers.mockResolvedValue([
    // Handles run opposite to the expected order, so an A-Z or Newest sort can't pass by accident.
    member('a_quiet', {}, '2026-03-01T00:00:00Z'),
    member('b_older', { story: { total: 2 } }, '2026-01-01T00:00:00Z'),
    member('c_newer', { critique: { total: 2 } }, '2026-02-01T00:00:00Z'),
    member('d_busy', { story: { total: 1 }, reply: { total: 4 } }, '2026-01-15T00:00:00Z'),
  ])
  renderIt()
  await screen.findByText('@a_quiet')
  fireEvent.change(screen.getByLabelText('Sort users'), { target: { value: 'most' } })
  const order = screen.getAllByRole('button', { name: /Open case file for/ }).map((b) => b.getAttribute('aria-label').replace('Open case file for ', ''))
  expect(order).toEqual(['d_busy', 'c_newer', 'b_older', 'a_quiet'])
})

test('each member shows their own badges, and a dash when they have none', async () => {
  const writer = { id: 'b1', emoji: '🪶', label: 'Writer' }
  h.grants = { data: [
    { user_id: 'jc', member_badges: writer },
    { user_id: 'jc', member_badges: { id: 'b2', emoji: '🩸', label: 'Founding Member' } },
    { user_id: 'other', member_badges: writer },
  ], error: null }
  h.fetchAllUsers.mockResolvedValue([member('jc', {}), member('other', {}), member('none', {})])
  renderIt()
  await waitFor(() => expect(cellsOf('jc')[2]).toHaveTextContent('🪶 Writer🩸 Founding Member'))
  expect(cellsOf('other')[2].textContent).toBe('🪶 Writer')
  expect(cellsOf('none')[2].textContent).toBe('—')
})

test('badges that fail to load say so instead of looking like none', async () => {
  h.grants = { data: null, error: { message: 'nope' } }
  h.fetchAllUsers.mockResolvedValue([member('jc', {})])
  renderIt()
  expect(await screen.findByText("Couldn't load")).toBeInTheDocument()
  expect(cellsOf('jc')[2]).toHaveTextContent("Couldn't load")
})

test('a permanent ban reads Banned, not "Suspended" until 2099', async () => {
  h.fetchAllUsers.mockResolvedValue([user('perma', '2099-12-31T23:59:59+00:00')])
  renderIt()
  expect(await screen.findByText('Banned')).toBeInTheDocument()
  expect(screen.queryByText(/suspended/i)).toBeNull()
})

test('a timed suspension still shows its end date', async () => {
  h.fetchAllUsers.mockResolvedValue([user('timed', new Date(Date.now() + 86400000).toISOString())])
  renderIt()
  expect(await screen.findByText(/^Suspended until /)).toBeInTheDocument()
})

test('coming back from a case file reloads the directory, so a new sanction shows', async () => {
  h.fetchAllUsers.mockResolvedValue([user('target', null)])
  renderIt()
  fireEvent.click(await screen.findByRole('button', { name: /open case file for target/i }))
  fireEvent.click(await screen.findByRole('button', { name: /back to directory/i }))
  await waitFor(() => expect(h.fetchAllUsers).toHaveBeenCalledTimes(2))
})

// ── The roll-up above the directory ──────────────────────
test('shows the roll-up above the directory', async () => {
  h.fetchAllUsers.mockResolvedValue([member('writer', {})])
  renderIt()
  const line = await screen.findByTestId('member-funnel')
  expect(line).toHaveTextContent('11 members 3 wrote 1 got a response 2 came back')
  const search = screen.getByRole('searchbox', { name: 'Search the user directory' })
  // Above, in document order.
  expect(line.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(h.fetchMemberFunnel).toHaveBeenCalledTimes(1)
})

test('one member reads "1 member"', async () => {
  h.fetchMemberFunnel.mockResolvedValue({ members: 1, wrote: 1, got_response: 0, came_back: 0 })
  h.fetchAllUsers.mockResolvedValue([member('writer', {})])
  renderIt()
  expect(await screen.findByTestId('member-funnel')).toHaveTextContent('1 member 1 wrote 0 got a response 0 came back')
})

test('a failed roll-up leaves the directory showing, with no error', async () => {
  h.fetchMemberFunnel.mockRejectedValue(new Error('denied'))
  h.fetchAllUsers.mockResolvedValue([member('writer', {})])
  renderIt()
  await screen.findByText('@writer')
  await waitFor(() => expect(h.fetchMemberFunnel).toHaveBeenCalled())
  expect(screen.queryByTestId('member-funnel')).toBeNull()
  expect(screen.queryByText(/denied/)).toBeNull()
})

// ── Where people give up ─────────────────────────────────
test('shows how far people got, one line per flow, and says what is being counted', async () => {
  h.fetchAllUsers.mockResolvedValue([member('writer', {})])
  h.fetchStepFunnel.mockResolvedValue([
    { flow: 'join', step: 'opened', n: 40 }, { flow: 'join', step: 'age_passed', n: 31 },
    { flow: 'join', step: 'method_chosen', n: 22 }, { flow: 'join', step: 'finished', n: 11 },
    { flow: 'ticket', step: 'opened', n: 2 }, { flow: 'ticket', step: 'submitted', n: 0 }, { flow: 'ticket', step: 'finished', n: 0 },
  ])
  renderIt()
  const box = await screen.findByRole('region', { name: /where people give up/i })
  expect(box).toHaveTextContent('Joinopened 40 · age check 31 · chose method 22 · joined 11')
  expect(box).toHaveTextContent('Ticketopened 2 · pressed Send 0 · sent 0')
  expect(box).toHaveTextContent('Join counts each browser once a day. The rest count members.')
  const [days] = h.fetchStepFunnel.mock.calls[0]
  expect(days).toBeGreaterThanOrEqual(1)
  expect(days).toBeLessThanOrEqual(30)
})

test('if the give-up counts fail, the directory still shows and nothing is said', async () => {
  h.fetchAllUsers.mockResolvedValue([member('writer', {})])
  h.fetchStepFunnel.mockRejectedValue(new Error('denied'))
  renderIt()
  await screen.findByText('@writer')
  await waitFor(() => expect(h.fetchStepFunnel).toHaveBeenCalled())
  expect(screen.queryByRole('region', { name: /where people give up/i })).toBeNull()
  expect(screen.queryByText(/denied/)).toBeNull()
})
