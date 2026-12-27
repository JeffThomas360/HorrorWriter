import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  MIN_AGE, GATE_KEY, PASSED, BLOCKED,
  meetsMinimumAge, isPlausibleYear, readGate, writeGate, markSignedIn
} from './ageGate'

const NOW = new Date(Date.UTC(2026, 8, 8)) // 2026-09-08

describe('meetsMinimumAge', () => {
  it('allows someone comfortably over the minimum', () => {
    expect(meetsMinimumAge(1990, NOW)).toBe(true)
  })

  it('makes everyone who turns 13 this year wait for January, because some of them are still 12', () => {
    expect(meetsMinimumAge(2013, NOW)).toBe(false)
    expect(meetsMinimumAge(2013, new Date(Date.UTC(2026, 11, 31, 23, 59)))).toBe(false)
    expect(meetsMinimumAge(2013, new Date(Date.UTC(2027, 0, 1)))).toBe(true)
  })

  it('allows someone who turned 13 last year', () => {
    expect(meetsMinimumAge(2012, NOW)).toBe(true)
  })

  it('blocks anyone clearly under age', () => {
    expect(meetsMinimumAge(2020, NOW)).toBe(false)
  })

  it('rejects impossible, future and malformed input', () => {
    for (const year of [2030, 1800, 0, NaN, null, undefined, '2000', 1999.5]) {
      expect(meetsMinimumAge(year, NOW)).toBe(false)
    }
  })

  it('uses a minimum age of 13', () => {
    expect(MIN_AGE).toBe(13)
  })
})

// A typing slip must not count as failing the check: a failure shuts the browser out.
describe('isPlausibleYear', () => {
  it('takes any year someone alive could be born in, under-age ones included', () => {
    for (const year of [1906, 1980, 2013, 2026]) expect(isPlausibleYear(year, NOW)).toBe(true)
  })

  it('refuses the future, the distant past and anything half typed', () => {
    for (const year of [2027, 1905, 1089, 198, 0, NaN]) expect(isPlausibleYear(year, NOW)).toBe(false)
  })
})

describe('gate storage', () => {
  beforeEach(() => { try { window.localStorage.clear() } catch { /* noop */ } })

  it('round-trips a verdict', () => {
    expect(readGate()).toBeNull()
    writeGate(PASSED)
    expect(readGate()).toBe(PASSED)
    writeGate(BLOCKED)
    expect(readGate()).toBe(BLOCKED)
  })

  // The check only knows the year, so the year someone turns 13 they are told to come back
  // in January. The block has to be gone by then.
  it('forgets a failed check at New Year, and never keeps the birth year', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(NOW)
      writeGate(BLOCKED)
      expect(window.localStorage.getItem(GATE_KEY)).toBe('blocked:2026') // the year of the check
      vi.setSystemTime(Date.UTC(2026, 11, 31, 23, 59))
      expect(readGate()).toBe(BLOCKED)
      vi.setSystemTime(Date.UTC(2027, 0, 1))
      expect(readGate()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('still honours a block saved before blocks had a year', () => {
    window.localStorage.setItem(GATE_KEY, BLOCKED)
    expect(readGate()).toBe(BLOCKED)
  })

  it('ignores unrecognised stored values', () => {
    window.localStorage.setItem(GATE_KEY, 'maybe')
    expect(readGate()).toBeNull()
  })

  it('never throws when storage is unavailable', () => {
    const spy = vi.spyOn(window.localStorage.__proto__, 'getItem')
      .mockImplementation(() => { throw new Error('denied') })
    expect(readGate()).toBeNull()
    spy.mockRestore()

    const setSpy = vi.spyOn(window.localStorage.__proto__, 'setItem')
      .mockImplementation(() => { throw new Error('denied') })
    expect(() => writeGate(PASSED)).not.toThrow()
    setSpy.mockRestore()
  })
})

describe('markSignedIn', () => {
  beforeEach(() => localStorage.clear())

  // Signing in to an existing account proves the gate was passed when that
  // account was created (or predates the gate), so the browser stops asking.
  it('marks a browser with no verdict as passed', () => {
    markSignedIn()
    expect(readGate()).toBe(PASSED)
  })

  // A browser that failed the gate stays failed, whoever signs in on it.
  it('never overrides a failed gate', () => {
    writeGate(BLOCKED)
    markSignedIn()
    expect(readGate()).toBe(BLOCKED)
  })
})
