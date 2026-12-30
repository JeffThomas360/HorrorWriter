import { DOMParser } from '@tiptap/pm/model'
import { editorSchema } from './editorExtensions'
import { docToMarkdown } from './editorMarkdown'

/**
 * A copied piece of a page as a Markdown quote. Read as a Ritual entry is, which keeps
 * paragraphs, bold and italics and no more: in a critique's quote, a strike, an underline
 * or a highlight is the critic's own mark (see quoteMarks.js), never the author's.
 *
 * Brings the editor's code with it, so load it when a quote is made, not with the page.
 */
export function quoteOf(words) {
  const schema = editorSchema('ritual')
  const root = document.createElement('div')
  root.append(words)
  const blocks = []
  DOMParser.fromSchema(schema).parse(root).forEach((node) => {
    if (node.textContent.trim()) blocks.push(node)
  })
  return blocks.length ? docToMarkdown(schema.node('doc', null, schema.node('blockquote', null, blocks))) : ''
}
