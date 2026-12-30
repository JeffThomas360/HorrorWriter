import { describe, it, expect } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ART, coverPlate, shelfPlates } from './coverArt'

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

describe('shelfPlates', () => {
  const shelf = (n) => Array.from({ length: n }, (_, i) => ({ id: `story-${i}` }))

  // Regression: on 2026-12-26 the three newest Library books all drew the same engraving.
  it('gives three books that share an engraving three different ones', () => {
    const twins = ['96e7366f-96f8-4bfc-83f8-22ae8dbfbb9b', '76c75a87-895e-4386-95e8-9bd2f9a03879', '77627d20-6e91-48f2-8593-c7d55b36ebdf']
    expect(new Set(twins.map((id) => coverPlate(id).src)).size).toBe(1)
    const plates = shelfPlates(twins.map((id) => ({ id })))
    expect(new Set(plates.map((a) => a.src)).size).toBe(3)
    expect(plates[0]).toBe(coverPlate(twins[0]))
  })

  it('never repeats an engraving within four books, so none matches the book beside or above it', () => {
    const srcs = shelfPlates(shelf(300)).map((a) => a.src)
    srcs.forEach((src, i) => expect(srcs.slice(Math.max(0, i - 4), i)).not.toContain(src))
  })

  it('leaves most books the engraving their own page shows', () => {
    const books = shelf(300)
    const kept = shelfPlates(books).filter((a, i) => a === coverPlate(books[i].id))
    expect(kept.length).toBeGreaterThan(225)
  })

  it('is the same every time, uses no page painting, and copes with an empty shelf or a missing id', () => {
    expect(shelfPlates(shelf(40))).toEqual(shelfPlates(shelf(40)))
    const srcs = shelfPlates(shelf(300)).map((a) => a.src)
    for (const k of ['nightmare', 'isle', 'vampire']) expect(srcs).not.toContain(ART[k].src)
    expect(shelfPlates([])).toEqual([])
    expect(shelfPlates([{}, undefined, {}]).every((a) => /^\/art\//.test(a.src))).toBe(true)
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
