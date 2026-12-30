import { render, screen, cleanup, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { test, expect, vi, afterEach, beforeEach } from 'vitest'

const ok = (data) => ({ data, error: null })
const h = vi.hoisted(() => ({ tables: {}, reads: [] }))
vi.mock('../supabaseClient', () => ({
  supabase: {
    from: (table) => {
      h.reads.push(table)
      const q = { select: () => q, order: () => q, not: () => q, then: (r) => r(h.tables[table]) }
      return q
    },
  },
}))

const NameBadges = (await import('./NameBadges')).default

const show = (ui) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>)
}
const writer = { id: 'b1', emoji: '🪶', label: 'Writer' }
const founder = { id: 'b2', emoji: '🩸', label: 'Founding Member' }

beforeEach(() => {
  h.reads = []
  h.tables = {
    mod_role_badges: ok([{ role: 'keeper', emoji: '🗝️', label: 'Keeper' }]),
    profiles: ok([{ id: 'boss', mod_role: 'keeper' }]),
    member_badge_grants: ok([
      { user_id: 'jc', member_badges: writer },
      { user_id: 'jc', member_badges: founder },
      { user_id: 'boss', member_badges: writer },
    ]),
  }
})
afterEach(cleanup)

test('shows every badge the member has, in the order they were given', async () => {
  const { container } = show(<NameBadges userId="jc" />)
  await screen.findByText('Writer')
  expect([...container.querySelectorAll('.member-badge')].map((b) => b.textContent)).toEqual(['🪶 Writer', '🩸 Founding Member'])
  expect(container.querySelector('.mod-badge')).toBeNull()
})

test('a staff badge comes first, and stays apart from the ones that give no powers', async () => {
  const { container } = show(<NameBadges userId="boss" />)
  await screen.findByText('Keeper')
  await screen.findByText('Writer')
  expect([...container.querySelectorAll('.mod-badge, .member-badge')].map((b) => b.className.split(' ')[0])).toEqual(['mod-badge', 'member-badge'])
})

// Colour emoji clash with the engravings; .badge-glyph prints them in one ink (global.css).
test('every badge emoji, staff or not, is marked to print in the site ink', async () => {
  const { container } = show(<NameBadges userId="boss" />)
  await screen.findByText('Keeper')
  await screen.findByText('Writer')
  expect([...container.querySelectorAll('.badge-glyph')].map((g) => g.textContent)).toEqual(['🗝️', '🪶'])
})

test('in a list only the emoji shows, and the name is still there to hover or hear', async () => {
  show(<NameBadges userId="jc" compact />)
  expect(await screen.findByText('Writer')).toHaveClass('sr-only')
  expect(screen.getByTitle('Writer')).toHaveTextContent('🪶')
})

test('a page of names reads the badges once', async () => {
  show(<>{Array.from({ length: 30 }, (_, i) => <NameBadges key={i} userId={i % 2 ? 'jc' : 'other'} />)}</>)
  expect(await screen.findAllByText('Writer')).toHaveLength(15)
  expect(h.reads.filter((t) => t === 'member_badge_grants')).toHaveLength(1)
  expect(h.reads.filter((t) => t === 'profiles')).toHaveLength(1)
})

test.each([
  ['someone with no badges', 'other', null],
  ['a departed member', null, null],
  ['badges that fail to load', 'jc', { data: null, error: { message: 'down' } }],
])('shows nothing for %s', async (_, userId, grants) => {
  if (grants) h.tables.member_badge_grants = grants
  const { container } = show(<NameBadges userId={userId} />)
  await waitFor(() => expect(h.reads).toContain('member_badge_grants'))
  await new Promise((r) => setTimeout(r, 20))
  expect(container).toBeEmptyDOMElement()
})

test.each(['constructor', '__proto__', 'toString'])('an id that is really "%s" shows nothing and does not crash the page', async (userId) => {
  const { container } = show(<><NameBadges userId={userId} /><NameBadges userId="jc" /></>)
  await screen.findByText('Writer')
  expect(container.querySelectorAll('.mod-badge')).toHaveLength(0)
  expect(container.querySelectorAll('.member-badge')).toHaveLength(2)
})
