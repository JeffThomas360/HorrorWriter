/**
 * The first-critique rules, as words. No imports, so any module may use it.
 * The rules themselves are enforced in the database (migration 20261211000000).
 */

export const CRITIQUE_MIN_WORDS = 25

/** Shown where a member is about to publish and may not yet. */
export const CRITIQUE_FIRST_TEXT =
  'Before you publish another piece, read one story and tell its writer what you thought. Then the floor is yours.'

export const CRITIQUE_TOO_SHORT_TEXT =
  `A critique needs at least ${CRITIQUE_MIN_WORDS} words. Say a little more about what worked and what didn’t.`

export const CRITIQUE_FILLER_TEXT =
  'That reads like filler. Tell the writer, in your own words, what worked and what didn’t.'

/** The plain-words message for a first-critique refusal, or null for any other error. */
export function firstCritiqueErrorText(error) {
  if (error?.code === 'HW040') return CRITIQUE_FIRST_TEXT
  if (error?.code === 'HW041') return CRITIQUE_TOO_SHORT_TEXT
  if (error?.code === 'HW042') return CRITIQUE_FILLER_TEXT
  return null
}
