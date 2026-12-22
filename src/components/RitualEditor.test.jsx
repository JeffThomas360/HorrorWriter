import { render, screen, cleanup, act } from '@testing-library/react'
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
