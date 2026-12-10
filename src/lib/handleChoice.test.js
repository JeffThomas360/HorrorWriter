import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  updateProfile: vi.fn(),
  playwright: false,
}))

vi.mock('../supabaseClient', () => ({ supabase: { rpc: (...a) => h.rpc(...a) } }))
vi.mock('./testMode', () => ({ isPlaywrightTest: () => h.playwright }))
vi.mock('./profile', () => ({ updateProfile: (...a) => h.updateProfile(...a) }))

const {
  HANDLE_RE, isPlaceholderHandle, tidyHandle,
  handleSettledFor, settleHandle, fetchHandleNeeded, chooseHandle, keepHandle,
} = await import('./handleChoice')

beforeEach(() => {
  h.rpc.mockReset()
  h.updateProfile.mockReset().mockResolvedValue({})
  h.playwright = false
  localStorage.clear()
})

describe('handle rules', () => {
  it('accepts 3 to 30 lower-case letters, numbers, dots, hyphens and underscores', () => {
    for (const ok of ['abc', 'night.owl', 'a_b-c', 'x'.repeat(30)]) expect(HANDLE_RE.test(ok)).toBe(true)
    for (const bad of ['ab', 'Night', 'has space', 'x'.repeat(31), 'emoji🙂', '@abc']) expect(HANDLE_RE.test(bad)).toBe(false)
  })

  it('tidies what is typed: lower case, no spaces, no leading @', () => {
    expect(tidyHandle('  @Night Owl ')).toBe('nightowl')
    expect(tidyHandle(null)).toBe('')
  })

  it('knows the placeholder a new member starts with', () => {
    expect(isPlaceholderHandle('writer-1a2b3c4d')).toBe(true)
    expect(isPlaceholderHandle('writer-jane')).toBe(false)
    expect(isPlaceholderHandle('jane.doe-3fa1')).toBe(false)
    expect(isPlaceholderHandle(null)).toBe(false)
  })
})

describe('remembering that a member has chosen', () => {
  it('is per member, in this browser', () => {
    expect(handleSettledFor('u1')).toBe(false)
    settleHandle('u1')
    expect(handleSettledFor('u1')).toBe(true)
    expect(handleSettledFor('u2')).toBe(false)
    expect(handleSettledFor(null)).toBe(false)
  })
})

describe('fetchHandleNeeded', () => {
  it('is true only when the server says so', async () => {
    h.rpc.mockResolvedValue({ data: true, error: null })
    expect(await fetchHandleNeeded()).toBe(true)
    expect(h.rpc).toHaveBeenCalledWith('handle_needs_choosing')
    h.rpc.mockResolvedValue({ data: false, error: null })
    expect(await fetchHandleNeeded()).toBe(false)
  })

  it('is null when the server could not say, which is neither yes nor no', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: 'function not found' } })
    expect(await fetchHandleNeeded()).toBe(null)
    h.rpc.mockResolvedValue({ data: null, error: null })
    expect(await fetchHandleNeeded()).toBe(null)
    h.rpc.mockRejectedValue(new Error('offline'))
    expect(await fetchHandleNeeded()).toBe(null)
  })

  it('asks nothing in Playwright test mode', async () => {
    h.playwright = true
    expect(await fetchHandleNeeded()).toBe(null)
    expect(h.rpc).not.toHaveBeenCalled()
  })
})

describe('saving the choice', () => {
  it('chooseHandle saves the handle and marks it chosen', async () => {
    await chooseHandle({ userId: 'u1', handle: 'nightowl' })
    expect(h.updateProfile).toHaveBeenCalledWith('u1', { handle: 'nightowl', handle_chosen: true })
  })

  it('chooseHandle sets the display name only when given one', async () => {
    await chooseHandle({ userId: 'u1', handle: 'nightowl', displayName: 'nightowl' })
    expect(h.updateProfile).toHaveBeenCalledWith('u1', { handle: 'nightowl', handle_chosen: true, display_name: 'nightowl' })
  })

  it('keepHandle changes nothing but the flag', async () => {
    await keepHandle('u1')
    expect(h.updateProfile).toHaveBeenCalledWith('u1', { handle_chosen: true })
  })
})
