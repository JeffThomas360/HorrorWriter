import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import ReactMarkdown from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkUnderlineHighlight from './remarkUnderlineHighlight'
import StoryMarkdown from '../components/StoryMarkdown'

const html = (element) => render(element).container.innerHTML.replace(/\s*\n\s*/g, '')
const forum = (content) =>
  html(<ReactMarkdown remarkPlugins={[remarkUnderlineHighlight, remarkBreaks]}>{content}</ReactMarkdown>)

describe('remarkUnderlineHighlight', () => {
  // StoryMarkdown is what the editor's Preview shows.
  it.each([
    ['underline', 'It was <u>under</u> the bed.'],
    ['highlight', 'It was <mark>under</mark> the bed.'],
    ['one inside the other', 'It was <mark><u>under</u></mark> the bed.'],
    ['a tag inside bold', 'It was **<u>under</u>** the bed.'],
    ['a line break between the tags', 'It <u>was\nunder</u> the bed.'],
    ['a list', '- <u>one</u>\n- two'],
    ['a quote', '> It was <u>under</u> the bed.'],
    ['a link', '[<u>here</u>](https://horrorwriter.org)'],
    ['no tags', 'It was *under* the bed.'],
  ])('matches the Preview for %s', (_, content) => {
    expect(forum(content)).toBe(html(<StoryMarkdown content={content} />))
  })

  it('carries on across paragraphs and stops at the closing tag', () => {
    expect(forum('One <u>two\n\nthree</u> four')).toBe('<p>One <u>two</u></p><p><u>three</u> four</p>')
  })

  it('leaves every other tag as visible text', () => {
    const content = '<scream> <script>alert(1)</script> <img src=x onerror=alert(1)> <u onclick="alert(1)">x</u>'
    const { container } = render(<ReactMarkdown remarkPlugins={[remarkUnderlineHighlight]}>{content}</ReactMarkdown>)
    expect(container.querySelector('script, img, u, scream')).toBeNull()
    expect(container.textContent).toContain('<scream>')
  })
})
