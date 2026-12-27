import { describe, it, expect } from 'vitest'
import { tidyPlainText } from './pastedText'

describe('tidyPlainText', () => {
  it('does not take an indented first line for code', () => {
    expect(tidyPlainText('\tShe ran.\r\n    He did not.\n\u3000Nor I.', 'story')).toBe('She ran.\nHe did not.\nNor I.')
  })

  it('does not take the paragraph above a row of dashes for a heading', () => {
    expect(tidyPlainText('She ran.\n---\nHe did not.', 'story')).toBe('She ran.\n\n---\nHe did not.')
  })

  it('takes a dash or a number for a list in a critique, never in fiction', () => {
    const text = '- Stop!\n1984. It was cold.\n* * *\n*Then* she ran.'
    expect(tidyPlainText(text, 'story')).toBe('\\- Stop!\n1984\\. It was cold.\n* * *\n*Then* she ran.')
    expect(tidyPlainText('- One\n  - Two\n1. Three', 'comment')).toBe('- One\n  - Two\n1. Three')
  })
})
