import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import { toast } from '../../lib/notify'

// Only the network edge is faked: a tiny member_badges table behind the real lib code.
const h = vi.hoisted(() => ({ staff: null, badges: null, held: null, rpcs: [], rpcError: null, apply: null }))
vi.mock('../../supabaseClient', () => ({
  supabase: {
    from: (table) => {
      const read = () => ({ mod_role_badges: h.staff, member_badges: h.badges, member_badge_grants: h.held }[table])
      const q = { then: (ok, no) => Promise.resolve(read()).then(ok, no) }
      for (const m of ['select', 'eq', 'order']) q[m] = () => q
      return q
    },
    rpc: (name, args) => {
      h.rpcs.push({ name, args })
      if (!h.rpcError) h.apply?.(name, args)
      return Promise.resolve({ data: null, error: h.rpcError })
    },
  },
}))
vi.mock('../../lib/notify', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const BadgesTab = (await import('./BadgesTab')).default
const MemberBadgeControl = (await import('./MemberBadgeControl')).default
const MemberBadges = (await import('../MemberBadges')).default

const ok = (data) => ({ data, error: null })
const badge = (id, emoji, label, count) => ({ id, emoji, label, member_badge_grants: [{ count }] })
const FAILURES = [
  ['a 502', { data: null, error: { message: '<html>502 Bad Gateway</html>' } }],
  ['a 404 with no body, which carries no error', { data: null, error: null }],
]

function show(ui) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>)
}

beforeEach(() => {
  // The order a real database gave after the Warden badge was renamed.
  h.staff = ok([
    { role: 'keeper', emoji: '🗝️', label: 'Keeper' },
    { role: 'moderator', emoji: '👁️', label: 'Moderator' },
    { role: 'sentinel', emoji: '🔦', label: 'Sentinel' },
    { role: 'warden', emoji: '🕯️', label: 'Lampbearer' },
  ])
  h.badges = ok([badge('b1', '🩸', 'Founding Member', 12), badge('b2', '🖋️', 'First Critic', 0)])
  h.held = ok([{ granted_at: 't', member_badges: { id: 'b1', emoji: '🩸', label: 'Founding Member' } }])
  h.rpcs = []
  h.rpcError = null
  h.apply = null
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {}) // LoadError logs what it was given
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const emojiBox = (name) => screen.getByRole('button', { name: new RegExp(`^Emoji for ${name}`) })

// ── The Badges tab ───────────────────────────────────────
test('staff badges stay in rank order and can be renamed but not removed', async () => {
  show(<BadgesTab />)
  await screen.findByLabelText('Label for keeper')
  expect(screen.getAllByLabelText(/^Label for (keeper|warden|moderator|sentinel)$/).map((i) => i.value))
    .toEqual(['Keeper', 'Lampbearer', 'Moderator', 'Sentinel'])
  expect(screen.queryByRole('button', { name: /remove (keeper|warden|moderator|sentinel)/i })).toBeNull()
})

test('adding a badge sends it, shows it, and empties the form for the next', async () => {
  h.apply = (_, a) => h.badges.data.push(badge('b3', a.p_emoji, a.p_label, 0))
  show(<BadgesTab />)
  const add = await screen.findByRole('button', { name: 'Add badge' })
  expect(add).toBeDisabled()
  fireEvent.click(emojiBox('the new badge'))
  fireEvent.click(screen.getByRole('button', { name: 'bat' }))
  expect(emojiBox('the new badge')).toHaveTextContent('🦇')
  expect(screen.queryByRole('group', { name: /choose an emoji/i })).toBeNull() // picking one closes the set
  expect(add).toBeDisabled() // no name yet
  fireEvent.change(screen.getByLabelText('Label for the new badge'), { target: { value: 'Night Owl' } })
  fireEvent.click(add)
  expect(await screen.findByLabelText('Label for Night Owl')).toHaveValue('Night Owl')
  expect(h.rpcs).toEqual([{ name: 'save_member_badge', args: { p_id: null, p_emoji: '🦇', p_label: 'Night Owl' } }])
  await waitFor(() => expect(screen.getByLabelText('Label for the new badge')).toHaveValue(''))
})

test('a refused badge says why and keeps what was typed', async () => {
  h.rpcError = { message: '"Keeper" is a staff badge. Choose another name.' }
  show(<BadgesTab />)
  await screen.findByRole('button', { name: 'Add badge' })
  fireEvent.click(emojiBox('the new badge'))
  fireEvent.click(screen.getByRole('button', { name: 'bat' }))
  fireEvent.change(screen.getByLabelText('Label for the new badge'), { target: { value: 'Keeper' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add badge' }))
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(h.rpcError.message))
  expect(screen.getByLabelText('Label for the new badge')).toHaveValue('Keeper')
  expect(toast.success).not.toHaveBeenCalled()
})

test('an emoji that is not in the set can be pasted, and Escape closes the set', async () => {
  show(<BadgesTab />)
  await screen.findByLabelText('Label for keeper')
  fireEvent.click(emojiBox('keeper'))
  const own = screen.getByLabelText('Or paste your own')
  expect(own).toHaveValue('🗝️')
  fireEvent.change(own, { target: { value: '🏰' } })
  expect(emojiBox('keeper')).toHaveTextContent('🏰')
  fireEvent.keyDown(own, { key: 'Escape' })
  expect(screen.queryByLabelText('Or paste your own')).toBeNull()
  expect(emojiBox('keeper')).toHaveFocus()
})

test('renaming a member badge keeps its id, so everyone who has it keeps it', async () => {
  show(<BadgesTab />)
  const label = await screen.findByLabelText('Label for Founding Member')
  fireEvent.change(label, { target: { value: 'Founder' } })
  fireEvent.click(within(label.closest('li')).getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(h.rpcs).toEqual([{ name: 'save_member_badge', args: { p_id: 'b1', p_emoji: '🩸', p_label: 'Founder' } }]))
})

test('removing counts again first, says how many lose it, and does nothing until confirmed', async () => {
  show(<BadgesTab />)
  const remove = await screen.findByRole('button', { name: 'Remove Founding Member' })
  h.badges = ok([badge('b1', '🩸', 'Founding Member', 13)]) // one more was given out in another tab
  fireEvent.click(remove)
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveTextContent('13 members will lose it')
  expect(h.rpcs).toEqual([])
  fireEvent.click(within(dialog).getByRole('button', { name: 'Remove badge' }))
  await waitFor(() => expect(h.rpcs).toEqual([{ name: 'delete_member_badge', args: { p_id: 'b1' } }]))
})

test('if the count cannot be checked, nothing is offered for removal', async () => {
  show(<BadgesTab />)
  const remove = await screen.findByRole('button', { name: 'Remove Founding Member' })
  h.badges = FAILURES[0][1]
  fireEvent.click(remove)
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(screen.queryByRole('alertdialog')).toBeNull()
})

test.each(FAILURES)('after %s each list reports the failure and offers no form to add to it', async (_, failure) => {
  h.staff = failure
  h.badges = failure
  show(<BadgesTab />)
  await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2))
  expect(screen.queryByText(/bad gateway/i)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Add badge' })).toBeNull()
})

// ── Giving one, from the case file ───────────────────────
test('what the member has is listed apart from what they could be given', async () => {
  show(<MemberBadgeControl userId="u1" handle="spooky" />)
  const has = await screen.findByRole('list', { name: 'Badges @spooky has' })
  expect(has).toHaveTextContent('Founding Member')
  expect(has).not.toHaveTextContent('First Critic')
  const give = screen.getByRole('button', { name: 'Give First Critic' })
  expect(screen.queryByRole('button', { name: 'Give Founding Member' })).toBeNull()
  fireEvent.click(give)
  await waitFor(() => expect(give).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: 'Take back Founding Member' }))
  await waitFor(() => expect(h.rpcs.map((r) => r.args)).toEqual([
    { p_badge: 'b2', p_user: 'u1', p_held: true },
    { p_badge: 'b1', p_user: 'u1', p_held: false },
  ]))
})

// Every member looked as if they had the only badge, because it was shown with nothing to say otherwise.
test('a member with no badges is said to have none', async () => {
  h.held = ok([])
  show(<MemberBadgeControl userId="u1" handle="spooky" />)
  expect(await screen.findByText('@spooky has no badges.')).toBeInTheDocument()
  expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Give 🩸 Founding Member', 'Give 🖋️ First Critic'])
})

test.each(FAILURES)('after %s the case file does not show the badges as not held', async (_, failure) => {
  h.held = failure
  show(<MemberBadgeControl userId="u1" handle="spooky" />)
  expect(await screen.findByText("Couldn't load.")).toBeInTheDocument()
  expect(screen.queryByRole('button')).toBeNull()
})

// ── On the profile ───────────────────────────────────────
test('a profile shows the member\'s badges, and nothing when they have none', async () => {
  show(<MemberBadges userId="u1" />)
  expect(await screen.findByText('Founding Member')).toHaveClass('member-badge')
  cleanup()
  h.held = ok([])
  const { container } = show(<MemberBadges userId="u2" />)
  await waitFor(() => expect(container).toBeEmptyDOMElement())
})
