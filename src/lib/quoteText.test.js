import { expect, test } from 'vitest'
import { quoteOf } from './quoteText'
import { editorSchema } from './editorExtensions'
import { docToMarkdown, markdownToDoc } from './editorMarkdown'

const quote = (html) => quoteOf(document.createRange().createContextualFragment(html))

test.each([
  ['a line', '<p>She did not go in.</p>', '> She did not go in.'],
  ['part of a line', 'did not go', '> did not go'],
  ['bold and italics', '<p>The <strong>old</strong> door, <em>slowly</em></p>', '> The **old** door, *slowly*'],
  ['two paragraphs', '<p>One.</p>\n<p>Two.</p>', '> One.\n>\n> Two.'],
  ['the empty start of the next paragraph, which a triple click takes too', '<p>One.</p><p></p>', '> One.'],
  ['a line break', '<p>One<br>two</p>', '> One\n> two'],
  ['a scene break between paragraphs', '<p>One.</p><hr><p>Two.</p>', '> One.\n>\n> Two.'],
  ['a chapter heading', '<h2>The Cellar</h2><p>Down.</p>', '> The Cellar\n>\n> Down.'],
  ['a quote in the story', '<blockquote><p>Come home.</p></blockquote><p>She read it twice.</p>', '> > Come home.\n>\n> She read it twice.'],
  // In a critique's quote these three are the critic's marks.
  ['a strike, an underline and a highlight', '<p><del>One</del> <u>two</u> <mark>three</mark></p>', '> One two three'],
  ['a link', '<p>The <a href="https://example.com/">door</a></p>', '> The door'],
  ['words that look like Markdown', '<p># *Not* a heading</p>', '> \\# \\*Not\\* a heading'],
  ['nothing to read', '<p> </p><hr>', ''],
])('%s', (_, html, markdown) => {
  expect(quote(html)).toBe(markdown)
  // The critique box opens it, and writes it back the same.
  if (markdown) expect(docToMarkdown(markdownToDoc(markdown, editorSchema('comment')))).toBe(markdown)
})
