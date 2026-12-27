import { test, expect } from 'vitest'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { editorSchema } from './editorExtensions'
import { docToMarkdown, markdownToDoc } from './editorMarkdown'
import { startAdding, toggleQuoteMark } from './quoteMarks'

const schema = editorSchema('comment')
const BUTTONS = [toggleQuoteMark('strike'), toggleQuoteMark('highlight'), startAdding]

test('no run of presses loses the author’s words, and what is posted reopens the same', () => {
  let n = 7
  const upTo = (max) => { n = (n * 48271) % 2147483647; return n % (max + 1) }
  const quote = 'Before.\n\n> The *very* old door opened slowly, “and the hinges wept.”\n>\n> She said, “It’s well-oiled.”\n\nAfter.'
  for (let round = 0; round < 60; round++) {
    let state = EditorState.create({ schema, doc: markdownToDoc(quote, schema) })
    const words = state.doc.textContent.replace(/\s/g, '')
    for (let press = 0; press < 8; press++) {
      const { size } = state.doc.content
      const at = upTo(size)
      const to = upTo(1) ? at : upTo(size)
      state = state.apply(state.tr.setSelection(TextSelection.between(state.doc.resolve(at), state.doc.resolve(to))))
      const { tr } = state
      if (BUTTONS[upTo(2)]({ tr, state })) state = state.apply(tr)
    }
    const posted = docToMarkdown(state.doc)
    expect(state.doc.textContent.replace(/\s/g, ''), posted).toBe(words)
    expect(docToMarkdown(markdownToDoc(posted, schema))).toBe(posted)
  }
})
