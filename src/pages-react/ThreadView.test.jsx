import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { test, expect, vi, afterEach, beforeEach } from 'vitest'

// Where people give up (lib/steps.js), on the page where it would be easiest to overstep:
// the reply box is always on screen, so noting it as "opened" when it is drawn would
// record that a member read a thread. Only touching the box counts.

let rows
let insert
vi.mock('../supabaseClient', () => {
  const chain = (table) => {
    const q = {
      select: () => q, eq: () => q, order: () => q, insert: (row) => { insert?.(row); return q },
      range: () => Promise.resolve({ data: rows.posts, error: null }),
      single: () => Promise.resolve(table === 'threads' ? { data: rows.thread, error: null } : insert ? { data: {}, error: null } : { data: null, error: { message: 'refused' } }),
    }
    return q
  }
  const channel = { on: () => channel, subscribe: () => channel, track: async () => {}, presenceState: () => ({}) }
  return { supabase: { from: chain, channel: () => channel, removeChannel: () => {}, rpc: async () => ({ data: [], error: null }) } }
})
vi.mock('../components/AuthContext', () => ({
  AuthProvider: ({ children }) => children,
  useAuth: () => ({ session: { user: { id: 'u1' } }, user: { id: 'u1' }, profile: null }),
}))
vi.mock('../lib/ritualRevision', () => ({ fetchRevisionPlaceholders: async () => [] }))
const steps = vi.hoisted(() => ({ noteStep: vi.fn() }))
vi.mock('../lib/steps', () => steps)

vi.mock('../components/NameBadges', () => ({ default: ({ userId, compact }) => <i data-testid="badges" data-user={userId} data-compact={!!compact} /> }))
// The visual editor is fetched when its box nears the screen. Here none ever does, so the plain
// box that stands in for it is what is used. (Not a mocked module: when two boxes ask for one
// at the same moment, vitest gives the second the real thing.)
vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
const { default: ThreadView } = await import('./ThreadView')

const post = (id, over = {}) => ({
  id, thread_id: 't1', author_id: 'u2', content: 'Text.', created_at: '2026-11-01T00:00:00Z',
  mod_status: 'live', parent_post_id: null, profiles: { handle: 'bram' }, ...over,
})
const thread = (over = {}) => ({
  id: 't1', title: 'On dread', author_id: 'u2', category_id: 'seance', prompt_id: null, replies_count: 0,
  created_at: '2026-11-01T00:00:00Z', mod_status: 'live', profiles: { handle: 'bram' }, categories: { name: 'Craft' }, ...over,
})
const show = (t, posts) => {
  rows = { thread: t, posts }
  render(<ThreadView id="t1" initialThread={t} initialPosts={posts} />)
}

beforeEach(() => steps.noteStep.mockClear())
afterEach(() => { cleanup(); localStorage.clear(); insert = undefined })

test('reading a thread notes nothing; using the reply box does', async () => {
  show(thread(), [post('p1')])
  const box = await screen.findByPlaceholderText('Write your reply…')
  expect(steps.noteStep).not.toHaveBeenCalled()
  fireEvent.focus(box)
  expect(steps.noteStep.mock.calls).toEqual([['u1', 'post', 'opened']])
  fireEvent.change(box, { target: { value: 'Same here.' } })
  expect(steps.noteStep).toHaveBeenCalledWith('u1', 'post', 'started')
  fireEvent.submit(screen.getByPlaceholderText('Write your reply…').closest('form'))
  expect(steps.noteStep).toHaveBeenCalledWith('u1', 'post', 'submitted')
})

test('answering a Ritual entry is a critique, not a reply', async () => {
  show(thread({ category_id: 'rituals', prompt_id: 'pr1', author_id: null, profiles: null }), [
    post('op', { author_id: null, profiles: null }),
    post('entry', { title: 'Paper', created_at: '2026-11-02T00:00:00Z' }),
  ])
  fireEvent.click(await screen.findByRole('button', { name: /critique/i }))
  expect(steps.noteStep).not.toHaveBeenCalled()
  const box = screen.getByRole('textbox')
  fireEvent.change(box, { target: { value: 'The last line' } })
  expect(steps.noteStep.mock.calls).toEqual([['u1', 'critique', 'started']])
  fireEvent.submit(screen.getByRole('textbox').closest('form'))
  expect(steps.noteStep).toHaveBeenCalledWith('u1', 'critique', 'submitted')
})

test('each post, entry and critique carries its own author\'s badges', async () => {
  const badgesOf = (el) => [...el.querySelectorAll('[data-testid=badges]')].map((b) => b.dataset.user)
  show(thread(), [post('p1'), post('p2', { author_id: 'u3', profiles: { handle: 'mary' } })])
  await screen.findByText('@mary')
  expect(badgesOf(document.body)).toEqual(['u2', 'u3'])
  cleanup()
  show(thread({ category_id: 'rituals', prompt_id: 'pr1', author_id: null, profiles: null }), [
    post('op', { author_id: null, profiles: null }),
    post('e1', { author_id: 'u3', profiles: { handle: 'mary' } }),
    post('c1', { author_id: 'u4', parent_post_id: 'e1', profiles: { handle: 'edgar' } }),
  ])
  await screen.findByText('@edgar')
  expect(badgesOf(document.body)).toEqual(['u3', 'u4'])
})

// The box offers Underline and Highlight and its Preview shows them, so a posted
// reply must show them too, not the tags spelled out.
test('a post, a reply and a critique show the formatting their Preview showed', async () => {
  const content = 'It was <u>under</u> the <mark>bed</mark>.\nStill is. <script>alert(1)</script>'
  const check = (el) => {
    expect(el.querySelector('u')).toHaveTextContent('under')
    expect(el.querySelector('mark')).toHaveTextContent('bed')
    expect(el.querySelector('br')).not.toBeNull()
    expect(el.querySelector('script')).toBeNull()
    expect(el.textContent).not.toContain('<u>')
  }
  show(thread(), [post('p1', { content }), post('p2', { content, author_id: 'u3' })])
  const posts = await waitFor(() => {
    const found = [...document.querySelectorAll('article .prose')]
    expect(found).toHaveLength(2)
    return found
  })
  posts.forEach(check)
  cleanup()
  show(thread({ category_id: 'rituals', prompt_id: 'pr1', author_id: null, profiles: null }), [
    post('op', { author_id: null, profiles: null }),
    post('e1'),
    post('c1', { parent_post_id: 'e1', content }),
  ])
  await waitFor(() => expect(document.querySelector('#post-c1 .prose')).not.toBeNull())
  check(document.querySelector('#post-c1 .prose'))
})

// A reply that was never posted is kept on the device, each under what it answers.
test('unposted replies are kept apart, and forgotten once posted', async () => {
  const ritual = () => show(thread({ category_id: 'rituals', prompt_id: 'pr1', author_id: null, profiles: null }), [
    post('op', { author_id: null, profiles: null }),
    post('one', { title: 'Paper', created_at: '2026-11-02T00:00:00Z' }),
    post('two', { title: 'Glass', created_at: '2026-11-03T00:00:00Z' }),
  ])
  const openBox = async (n) => { fireEvent.click((await screen.findAllByRole('button', { name: /critique/i }))[n]); return screen.getByRole('textbox') }
  ritual()
  const first = await openBox(0)
  fireEvent.change(first, { target: { value: 'The last line stayed.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(await openBox(1)).toHaveValue('')

  cleanup()
  steps.noteStep.mockClear()
  ritual()
  expect(await openBox(0)).toHaveValue('The last line stayed.')
  expect(steps.noteStep).not.toHaveBeenCalled()

  insert = vi.fn()
  fireEvent.submit(screen.getByRole('textbox').closest('form'))
  await waitFor(() => expect(localStorage.length).toBe(0))
  expect(insert.mock.calls[0][0]).toMatchObject({ content: 'The last line stayed.' })
})

test('an unposted reply to a thread is there on the next visit', async () => {
  show(thread(), [post('p1')])
  fireEvent.change(await screen.findByPlaceholderText('Write your reply…'), { target: { value: 'Same here.' } })
  cleanup()
  show(thread(), [post('p1')])
  expect(await screen.findByPlaceholderText('Write your reply…')).toHaveValue('Same here.')
})

// The marks' colours belong to critiques. A quote in the piece being critiqued, or in
// ordinary talk, keeps its own look.
test('marks are coloured in workshop and Ritual critiques, and nowhere else', async () => {
  const line = '> The ~~very~~ old door'
  const coloured = async () => {
    await screen.findAllByText('very')
    return [...document.querySelectorAll('blockquote')].map((q) => !!q.closest('.quote-marks'))
  }
  show(thread({ category_id: 'crypt' }), [post('p1', { content: line }), post('p2', { content: line })])
  expect(await coloured()).toEqual([false, true])
  cleanup()
  show(thread(), [post('p1', { content: line }), post('p2', { content: line })])
  expect(await coloured()).toEqual([false, false])
  cleanup()
  show(thread({ category_id: 'rituals', prompt_id: 'pr1', author_id: null, profiles: null }), [
    post('op', { author_id: null, profiles: null }),
    post('entry', { title: 'Paper', content: line, created_at: '2026-11-02T00:00:00Z' }),
    post('c1', { parent_post_id: 'entry', content: line, created_at: '2026-11-03T00:00:00Z' }),
  ])
  expect(await coloured()).toEqual([false, true])
})

// Selecting words offers to quote them (QuoteSelection.jsx).
const pick = async (words) => {
  Range.prototype.getClientRects = () => []
  getSelection().selectAllChildren(await screen.findByText(words))
  fireEvent(document, new Event('selectionchange'))
}

test('quoting a Ritual entry adds to its own unposted critique and leaves the others alone', async () => {
  show(thread({ category_id: 'rituals', prompt_id: 'pr1', author_id: null, profiles: null }), [
    post('op', { author_id: null, profiles: null }),
    post('one', { title: 'Paper', content: 'It wrote back.', created_at: '2026-11-02T00:00:00Z' }),
    post('two', { title: 'Glass', content: 'She saw it first.', created_at: '2026-11-03T00:00:00Z' }),
  ])
  const box = () => screen.getByRole('textbox')
  const buttons = await screen.findAllByRole('button', { name: 'Critique this entry' })
  fireEvent.click(buttons[0])
  fireEvent.change(box(), { target: { value: 'On Paper.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Critique this entry' }))
  fireEvent.change(box(), { target: { value: 'On Glass.' } })

  await pick('It wrote back.')
  fireEvent.click(await screen.findByRole('button', { name: 'Quote in critique' }))
  await waitFor(() => expect(box()).toHaveValue('On Paper.\n\n> It wrote back.'))
  fireEvent.click(screen.getByRole('button', { name: 'Critique this entry' }))
  expect(box()).toHaveValue('On Glass.')

  // The box asked for is the one that opens, whichever is open by now.
  fireEvent.click(screen.getByRole('button', { name: 'Go to critique' }))
  expect(box()).toHaveValue('On Paper.\n\n> It wrote back.')
})

test('the opening post of a workshop thread can be quoted in a reply; ordinary talk is not', async () => {
  const posts = [post('p1', { content: 'The lamp went out.' }), post('p2', { content: 'Nice.' })]
  show(thread({ category_id: 'crypt' }), posts)
  await pick('The lamp went out.')
  fireEvent.click(await screen.findByRole('button', { name: 'Quote in reply' }))
  await waitFor(() => expect(screen.getByPlaceholderText('Write your reply…')).toHaveValue('> The lamp went out.'))
  await pick('Nice.')
  await new Promise((r) => setTimeout(r, 300))
  expect(screen.queryByRole('button', { name: 'Quote in reply' })).toBeNull()
  cleanup()
  show(thread(), posts)
  await pick('The lamp went out.')
  await new Promise((r) => setTimeout(r, 300))
  expect(screen.queryByRole('button', { name: 'Quote in reply' })).toBeNull()
})

test('your own entry is not offered as a quote', async () => {
  show(thread({ category_id: 'rituals', prompt_id: 'pr1', author_id: null, profiles: null }), [
    post('op', { author_id: null, profiles: null }),
    post('mine', { title: 'Paper', author_id: 'u1', content: 'It wrote back.' }),
  ])
  await pick('It wrote back.')
  await new Promise((r) => setTimeout(r, 300))
  expect(screen.queryByRole('button', { name: 'Quote in critique' })).toBeNull()
})
