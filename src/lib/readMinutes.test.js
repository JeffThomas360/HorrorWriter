import { describe, it, expect } from 'vitest'
import { readMinutes } from './readMinutes'

describe('readMinutes', () => {
  it('rounds to whole minutes at ~230 wpm, minimum 1', () => {
    expect(readMinutes('word '.repeat(460))).toBe(2)
    expect(readMinutes('one two')).toBe(1)
  })

  it('is null without text, so the card shows no invented number', () => {
    expect(readMinutes('')).toBeNull()
    expect(readMinutes(null)).toBeNull()
  })
})
