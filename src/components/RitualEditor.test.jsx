import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
import { test, expect, vi, afterEach } from 'vitest'
import RitualEditor from './RitualEditor'

afterEach(cleanup)

// The box around this editor treats onChange as the writer typing: it saves a draft on the
// device and notes that writing began. The editor must not call it just for being opened.
test.each([
  ['an empty box', ''],
  ['a saved draft', 'One.\n\nTwo *em* there.'],
  ['a draft the editor words differently', 'A\n\n* * *\n\nB'],
])('opening %s reports no change', async (_, value) => {
  const onChange = vi.fn()
  render(<RitualEditor id="ritual-text" value={value} onChange={onChange} placeholder="Begin" />)
  const box = await screen.findByRole('textbox')
  await act(() => new Promise((r) => setTimeout(r, 50)))
  expect(box).toHaveAttribute('contenteditable', 'true')
  expect(onChange).not.toHaveBeenCalled()
})

test('a disabled box cannot be typed in', async () => {
  render(<RitualEditor id="ritual-text" value="" onChange={() => {}} placeholder="Begin" disabled />)
  expect(await screen.findByRole('textbox')).toHaveAttribute('contenteditable', 'false')
})

// Undo steps back through the writer's own changes. A saved draft arriving in an empty box
// is not one of them; dictated text added to what is there is.
const undo = (box) => fireEvent.keyDown(box, { key: 'z', code: 'KeyZ', keyCode: 90, ctrlKey: true })
const editorWith = async (first, then) => {
  const onChange = vi.fn()
  const box = (value) => <RitualEditor id="ritual-text" value={value} onChange={onChange} placeholder="Begin" />
  const { rerender } = render(box(first))
  const el = await screen.findByRole('textbox')
  rerender(box(then))
  expect(el.textContent).toBe(then.replace(/\n+/g, ''))
  return el
}

test('undo does not blank a draft that has just loaded', async () => {
  const el = await editorWith('', 'The walls breathe.')
  undo(el)
  expect(el).toHaveTextContent('The walls breathe.')
})

test('undo takes back dictated text', async () => {
  const el = await editorWith('The walls breathe.', 'The walls breathe.\n\nThey count.')
  undo(el)
  expect(el.textContent).toBe('The walls breathe.')
})
