import { getMarkRange } from '@tiptap/react'
import { TextSelection } from '@tiptap/pm/state'

/**
 * Editing marks for a line quoted in a critique: Cut (strike), Add (underline), Highlight.
 * They change how the author's words look, never the words: no button here deletes any.
 * Stored as ~~, <u> and <mark>, and coloured by .quote-marks in global.css.
 */
const LETTER = /[\p{L}\p{N}’'-]/u

/** What Cut and Highlight act on: the selection, or the word (or whole mark) the caret is in. */
function target({ selection, doc }, type) {
  const { empty, $from } = selection
  if (!empty) {
    const text = doc.textBetween(selection.from, selection.to, '\n', '\n')
    return { from: selection.from + text.length - text.trimStart().length, to: selection.to - (text.length - text.trimEnd().length) }
  }
  const marked = getMarkRange($from, type)
  if (marked) return marked
  const text = $from.parent.textBetween(0, $from.parent.content.size, '\n', '\n')
  let a = $from.parentOffset
  let b = a
  while (a > 0 && LETTER.test(text[a - 1])) a--
  while (b < text.length && LETTER.test(text[b])) b++
  return { from: $from.start() + a, to: $from.start() + b }
}

function hasThroughout(doc, from, to, type) {
  let all = true
  doc.nodesBetween(from, to, (node) => { if (node.isText && !type.isInSet(node.marks)) all = false })
  return all
}

/** Cut or highlight, and the same button again to take it off. */
export const toggleQuoteMark = (name) => ({ tr, state }) => {
  const type = state.schema.marks[name]
  const { from, to } = target(state, type)
  if (from >= to) return false
  if (hasThroughout(tr.doc, from, to, type)) tr.removeMark(from, to, type)
  else tr.addMark(from, to, type.create())
  // Selected words would be replaced by the next key; carry on after them instead.
  tr.setSelection(TextSelection.create(tr.doc, to)).setStoredMarks([])
  return true
}

/** What is typed next is the critic's own. After a cut it starts just past it, with a space. */
export const startAdding = ({ tr, state }) => {
  const { underline, strike } = state.schema.marks
  const { from, to, empty, $to } = state.selection
  if (!empty && hasThroughout(tr.doc, from, to, underline)) { tr.removeMark(from, to, underline); return true }
  const current = state.storedMarks || $to.marks()
  if (empty && underline.isInSet(current)) { tr.setStoredMarks([]); return true }
  let at = getMarkRange($to, strike)?.to ?? to
  const before = tr.doc.resolve(at).nodeBefore
  if (before?.isText && strike.isInSet(before.marks)) { tr.insert(at, state.schema.text(' ')); at += 1 }
  tr.setSelection(TextSelection.create(tr.doc, at)).setStoredMarks([underline.create()])
  return true
}
