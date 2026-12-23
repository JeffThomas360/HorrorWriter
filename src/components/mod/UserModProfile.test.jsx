import { act, render as rtlRender, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import { toast } from '../../lib/notify'

// Only the network edge is faked: the case file and lib/modActions run for real.
const h = vi.hoisted(() => {
  const query = (result) => {
    const q = { then: (ok, no) => Promise.resolve(result).then(ok, no) }
    for (const m of ['select', 'eq', 'neq', 'order', 'limit', 'single']) q[m] = () => q
    return q
  }
  return { query, viewer: null, target: null, actions: [], rpcError: null, rpcs: [], onRpc: null, failTables: [], notes: [], profileError: null, members: {}, held: {} }
})

vi.mock('../../supabaseClient', () => ({
  supabase: {
    from: (table) => {
      const q = h.query(h.failTables.includes(table)
        ? { data: null, error: { message: 'Bad Gateway' } }
        : { data: { mod_actions: h.actions, mod_notes: h.notes }[table] ?? [], error: null })
      q.insert = () => h.query(h.held.insert ?? { data: h.notes[0] ?? null, error: null })
      return q
    },
    rpc: (name, args) => {
      if (name === 'mod_get_profile') return h.query(h.members[args.p_id] ?? { data: h.profileError ? null : h.target, error: h.profileError })
      h.rpcs.push({ name, args })
      if (!h.rpcError) h.onRpc?.()
      return h.query(h.held[name] ?? { data: null, error: h.rpcError })
    },
  },
}))
vi.mock('../AuthContext', () => ({ useAuth: () => ({ user: { id: 'viewer' }, profile: h.viewer }) }))
vi.mock('../../lib/notify', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const UserModProfile = (await import('./UserModProfile')).default

const render = (ui) => rtlRender(ui, {
  wrapper: ({ children }) => {
    const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }))
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  },
})

const WARDEN = { mod_role: 'warden', mod_scope: 'all' }
const NEXT_WEEK = new Date(Date.now() + 7 * 86400000).toISOString()

async function openCaseFile() {
  render(<UserModProfile userId="target" />)
  await screen.findByText('@spooky')
}

// Clicks a sanction button, fills in the dialog's reason and confirms.
function confirmWithReason(buttonName, reason, confirmName = buttonName) {
  fireEvent.click(screen.getByRole('button', { name: buttonName }))
  const dialog = screen.getByRole('alertdialog')
  fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: reason } })
  fireEvent.click(within(dialog).getByRole('button', { name: confirmName }))
}

beforeEach(() => {
  h.viewer = WARDEN
  h.target = { id: 'target', handle: 'spooky', created_at: '2026-01-01T00:00:00Z', banned_until: null }
  h.actions = []
  h.rpcError = null
  h.rpcs = []
  h.onRpc = null
  h.failTables = []
  h.notes = []
  h.profileError = null
  h.members = {}
  h.held = {}
  toast.success.mockClear()
  toast.error.mockClear()
})
afterEach(() => cleanup())

test('the case file opens on Administrative and loads no submissions until asked', async () => {
  await openCaseFile()
  expect(screen.getByRole('tab', { name: 'Administrative' })).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('button', { name: '7 Days' })).toBeInTheDocument()
  expect(screen.getByText(/Reports against this user/)).toBeInTheDocument()
  expect(h.rpcs.map((c) => c.name)).not.toContain('mod_user_submissions')
})

test('the Submissions tab loads this member and swaps out the administrative view', async () => {
  await openCaseFile()
  fireEvent.click(screen.getByRole('tab', { name: 'Submissions' }))
  await screen.findByRole('tablist', { name: 'Submission types' })
  expect(h.rpcs).toContainEqual({ name: 'mod_user_submissions', args: { p_user: 'target' } })
  expect(screen.queryByRole('button', { name: '7 Days' })).toBeNull()
  expect(screen.queryByText(/Reports against this user/)).toBeNull()
  // The member's name stays above both tabs.
  expect(screen.getByText('@spooky')).toBeInTheDocument()
})

test('going back to Administrative brings the sanction buttons back', async () => {
  await openCaseFile()
  fireEvent.click(screen.getByRole('tab', { name: 'Submissions' }))
  await screen.findByRole('tablist', { name: 'Submission types' })
  fireEvent.click(screen.getByRole('tab', { name: 'Administrative' }))
  expect(screen.getByRole('button', { name: '7 Days' })).toBeInTheDocument()
})

test('the Submissions tab warns when the member is suspended', async () => {
  h.target.banned_until = NEXT_WEEK
  await openCaseFile()
  fireEvent.click(screen.getByRole('tab', { name: 'Submissions' }))
  expect(await screen.findByRole('status')).toHaveTextContent(/Readers can.t see any of this/)
})

test('a moderator gets no sanction buttons: the server would refuse them', async () => {
  h.viewer = { mod_role: 'moderator', mod_scope: 'all' }
  await openCaseFile()
  expect(screen.queryByRole('button', { name: '7 Days' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Permanent Ban' })).toBeNull()
})

test('a sentinel gets no revoke button on a suspended member either', async () => {
  h.viewer = { mod_role: 'sentinel', mod_scope: 'all' }
  h.target.banned_until = NEXT_WEEK
  await openCaseFile()
  expect(screen.queryByRole('button', { name: /revoke/i })).toBeNull()
})

test('a suspension cannot be confirmed without a reason', async () => {
  await openCaseFile()
  fireEvent.click(screen.getByRole('button', { name: '7 Days' }))
  expect(within(screen.getByRole('alertdialog')).getByRole('button', { name: '7 Days' })).toBeDisabled()
})

test('a suspension goes through the logging RPC with its duration and reason', async () => {
  await openCaseFile()
  confirmWithReason('7 Days', 'Repeated harassment')
  await waitFor(() => expect(toast.success).toHaveBeenCalled())
  expect(h.rpcs).toEqual([
    { name: 'mod_apply_sanction', args: { p_user_id: 'target', p_days: 7, p_reason: 'Repeated harassment' } },
  ])
})

test('Permanent Ban sends no end date and never calls itself a shadowban', async () => {
  await openCaseFile()
  expect(screen.queryByText(/shadowban/i)).toBeNull()
  confirmWithReason('Permanent Ban', 'Ban evasion')
  await waitFor(() => expect(toast.success).toHaveBeenCalled())
  expect(h.rpcs).toEqual([
    { name: 'mod_apply_sanction', args: { p_user_id: 'target', p_days: null, p_reason: 'Ban evasion' } },
  ])
})

test('a refused sanction shows the refusal and claims no success', async () => {
  h.rpcError = { message: 'permission denied: only a Keeper may sanction a Keeper' }
  await openCaseFile()
  confirmWithReason('7 Days', 'Testing')
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('permission denied: only a Keeper may sanction a Keeper'))
  expect(toast.success).not.toHaveBeenCalled()
  expect(screen.queryByText(/suspended until/i)).toBeNull()
})

test('revoking asks why and goes through the logging RPC', async () => {
  h.target.banned_until = NEXT_WEEK
  await openCaseFile()
  confirmWithReason('Revoke Suspension', 'Miscommunication')
  await waitFor(() => expect(toast.success).toHaveBeenCalled())
  expect(h.rpcs).toEqual([
    { name: 'mod_revoke_sanction', args: { p_user_id: 'target', p_reason: 'Miscommunication' } },
  ])
})

test('a permanent ban reads as one, not as a suspension until 2099', async () => {
  h.target.banned_until = '2099-12-31T23:59:59+00:00'
  await openCaseFile()
  expect(screen.getByText('Permanently banned')).toBeInTheDocument()
  expect(screen.queryByText(/suspended until/i)).toBeNull()
  expect(screen.getByRole('button', { name: 'Revoke Ban' })).toBeInTheDocument()
})

test('a new suspension appears under Actions taken without reopening the case file', async () => {
  await openCaseFile()
  h.onRpc = () => {
    h.target = { ...h.target, banned_until: NEXT_WEEK }
    h.actions = [{
      id: 'a1', action: 'suspend', reason: 'Repeated harassment', created_at: '2026-11-06T00:00:00Z',
      metadata: { days: 7 }, profiles: { handle: 'warden_wendy' },
    }]
  }
  confirmWithReason('7 Days', 'Repeated harassment')
  // The dialog's textarea holds the same words until it closes.
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(await screen.findByText(/Repeated harassment/)).toBeInTheDocument()
  expect(screen.getByText(/suspended until/i)).toBeInTheDocument()
})

test('the action list shows the duration and who acted', async () => {
  h.actions = [
    { id: 'a2', action: 'revoke_sanction', reason: 'Miscommunication', created_at: '2026-11-07T00:00:00Z', metadata: {}, profiles: { handle: 'keeper_kay' } },
    { id: 'a1', action: 'suspend', reason: 'Spam', created_at: '2026-11-06T00:00:00Z', metadata: { days: 7 }, profiles: { handle: 'warden_wendy' } },
    { id: 'a0', action: 'ban', reason: 'Evasion', created_at: '2026-11-05T00:00:00Z', metadata: { days: null }, profiles: null },
  ]
  await openCaseFile()
  expect(screen.getByText('revoke sanction')).toBeInTheDocument()
  expect(screen.getByText(/7 days/)).toBeInTheDocument()
  expect(screen.getByText(/permanent/)).toBeInTheDocument()
  expect(screen.getByText(/@warden_wendy/)).toBeInTheDocument()
})

const KEEPER = { mod_role: 'keeper', mod_scope: 'all' }

// ── Badges: Keeper only ──────────────────────────────────
test('only a Keeper is offered badges to give', async () => {
  await openCaseFile()
  expect(screen.queryByRole('heading', { name: 'Badges' })).toBeNull()
  cleanup()
  h.viewer = KEEPER
  await openCaseFile()
  expect(screen.getByRole('heading', { name: 'Badges' })).toBeInTheDocument()
})

// ── The Dossier tab: Keeper only ─────────────────────────
const dossierCalls = () => h.rpcs.filter((r) => r.name === 'mod_user_dossier')

test('a Keeper sees a Dossier tab, and nothing loads until it is chosen', async () => {
  h.viewer = KEEPER
  await openCaseFile()
  expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Administrative', 'Submissions', 'Dossier'])
  expect(dossierCalls()).toHaveLength(0)
  fireEvent.click(screen.getByRole('tab', { name: 'Dossier' }))
  await waitFor(() => expect(dossierCalls()).toHaveLength(1))
  expect(dossierCalls()[0].args).toEqual({ p_user: 'target' })
  expect(screen.getByRole('tab', { name: 'Dossier' })).toHaveAttribute('aria-selected', 'true')
  // The sanction buttons belong to Administrative, not here.
  expect(screen.queryByRole('button', { name: '7 Days' })).toBeNull()
})

test('a warden does not see the Dossier tab', async () => {
  await openCaseFile()
  expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Administrative', 'Submissions'])
})

test('initialTab="dossier" opens on the Dossier for a Keeper', async () => {
  h.viewer = KEEPER
  render(<UserModProfile userId="target" initialTab="dossier" />)
  await screen.findByText('@spooky')
  expect(screen.getByRole('tab', { name: 'Dossier' })).toHaveAttribute('aria-selected', 'true')
  await waitFor(() => expect(dossierCalls()).toHaveLength(1))
})

test('initialTab="dossier" is ignored for a warden, who gets Administrative', async () => {
  render(<UserModProfile userId="target" initialTab="dossier" />)
  await screen.findByText('@spooky')
  expect(screen.getByRole('tab', { name: 'Administrative' })).toHaveAttribute('aria-selected', 'true')
  expect(dossierCalls()).toHaveLength(0)
  expect(screen.getByRole('button', { name: '7 Days' })).toBeInTheDocument()
})

test('a Keeper can assign a moderation role directly from the case file', async () => {
  h.viewer = KEEPER
  await openCaseFile()
  fireEvent.change(screen.getByLabelText('Role for spooky'), { target: { value: 'moderator' } })
  fireEvent.change(screen.getByLabelText('Scope for spooky'), { target: { value: 'forum' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save role' }))
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Assigned moderator'))
  expect(h.rpcs).toContainEqual({
    name: 'set_mod_role',
    args: { p_target: 'target', p_role: 'moderator', p_scope: 'forum' },
  })
})

// ── A list that failed to load is not an empty list ──────
test('lists that are really empty say so, with no failure notice', async () => {
  await openCaseFile()
  expect(screen.getByText('Reports against this user (0)')).toBeInTheDocument()
  expect(screen.getAllByText('None on file.')).toHaveLength(3)
  expect(screen.getByText('No internal notes on this user.')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).toBeNull()
})

test('failed lists are named, show no count, and load on a retry', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.failTables = ['reports', 'mod_notes', 'mod_actions']
  await openCaseFile()
  expect(screen.getByRole('alert')).toBeInTheDocument()
  expect(screen.getAllByText("Couldn't load.")).toHaveLength(4)
  expect(screen.queryByText('None on file.')).toBeNull()
  expect(screen.queryByText('No internal notes on this user.')).toBeNull()
  expect(screen.queryByText(/this user \(\d/)).toBeNull()
  h.failTables = []
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Reports against this user (0)')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).toBeNull()
})

test('one failed list leaves the others readable', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.failTables = ['mod_actions']
  await openCaseFile()
  expect(screen.getAllByText("Couldn't load.")).toHaveLength(1)
  expect(screen.getByText('Reports against this user (0)')).toBeInTheDocument()
})

test('adding a note while the notes are unread re-reads them, so one note never looks like all of them', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.failTables = ['mod_notes']
  await openCaseFile()
  h.failTables = []
  h.notes = [
    { id: 'n2', note: 'Second warning', created_at: '2026-11-07T00:00:00Z', profiles: { handle: 'warden_wendy' } },
    { id: 'n1', note: 'First warning', created_at: '2026-11-06T00:00:00Z', profiles: { handle: 'warden_wendy' } },
  ]
  fireEvent.change(screen.getByPlaceholderText(/behavioral note/i), { target: { value: 'Second warning' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  expect(await screen.findByText('First warning')).toBeInTheDocument()
  expect(screen.getByText('Second warning')).toBeInTheDocument()
})

// ── A profile that failed to load is not a missing user ──
test('a user who really is not there reads as not found', async () => {
  h.profileError = { code: 'PGRST116', message: 'Cannot coerce the result to a single JSON object' }
  render(<UserModProfile userId="target" />)
  expect(await screen.findByText('User not found.')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).toBeNull()
})

test.each([
  ['a 502', { message: 'Bad Gateway' }],
  ['a 404 with no body, which carries no error', null],
])('after %s the profile is reported as unread, not as not found, and can be retried', async (_, error) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const target = h.target
  h.target = null
  h.profileError = error
  render(<UserModProfile userId="target" onClose={() => {}} />)
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(screen.queryByText('User not found.')).toBeNull()
  expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument()
  h.target = target
  h.profileError = null
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('@spooky')).toBeInTheDocument()
})

// The drawer moves from one member to the next. The buttons act on the new member,
// so the last member's name must not stay above them.
test('a failed read for the next member never leaves the last one on screen with live ban buttons', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { rerender } = render(<UserModProfile userId="target" />)
  await screen.findByText('@spooky')
  h.profileError = { message: 'Bad Gateway' }
  rerender(<UserModProfile userId="someone-else" />)
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(screen.queryByText('@spooky')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Permanent Ban' })).toBeNull()
})

// ── Two members, one drawer: whatever arrives late belongs to the member it was asked for ──
const member = (id, handle) => ({ data: { id, handle, created_at: '2026-01-01T00:00:00Z', banned_until: null, mod_role: null, mod_scope: null }, error: null })
// An answer the test sends when it chooses to.
function hold() {
  let send
  const answer = new Promise((resolve) => { send = resolve })
  return { answer, send: (value) => act(async () => { send(value) }) }
}

test("a slow answer for the first member never puts their name over the second one's ban buttons", async () => {
  const slow = hold()
  h.members = { first: slow.answer, second: member('second', 'second_sam') }
  const { rerender } = render(<UserModProfile userId="first" />)
  rerender(<UserModProfile userId="second" />)
  await screen.findByText('@second_sam')
  await slow.send(member('first', 'first_fay'))
  expect(screen.getByText('@second_sam')).toBeInTheDocument()
  expect(screen.queryByText('@first_fay')).toBeNull()
  confirmWithReason('Permanent Ban', 'Ban evasion')
  await waitFor(() => expect(toast.success).toHaveBeenCalled())
  expect(h.rpcs[0].args.p_user_id).toBe('second')
})

test('a role saved for the first member does not bring them back once the second is open', async () => {
  h.viewer = KEEPER
  const saving = hold()
  h.held = { set_mod_role: saving.answer }
  h.members = { first: member('first', 'first_fay'), second: member('second', 'second_sam') }
  const { rerender } = render(<UserModProfile userId="first" />)
  await screen.findByText('@first_fay')
  fireEvent.change(screen.getByLabelText('Role for first_fay'), { target: { value: 'moderator' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save role' }))
  rerender(<UserModProfile userId="second" />)
  await screen.findByText('@second_sam')
  await saving.send({ data: null, error: null })
  await waitFor(() => expect(toast.success).toHaveBeenCalled())
  expect(await screen.findByText('@second_sam')).toBeInTheDocument()
  expect(screen.queryByText('@first_fay')).toBeNull()
})

test('a note about the first member, typed or still saving, never lands on the second', async () => {
  const saving = hold()
  h.held = { insert: saving.answer }
  h.members = { first: member('first', 'first_fay'), second: member('second', 'second_sam') }
  const { rerender } = render(<UserModProfile userId="first" />)
  await screen.findByText('@first_fay')
  fireEvent.change(screen.getByPlaceholderText(/behavioral note/i), { target: { value: 'About Fay' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  rerender(<UserModProfile userId="second" />)
  await screen.findByText('@second_sam')
  expect(screen.getByPlaceholderText(/behavioral note/i)).toHaveValue('')
  await saving.send({ data: { id: 'n1', note: 'About Fay', created_at: '2026-11-06T00:00:00Z', profiles: { handle: 'warden_wendy' } }, error: null })
  expect(screen.queryByText('About Fay')).toBeNull()
  expect(screen.getByText('No internal notes on this user.')).toBeInTheDocument()
})
