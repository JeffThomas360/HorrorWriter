/** Puts a quote after what is already written. */
export const addQuote = (text, quote) => [text.trim(), quote].filter(Boolean).join('\n\n')

/**
 * Goes to a writing box and puts the caret after its text. `id` is the box's own. It may not
 * be drawn yet: leaving Focus mode draws the page again, so wait for it, about a second.
 */
export function goToBox(id, tries = 60) {
  const box = document.getElementById(id)
  if (!box) {
    if (tries > 0) requestAnimationFrame(() => goToBox(id, tries - 1))
    return
  }
  box.scrollIntoView({ block: 'center' })
  box.focus({ preventScroll: true })
  if (box.setSelectionRange) {
    box.setSelectionRange(box.value.length, box.value.length)
    return
  }
  const selection = document.getSelection()
  selection.selectAllChildren(box)
  selection.collapseToEnd()
  // A long critique scrolls inside its box.
  box.parentElement.scrollTop = box.parentElement.scrollHeight
}
