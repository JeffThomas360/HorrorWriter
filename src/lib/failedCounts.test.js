import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createClient } from '@supabase/supabase-js'

// A failed request must never come back as a number. These run the real Supabase
// client over a faked network, because how it reports a failure is the trap: a HEAD
// count has no response body, so a 502 gives an error with an empty message, and a
// 404 gives error: null and count: null, which looks like success.

// Each rule is [matches(url), respond()]; the first match wins, otherwise the request succeeds.
let rules = []
const ok = (method, n = 0) => new Response(method === 'HEAD' ? null : '[]', {
  status: 200, headers: { 'content-range': `*/${n}`, 'content-type': 'application/json' },
})
const fakeFetch = vi.fn(async (url, init) => {
  const rule = rules.find(([matches]) => matches(decodeURIComponent(String(url))))
  return rule ? rule[1](init.method) : ok(init.method)
})

const badGateway = (method) => new Response(method === 'HEAD' ? null : '<html>502 Bad Gateway</html>', { status: 502 })
const emptyNotFound = () => new Response(null, { status: 404 })
const dropped = () => { throw new TypeError('Failed to fetch') }
const FAILURES = [['a 502', badGateway], ['a 404 with no body', emptyNotFound], ['a dropped connection', dropped]]

vi.mock('../supabaseClient', () => ({
  supabase: createClient('http://supabase.test', 'anon-key', {
    global: { fetch: (...a) => fakeFetch(...a) },
    auth: { persistSession: false, autoRefreshToken: false },
  }),
}))

const { fetchOverviewCounts, fetchSiteStats, fetchUserCaseFile, fetchActiveSanctions, fetchRecentModActions, searchUsers } =
  await import('./modActions')
const { fetchPulse } = await import('./pulse')
const { countFutureScheduled } = await import('./ritualAdmin')

const has = (...parts) => (url) => parts.every((p) => url.includes(p))
const reports = has('/reports?', 'target_type=not.in')
const appeals = has('/reports?', 'target_type=eq.appeal')
const storms = has('/storm_alerts?')
const sanctions = has('/rpc/mod_active_sanctions')
const rowsOf = (n) => () => new Response(JSON.stringify(Array.from({ length: n }, (_, id) => ({ id }))), { status: 200 })

beforeEach(() => { rules = [] })

describe('fetchOverviewCounts', () => {
  it('reports a real zero as 0', async () => {
    expect(await fetchOverviewCounts()).toEqual({ openReports: 0, openAppeals: 0, pendingStorms: 0, activeSanctions: 0 })
  })

  describe.each(FAILURES)('after %s', (_, fail) => {
    it.each([
      ['openReports', reports],
      ['openAppeals', appeals],
      ['pendingStorms', storms],
      ['activeSanctions', sanctions],
    ])('%s is null and the other three keep their numbers', async (key, matches) => {
      rules = [
        [matches, fail],
        [reports, () => ok('HEAD', 4)], [appeals, () => ok('HEAD', 3)], [storms, () => ok('HEAD', 2)], [sanctions, rowsOf(1)],
      ]
      expect(await fetchOverviewCounts()).toEqual({ openReports: 4, openAppeals: 3, pendingStorms: 2, activeSanctions: 1, [key]: null })
    })
  })
})

describe('fetchSiteStats', () => {
  it('reports a real zero as 0', async () => {
    expect(await fetchSiteStats()).toEqual({
      totalUsers: 0, liveStories: 0, liveThreads: 0, liveCritiques: 0, reportsHandled: 0, activeSanctions: 0,
    })
  })

  it.each(FAILURES)('throws after %s', async (_, fail) => {
    rules = [[has('/threads?'), fail]]
    await expect(fetchSiteStats()).rejects.toBeTruthy()
  })
})

describe('fetchUserCaseFile', () => {
  const LISTS = [
    ['reportsAgainst', has('/reports?', 'target_id=eq.u1')],
    ['reportsFiled', has('/reports?', 'reporter_id=eq.u1')],
    ['notes', has('/mod_notes?')],
    ['actionsAgainst', has('/mod_actions?')],
  ]
  const empty = { reportsAgainst: [], reportsFiled: [], notes: [], actionsAgainst: [] }

  it('reports lists that are really empty as empty', async () => {
    expect(await fetchUserCaseFile('u1', { includeAudit: true })).toEqual(empty)
  })

  it.each(LISTS)('%s is null when its request fails, and the others still load', async (key, matches) => {
    rules = [[matches, badGateway]]
    expect(await fetchUserCaseFile('u1', { includeAudit: true })).toEqual({ ...empty, [key]: null })
  })
})

// These three feed a "nobody / nothing yet" line, so an unread list must not arrive as [].
describe.each([
  ['fetchActiveSanctions', () => fetchActiveSanctions(), sanctions],
  ['fetchRecentModActions', () => fetchRecentModActions(), has('/mod_actions?')],
  ['searchUsers', () => searchUsers('spooky'), has('/profiles?')],
])('%s', (_name, run, matches) => {
  it('reports a list that is really empty as empty', async () => {
    expect(await run()).toEqual([])
  })

  it.each(FAILURES)('throws after %s', async (_, fail) => {
    rules = [[matches, fail]]
    await expect(run()).rejects.toBeTruthy()
  })
})

describe('fetchPulse', () => {
  it('reads empty tables as real zeros', async () => {
    const pulse = await fetchPulse()
    expect(pulse.newMembers).toEqual({ this: 0, last: 0 })
    expect(pulse.waitingTickets).toEqual([])
  })

  it.each(FAILURES)('throws after %s', async (_, fail) => {
    rules = [[has('/tickets?'), fail]]
    await expect(fetchPulse()).rejects.toBeTruthy()
  })
})

describe('countFutureScheduled', () => {
  it('reports a real zero as 0', async () => {
    expect(await countFutureScheduled()).toBe(0)
  })

  it.each(FAILURES)('throws after %s', async (_, fail) => {
    rules = [[has('/ritual_prompts?'), fail]]
    await expect(countFutureScheduled()).rejects.toBeTruthy()
  })
})
