import { useState } from 'react'
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react'
import { test, expect, vi, afterEach, beforeEach } from 'vitest'

let arrive
let fail
beforeEach(() => {
  vi.resetModules()
  vi.doMock('./TextEditor', () => new Promise((resolve, reject) => {
    arrive = () => resolve({ default: ({ value, takeFocus }) => <div role="textbox" data-focus={String(takeFocus)}>{value}</div> })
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

test('what is typed before the editor arrives is kept, and so is the caret', async () => {
  const box = await open()
  expect(box.tagName).toBe('TEXTAREA')
  box.focus()
  fireEvent.change(box, { target: { value: 'The door' } })
  await act(async () => arrive())
  await waitFor(() => expect(screen.getByRole('textbox').tagName).toBe('DIV'))
  expect(screen.getByRole('textbox')).toHaveTextContent('The door')
  expect(screen.getByRole('textbox').dataset.focus).toBe('true')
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
