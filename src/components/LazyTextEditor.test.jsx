import { useEffect, useState } from 'react'
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react'
import { test, expect, vi, afterEach, beforeEach } from 'vitest'

let arrive
let fail
let ready
// Stands in for the editor, which says when it can be written in.
function Editor({ value, onReady }) {
  const [box, setBox] = useState(null)
  useEffect(() => { ready = () => onReady(() => box.focus()) })
  return <div role="textbox" tabIndex={0} ref={setBox}>{value}</div>
}
beforeEach(() => {
  vi.resetModules()
  vi.doMock('./TextEditor', () => new Promise((resolve, reject) => {
    arrive = () => resolve({ default: Editor })
    fail = () => reject(new Error('offline'))
  }))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

async function open() {
  const { default: LazyTextEditor } = await import('./LazyTextEditor')
  function Page() {
    const [value, setValue] = useState('')
    return <LazyTextEditor value={value} onChange={setValue} placeholder="Begin" />
  }
  render(<Page />)
  await waitFor(() => expect(arrive).toBeTypeOf('function'))
  return screen.getByRole('textbox')
}

const arrived = async () => {
  ready = undefined
  await act(async () => arrive())
  await waitFor(() => expect(ready).toBeTypeOf('function'))
}
const type = (box, value, caret = value.length) => {
  fireEvent.change(box, { target: { value } })
  box.setSelectionRange(caret, caret)
}

test('typing goes on in the editor, with no moment when it has nowhere to go', async () => {
  const box = await open()
  expect(box.tagName).toBe('TEXTAREA')
  box.focus()
  type(box, 'The door')
  await arrived()
  // Fetched, but not ready to be written in.
  type(box, 'The door opened')
  expect(document.activeElement).toBe(box)

  let lost = false
  box.addEventListener('blur', (e) => { lost = !e.relatedTarget })
  act(() => ready())
  const editor = screen.getByRole('textbox')
  expect(editor.tagName).toBe('DIV')
  expect(editor).toHaveTextContent('The door opened')
  expect(document.activeElement).toBe(editor)
  expect(lost).toBe(false)
})

test('someone who is not writing is not taken to the box', async () => {
  await open()
  await arrived()
  act(() => ready())
  expect(screen.getByRole('textbox').tagName).toBe('DIV')
  expect(document.activeElement).toBe(document.body)
})

test('the editor waits while the middle of a draft is being changed', async () => {
  const box = await open()
  box.focus()
  type(box, 'The door', 3)
  await arrived()
  act(() => ready())
  expect(document.activeElement).toBe(box)
  act(() => box.blur())
  expect(screen.getByRole('textbox')).toBe(box)
  await waitFor(() => expect(screen.getByRole('textbox').tagName).toBe('DIV'))
  expect(document.activeElement).toBe(document.body)
})

test('the editor waits for the end of a word on a phone keyboard', async () => {
  const box = await open()
  box.focus()
  fireEvent.compositionStart(box)
  type(box, 'Th')
  await arrived()
  act(() => ready())
  expect(document.activeElement).toBe(box)
  type(box, 'The')
  fireEvent.compositionEnd(box)
  await waitFor(() => expect(screen.getByRole('textbox').tagName).toBe('DIV'))
  expect(screen.getByRole('textbox')).toHaveTextContent('The')
  expect(document.activeElement).toBe(screen.getByRole('textbox'))
})

test('if the editor never arrives, the plain box goes on working', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const box = await open()
  await act(async () => fail())
  fireEvent.change(box, { target: { value: 'Still here' } })
  expect(screen.getByRole('textbox')).toHaveValue('Still here')
})

test('nothing is fetched until the box is nearly on screen', async () => {
  arrive = undefined
  let seen
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback) { seen = callback }
    observe() {}
    disconnect() {}
  })
  const { default: LazyTextEditor } = await import('./LazyTextEditor')
  render(<LazyTextEditor value="" onChange={() => {}} placeholder="Begin" />)
  await act(() => new Promise((r) => setTimeout(r, 20)))
  expect(arrive).toBeUndefined()
  act(() => seen([{ isIntersecting: true }]))
  await waitFor(() => expect(arrive).toBeTypeOf('function'))
})
