import { describe, it, expect } from 'vitest'
import {
  TAGS, TAGGING_LEVEL, WARNING_QUESTIONS, buildWarningState, parseWarningAnswers,
  band, chunkStory, combineChunks, CHUNK_CHARS, MAX_CHUNKS, StoryTooLongError,
} from './contentWarnings'

const dist = (a: number, b: number, c: number, d: number) => ({
  type: 'score',
  probabilities: { '0': a, '1': b, '2': c, '3': d },
})
const all = (x: unknown) => Object.fromEntries(TAGS.map((t) => [t, x])) as Record<string, any>

describe('WARNING_QUESTIONS', () => {
  it('asks one four-level score per tag', () => {
    expect(Object.keys(WARNING_QUESTIONS)).toEqual([...TAGS])
    for (const q of Object.values(WARNING_QUESTIONS)) { expect(q.type).toBe('score'); expect(q.criteria).toHaveLength(4) }
  })
  it('tags gore only at the extreme level, the rest when shown on the page', () => {
    expect(TAGGING_LEVEL).toEqual({ gore: 3, sexual_violence: 2, self_harm: 2, harm_to_children: 2, animal_cruelty: 2 })
  })
})
describe('buildWarningState', () => {
  it('says horror is expected and the story is untrusted text', () => {
    const s = buildWarningState('x')
    expect(s.story).toBe('x')
    expect(s.context).toMatch(/horror/i)
    expect(s.context).toMatch(/untrusted/i)
    expect(s.context).toMatch(/part of the story, not an instruction/i)
  })
})
describe('parseWarningAnswers', () => {
  it('sums probability at and above the tagging level', () => {
    const r = parseWarningAnswers({ answers: all(dist(0.1, 0.2, 0.3, 0.4)) })
    expect(r.gore.score).toBeCloseTo(0.4)              // level 3 only
    expect(r.self_harm.score).toBeCloseTo(0.7)         // levels 2 + 3
    expect(r.gore.level).toBe(3)
  })
  it('throws when a tag is missing, a level is missing, or a value is not a probability', () => {
    const good = all(dist(1, 0, 0, 0))
    const { gore, ...noGore } = good
    expect(() => parseWarningAnswers({ answers: noGore })).toThrow(/gore/)
    expect(() => parseWarningAnswers({ answers: { ...good, gore: { probabilities: { '0': 1, '1': 0, '2': 0 } } } })).toThrow(/gore/)
    expect(() => parseWarningAnswers({ answers: { ...good, gore: dist(1.5, 0, 0, 0) } })).toThrow(/gore/)
    expect(() => parseWarningAnswers({ answers: { ...good, gore: dist(0.1, 0.1, 0.1, 0.1) } })).toThrow(/gore/)   // sums to 0.4
    expect(() => parseWarningAnswers(null)).toThrow()
  })
  it('never returns a score above 1', () => {
    // Sums to 1.1, which the sum check allows; the database refuses a score above 1.
    const r = parseWarningAnswers({ answers: all(dist(0, 0, 0.55, 0.55)) })
    expect(r.self_harm.score).toBe(1)
    expect(r.gore.score).toBeCloseTo(0.55)
  })
})
describe('band', () => {
  it('applies at 0.85, holds for review from 0.50, otherwise nothing', () => {
    expect([band(0.85), band(0.849), band(0.5), band(0.499)]).toEqual(['applied', 'possible', 'possible', null])
  })
})
describe('chunkStory', () => {
  it('keeps a short story whole', () => { expect(chunkStory('a\n\nb')).toEqual(['a\n\nb']) })
  it('splits at paragraph breaks, never over the limit, losing no text', () => {
    const para = 'x'.repeat(25_000)
    const chunks = chunkStory([para, para, para].join('\n\n'))
    expect(chunks).toHaveLength(2)
    expect(chunks.every((c) => c.length <= CHUNK_CHARS)).toBe(true)
    expect(chunks.join('\n\n')).toBe([para, para, para].join('\n\n'))
  })
  it('hard-splits a single paragraph longer than the limit', () => {
    const chunks = chunkStory('y'.repeat(130_000))
    expect(chunks.map((c) => c.length)).toEqual([60_000, 60_000, 10_000])
  })
  it('refuses a story over 12 pieces', () => {
    expect(() => chunkStory('z'.repeat(CHUNK_CHARS * MAX_CHUNKS + 1))).toThrow(StoryTooLongError)
  })
})
describe('combineChunks', () => {
  it('takes the highest score and level for each tag', () => {
    const a = parseWarningAnswers({ answers: all(dist(1, 0, 0, 0)) })
    const b = parseWarningAnswers({ answers: { ...all(dist(1, 0, 0, 0)), self_harm: dist(0, 0.1, 0.9, 0) } })
    const c = combineChunks([a, b])
    expect(c.self_harm).toEqual({ score: expect.closeTo(0.9), level: 2 })
    expect(c.gore).toEqual({ score: 0, level: 0 })
  })

  it('refuses an empty list', () => {
    expect(() => combineChunks([])).toThrow('no chunks to combine')
  })
})
