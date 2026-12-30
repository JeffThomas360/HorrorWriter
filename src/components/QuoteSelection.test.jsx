import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import QuoteSelection from './QuoteSelection'

// What a reader sees and presses is in tests/quote-in-critique.spec.js. This is the logic:
// when the button is offered, and what is handed over.

// jsdom has no layout, and says so by not having this at all.
beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); Range.prototype.getClientRects = () => [] })
afterEach(() => { cleanup(); getSelection().removeAllRanges(); vi.useRealTimers(); vi.restoreAllMocks() })

const show = (props) => {
  const onQuote = vi.fn()
  const page = (over) => (
    <>
      <p>Before.</p>
      <QuoteSelection enabled onQuote={onQuote} onGoTo={() => {}} {...props} {...over}>
        <div><p>The <em>old door</em> opened.</p><p>She ran.</p><p>…</p></div>
      </QuoteSelection>
      <p>After.</p>
    </>
  )
  const { rerender } = render(page())
  return { onQuote, change: (over) => rerender(page(over)) }
}
const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const select = async (from, to = from, start = 0, end = to.childNodes.length) => {
  getSelection().setBaseAndExtent(from, start, to, end)
  fireEvent(document, new Event('selectionchange'))
  await wait(250)
}
const offer = () => screen.queryByRole('button', { name: 'Quote in critique' })
const press = async () => {
  fireEvent.click(offer())
  await vi.waitFor(() => expect(screen.getByText('Added')).toBeInTheDocument())
}

test('selected words are handed over as a quote, and the reader can go to them', async () => {
  const onGoTo = vi.fn()
  const { onQuote } = show({ onGoTo })
  expect(offer()).toBeNull()
  await select(screen.getByText('She ran.'))
  await press()
  expect(onQuote).toHaveBeenCalledExactlyOnceWith('> She ran.')
  expect(getSelection().isCollapsed).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Go to critique' }))
  expect(onGoTo).toHaveBeenCalledOnce()
  expect(screen.queryByText('Added')).toBeNull()
})

test('part of an italic line stays italic', async () => {
  const { onQuote } = show()
  const words = screen.getByText('old door').firstChild
  await select(words, words, 0, 3)
  await press()
  expect(onQuote).toHaveBeenCalledWith('> *old*')
})

test('only the words inside the story are taken, and selecting the whole page is not quoting', async () => {
  const { onQuote } = show()
  await select(screen.getByText('Before.'), screen.getByText('She ran.'))
  await press()
  expect(onQuote).toHaveBeenLastCalledWith('> The *old door* opened.\n>\n> She ran.')
  await wait(7000)
  await select(screen.getByText('She ran.'), screen.getByText('After.'))
  await press()
  expect(onQuote).toHaveBeenLastCalledWith('> She ran.\n>\n> …')
  await wait(7000)
  await select(screen.getByText('Before.'), screen.getByText('After.'))
  expect(offer()).toBeNull()
})

test('nothing is offered for words elsewhere, for punctuation, or once the words are let go', async () => {
  show()
  await select(screen.getByText('After.'))
  expect(offer()).toBeNull()
  await select(screen.getByText('…'))
  expect(offer()).toBeNull()
  await select(screen.getByText('She ran.'))
  expect(offer()).not.toBeNull()
  getSelection().removeAllRanges()
  fireEvent(document, new Event('selectionchange'))
  await wait(250)
  expect(offer()).toBeNull()
})

test('nothing is offered to the author or a visitor', async () => {
  show({ enabled: false })
  await select(screen.getByText('She ran.'))
  expect(offer()).toBeNull()
})

test('a slow tap, which clears the selection before it lifts, still quotes', async () => {
  const { onQuote } = show()
  await select(screen.getByText('She ran.'))
  fireEvent.pointerDown(offer())
  getSelection().removeAllRanges()
  fireEvent(document, new Event('selectionchange'))
  await wait(600)
  fireEvent.pointerUp(offer())
  await press()
  expect(onQuote).toHaveBeenCalledWith('> She ran.')
})

test('a press that slides off the button does not stop later offers', async () => {
  show()
  await select(screen.getByText('She ran.'))
  fireEvent.pointerDown(offer())
  fireEvent.pointerUp(document.body)
  await wait(250)
  await select(screen.getByText('After.'))
  expect(offer()).toBeNull()
  await select(screen.getByText('She ran.'))
  expect(offer()).not.toBeNull()
})

test('the quote goes to the page as it is once the quote is ready', async () => {
  const { onQuote, change } = show()
  const later = vi.fn()
  await select(screen.getByText('She ran.'))
  fireEvent.click(offer())
  change({ onQuote: later })
  await vi.waitFor(() => expect(later).toHaveBeenCalledWith('> She ran.'))
  expect(onQuote).not.toHaveBeenCalled()
})

test('a quote that could not be made says so and can be tried again', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const onQuote = vi.fn().mockImplementationOnce(() => { throw new Error('offline') })
  show({ onQuote })
  await select(screen.getByText('She ran.'))
  fireEvent.click(offer())
  const again = await vi.waitFor(() => screen.getByRole('button', { name: 'Not added. Try again' }))
  fireEvent.click(again)
  await vi.waitFor(() => expect(screen.getByText('Added')).toBeInTheDocument())
  expect(onQuote).toHaveBeenCalledTimes(2)
})
