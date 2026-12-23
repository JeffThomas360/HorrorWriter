import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const state = vi.hoisted(() => ({ client: null, playwright: false }))
const rpc = vi.fn()
vi.mock('../supabaseClient', () => ({ get supabase() { return state.client } }))
vi.mock('./testMode', () => ({ isPlaywrightTest: () => state.playwright }))

let noteStep, noteJoinStep

beforeEach(async () => {
  // What has been sent is remembered per page load, so each test is a fresh page.
  vi.resetModules()
  ;({ noteStep, noteJoinStep } = await import('./steps'))
  localStorage.clear()
  rpc.mockReset().mockResolvedValue({ data: null, error: null })
  state.client = { rpc: (...a) => rpc(...a) }
  state.playwright = false
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

// ── Members ──────────────────────────────────────────────
test('a member step sends its flow and step, and nothing else', () => {
  noteStep('u1', 'publish', 'opened')
  expect(rpc).toHaveBeenCalledWith('log_member_step', { p_flow: 'publish', p_step: 'opened' })
})

test('the same step is sent once per page, so typing does not send a call per key', () => {
  noteStep('u1', 'publish', 'started')
  noteStep('u1', 'publish', 'started')
  noteStep('u1', 'publish', 'submitted')
  expect(rpc).toHaveBeenCalledTimes(2)
})

test('a second member on the same page is counted too', () => {
  noteStep('u1', 'ticket', 'opened')
  noteStep('u2', 'ticket', 'opened')
  expect(rpc).toHaveBeenCalledTimes(2)
})

test('nobody signed in: nothing is sent', () => {
  noteStep(undefined, 'ritual', 'started')
  noteStep(null, 'ritual', 'started')
  expect(rpc).not.toHaveBeenCalled()
})

test('a step reached while signed out still counts once they sign in', () => {
  noteStep(undefined, 'ritual', 'started')
  noteStep('u1', 'ritual', 'started')
  expect(rpc).toHaveBeenCalledTimes(1)
})

// ── Joining ──────────────────────────────────────────────
test('a Join step adds to the count and carries nothing about the visitor', () => {
  noteJoinStep('opened')
  expect(rpc).toHaveBeenCalledWith('tally_step', { p_flow: 'join', p_step: 'opened' })
})

test('a Join step counts once a day in one browser, reloads included', async () => {
  vi.useFakeTimers({ now: new Date('2026-12-23T10:00:00Z'), toFake: ['Date'] })
  noteJoinStep('opened')
  vi.resetModules()
  const reloaded = await import('./steps')
  reloaded.noteJoinStep('opened')
  expect(rpc).toHaveBeenCalledTimes(1)
  reloaded.noteJoinStep('age_passed')
  expect(rpc).toHaveBeenCalledTimes(2)

  vi.setSystemTime(new Date('2026-12-24T10:00:00Z'))
  reloaded.noteJoinStep('opened')
  expect(rpc).toHaveBeenCalledTimes(3)
})

test('with storage blocked, a Join step still counts once per page', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
  noteJoinStep('opened')
  noteJoinStep('opened')
  expect(rpc).toHaveBeenCalledTimes(1)
})

test('unreadable storage is treated as nothing counted yet', () => {
  localStorage.setItem('hw:join-steps', '{not json')
  noteJoinStep('opened')
  expect(rpc).toHaveBeenCalledTimes(1)
})

// ── Never in the way ─────────────────────────────────────
test('it never throws, whatever the client does', async () => {
  rpc.mockRejectedValueOnce(new Error('network down'))
  expect(() => noteStep('u1', 'post', 'opened')).not.toThrow()
  rpc.mockImplementationOnce(() => { throw new Error('boom') })
  expect(() => noteStep('u1', 'post', 'started')).not.toThrow()
  state.client = {}
  expect(() => noteStep('u1', 'post', 'submitted')).not.toThrow()
  // An unhandled rejection here would fail the run.
  await new Promise((r) => setTimeout(r, 0))
})

test('off with no client, and in Playwright test mode', () => {
  state.client = null
  noteStep('u1', 'post', 'opened')
  noteJoinStep('opened')
  state.client = { rpc: (...a) => rpc(...a) }
  state.playwright = true
  noteStep('u1', 'post', 'opened')
  noteJoinStep('opened')
  expect(rpc).not.toHaveBeenCalled()
})

// ── The names match the database ─────────────────────────
// log_member_step() and tally_step() drop a name they don't know without a word, so a
// typo here would lose the data silently. Compare every call with known_steps().
test('every step the site sends is on the database list, and every listed step is sent', () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
  const migrations = join(root, 'supabase', 'migrations')
  const defining = readdirSync(migrations).sort()
    .map((f) => readFileSync(join(migrations, f), 'utf8'))
    .filter((sql) => /function public\.known_steps\(\)\s+returns table/.test(sql))
    .at(-1)
  const list = defining.slice(defining.search(/function public\.known_steps\(\)\s+returns table/)).split('$$')[1]
  const known = [...list.matchAll(/\(\s*'(\w+)',\s*'(\w+)',\s*\d+\)/g)].map((m) => `${m[1]}.${m[2]}`)
  expect(known.length).toBeGreaterThan(10)

  const files = readdirSync(join(root, 'src'), { recursive: true })
    .map(String).filter((f) => /\.jsx?$/.test(f) && !/\.test\.jsx?$/.test(f) && !/lib[\\/]steps\.js$/.test(f))
  const sent = new Set()
  for (const f of files) {
    const text = readFileSync(join(root, 'src', f), 'utf8')
    for (const m of text.matchAll(/noteStep\([^,()]+,\s*'(\w+)',\s*'(\w+)'\)/g)) sent.add(`${m[1]}.${m[2]}`)
    for (const m of text.matchAll(/noteJoinStep\('(\w+)'\)/g)) sent.add(`join.${m[1]}`)
    // A call written another way would slip past the two patterns above.
    const calls = (text.match(/note(?:Join)?Step\(/g) ?? []).length
    const read = (text.match(/noteStep\([^,()]+,\s*'\w+',\s*'\w+'\)|noteJoinStep\('\w+'\)/g) ?? []).length
    expect(read, `${f}: write step names as plain strings`).toBe(calls)
  }
  expect([...sent].sort()).toEqual([...known].sort())
})
