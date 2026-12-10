import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ rpc: vi.fn(), playwright: false }))
vi.mock('../supabaseClient', () => ({ supabase: { rpc: (...a) => h.rpc(...a) } }))
vi.mock('./testMode', () => ({ isPlaywrightTest: () => h.playwright }))

const {
  critiqueWordsToGo, fetchMayPost, INVITE_EVERY,
  critiqueInviteDue, markCritiqueInvited, noteNothingWaiting, critiqueInviteIdle,
  isBusyPath, pickWaiting,
} = await import('./firstCritique')
const { CRITIQUE_MIN_WORDS, CRITIQUE_FIRST_TEXT, CRITIQUE_TOO_SHORT_TEXT, CRITIQUE_FILLER_TEXT, firstCritiqueErrorText } = await import('./critiqueRules')

const words = (n) => Array.from({ length: n }, () => 'word').join(' ')

beforeEach(() => {
  h.rpc.mockReset()
  h.playwright = false
  localStorage.clear()
  sessionStorage.clear()
})

describe('the rules, as words', () => {
  it('a critique needs 25 words', () => {
    expect(CRITIQUE_MIN_WORDS).toBe(25)
    expect(critiqueWordsToGo('')).toBe(25)
    expect(critiqueWordsToGo(null)).toBe(25)
    expect(critiqueWordsToGo(words(10))).toBe(15)
    expect(critiqueWordsToGo(words(25))).toBe(0)
    expect(critiqueWordsToGo(words(60))).toBe(0)
  })

  it('turns the three database refusals into plain sentences, and nothing else', () => {
    expect(firstCritiqueErrorText({ code: 'HW040' })).toBe(CRITIQUE_FIRST_TEXT)
    expect(firstCritiqueErrorText({ code: 'HW041' })).toBe(CRITIQUE_TOO_SHORT_TEXT)
    expect(firstCritiqueErrorText({ code: 'HW042' })).toBe(CRITIQUE_FILLER_TEXT)
    expect(firstCritiqueErrorText({ code: '23505' })).toBe(null)
    expect(firstCritiqueErrorText(null)).toBe(null)
  })
})

describe('fetchMayPost', () => {
  it('passes on the server answer', async () => {
    h.rpc.mockResolvedValue({ data: false, error: null })
    expect(await fetchMayPost()).toBe(false)
    expect(h.rpc).toHaveBeenCalledWith('may_post_work')
    h.rpc.mockResolvedValue({ data: true, error: null })
    expect(await fetchMayPost()).toBe(true)
  })

  it('is null when the server could not say, so nobody is blocked by a failed check', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } })
    expect(await fetchMayPost()).toBe(null)
    h.rpc.mockRejectedValue(new Error('offline'))
    expect(await fetchMayPost()).toBe(null)
  })

  it('asks nothing in Playwright test mode', async () => {
    h.playwright = true
    expect(await fetchMayPost()).toBe(null)
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

describe('the invitation: at most once a week per member', () => {
  const NOW = 1_800_000_000_000

  it('is due until answered, then again a week later', () => {
    expect(critiqueInviteDue('u1', NOW)).toBe(true)
    markCritiqueInvited('u1', NOW)
    expect(critiqueInviteDue('u1', NOW + INVITE_EVERY - 1)).toBe(false)
    expect(critiqueInviteDue('u1', NOW + INVITE_EVERY)).toBe(true)
    expect(critiqueInviteDue('u2', NOW)).toBe(true)
    expect(critiqueInviteDue(null, NOW)).toBe(false)
  })

  it('is idle once answered, or once it has looked and nobody was waiting', () => {
    expect(critiqueInviteIdle('u1', NOW)).toBe(false)
    noteNothingWaiting('u1')
    expect(critiqueInviteIdle('u1', NOW)).toBe(true)
    expect(critiqueInviteIdle('u2', NOW)).toBe(false)
    markCritiqueInvited('u2', NOW)
    expect(critiqueInviteIdle('u2', NOW)).toBe(true)
  })

  it('stays off pages where a member is reading or writing', () => {
    for (const p of ['/library/read/abc/', '/library/publish/', '/forum/thread/1/', '/forum/new/', '/profile/', '/auth/callback/']) {
      expect(isBusyPath(p)).toBe(true)
    }
    for (const p of ['/', '/forum/', '/library/', '/prompts/', '/about/']) expect(isBusyPath(p)).toBe(false)
  })

  it('picks one waiting piece at random, or none', () => {
    const list = [{ title: 'a' }, { title: 'b' }, { title: 'c' }]
    expect(pickWaiting(list, () => 0)).toEqual({ title: 'a' })
    expect(pickWaiting(list, () => 0.5)).toEqual({ title: 'b' })
    expect(pickWaiting(list, () => 0.999)).toEqual({ title: 'c' })
    expect(pickWaiting([], () => 0)).toBe(null)
    expect(pickWaiting(null)).toBe(null)
  })
})
