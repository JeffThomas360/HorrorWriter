import { describe, it, expect } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ART, coverPlate } from './coverArt'

describe('coverPlate', () => {
  it('gives the same story the same engraving every time', () => {
    expect(coverPlate('story-1')).toBe(coverPlate('story-1'))
  })

  it('spreads stories across the engravings', () => {
    const seen = new Set(Array.from({ length: 200 }, (_, i) => coverPlate(`story-${i}`).src))
    expect(seen.size).toBeGreaterThan(8)
  })

  it('never puts one of the page paintings on a cover, and copes with no id', () => {
    const srcs = Array.from({ length: 200 }, (_, i) => coverPlate(`s${i}`).src)
    for (const k of ['nightmare', 'isle', 'vampire']) expect(srcs).not.toContain(ART[k].src)
    expect(coverPlate(undefined).src).toMatch(/^\/art\//)
  })
})

// Honesty rule: every picture is a real, credited work.
describe('ART', () => {
  it.each(Object.entries(ART))('%s exists on disk and names its artist, year and source', (_, a) => {
    expect(existsSync(join(process.cwd(), 'public', a.src))).toBe(true)
    if (a.small) expect(existsSync(join(process.cwd(), 'public', a.small))).toBe(true)
    expect(a.artist && a.title).toBeTruthy()
    expect(a.year).toMatch(/^\d{4}$/)
    expect(a.source).toMatch(/^https:\/\//)
  })
})
