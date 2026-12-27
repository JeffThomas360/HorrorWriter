import { Fragment, Slice } from '@tiptap/pm/model'

/**
 * Plain text (a paste, a .txt file) is read as Markdown, so *this* is italic and * * * is a
 * scene break. Three things in ordinary prose would be misread, and are settled here: an
 * indented first line is not code; a row of dashes under a paragraph does not make that
 * paragraph a heading; and in fiction "- " opens speech and "1984. " opens a sentence.
 */
export function tidyPlainText(text, kind) {
  const tidy = text
    .replace(/\r\n?/g, '\n')
    .replace(/\n(?=[ \t]*(?:-{3,}|={3,})[ \t]*(?:\n|$))/g, '\n\n')
  if (kind === 'comment') return tidy.replace(/^[ \t\u3000]+(?![\s]|[-*+]\s|\d+[.)]\s)/gm, '')
  return tidy
    .replace(/^[ \t\u3000]+/gm, '')
    .replace(/^([-+])(?=\s)/gm, '\\$1')
    .replace(/^(\d{1,9})([.)])(?=\s)/gm, '$1\\$2')
}

const isParagraph = (node) => node?.type.name === 'paragraph'

/** Blocks ready to drop in at the caret: a paragraph at either end joins the text around it. */
export const sliceOf = (content) => new Slice(content, isParagraph(content.firstChild) ? 1 : 0, isParagraph(content.lastChild) ? 1 : 0)

/** Word and Google Docs send an empty paragraph for every blank line. The site has its own spacing. */
export function dropBlankParagraphs(slice) {
  const kept = []
  slice.content.forEach((node) => { if (!isParagraph(node) || node.textContent.trim()) kept.push(node) })
  if (!kept.length || kept.length === slice.content.childCount) return slice
  return sliceOf(Fragment.from(kept))
}
