import { useState } from 'react'
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react'
import { test, expect, vi, afterEach, describe } from 'vitest'
import TextEditor from './TextEditor'

afterEach(cleanup)

// jsdom draws nothing, so it cannot say where the caret is.
Range.prototype.getClientRects = () => []
Range.prototype.getBoundingClientRect = () => new DOMRect()

const settle = () => act(() => new Promise((r) => setTimeout(r, 50)))
const press = (box, key, mods = { ctrlKey: true }) =>
  fireEvent.keyDown(box, { key, code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0), ...mods })
const paste = (box, data) =>
  fireEvent.paste(box, { clipboardData: { getData: (type) => data[type] ?? '', types: Object.keys(data), files: [], items: [] } })
const button = (name) => screen.getByRole('button', { name })

/** A page with the box on it. `text()` is what the page would save; `changes` what it was told. */
async function open(props = {}) {
  const changes = []
  let text = props.value ?? ''
  let setText
  function Page() {
    const [value, set] = useState(text)
    setText = set
    text = value
    return <TextEditor placeholder="Begin" {...props} value={value} onChange={(next, change) => { changes.push(change); set(next) }} />
  }
  render(<Page />)
  const box = await screen.findByRole('textbox')
  await settle()
  return { box, changes, text: () => text, setText: (next) => act(() => setText(next)) }
}

// The page around the box treats onChange as the writer writing: it saves a draft and notes
// that writing began. The box must not call it just for being opened.
describe('opening', () => {
  test.each([
    ['an empty box', ''],
    ['a draft', 'One.\n\nTwo *em* there.'],
    ['text the box would word differently', 'A\n\n***\n\n* one\n* two\n\nB  \nC'],
    ['text that ends in a scene break', 'A\n\n* * *'],
    ['text that ends in a list', '- A\n- B'],
    ['text that ends in a quote', '> A'],
  ])('%s reports no change', async (_, value) => {
    for (const kind of ['comment', 'story', 'ritual']) {
      const { box, changes } = await open({ kind, value })
      fireEvent.focus(box)
      await settle()
      expect(changes).toEqual([])
      cleanup()
    }
  })

  test('a disabled box cannot be typed in', async () => {
    const { box } = await open({ disabled: true })
    expect(box).toHaveAttribute('contenteditable', 'false')
    expect(button('Bold')).toBeDisabled()
  })

  test.each([
    ['a table', '| a | b |\n| - | - |\n| 1 | 2 |'],
    ['a picture', 'See ![it](https://a.example/i.png)'],
    ['web code', 'Look <b>out</b>'],
  ])('%s is shown as Markdown, whole', async (_, value) => {
    const { box, text } = await open({ kind: 'story', value })
    expect(box.tagName).toBe('TEXTAREA')
    expect(box).toHaveValue(value)
    fireEvent.change(box, { target: { value: `${value}!` } })
    expect(text()).toBe(`${value}!`)
  })
})

describe('the tools', () => {
  test('a critique has no story tools, and a Ritual entry only what an entry can hold', async () => {
    await open({ kind: 'comment' })
    for (const name of ['Undo', 'Redo', 'Bold', 'Italic', 'Quote', 'Bullet list', 'Numbered list', 'Link']) expect(button(name)).toBeInTheDocument()
    for (const name of ['Heading', 'Scene break', /import/i, /code/i]) expect(screen.queryByRole('button', { name })).toBeNull()
    cleanup()
    await open({ kind: 'ritual' })
    for (const name of ['Undo', 'Bold', 'Italic', 'Scene break', 'Quote', 'Larger text']) expect(button(name)).toBeInTheDocument()
    for (const name of ['Bullet list', 'Link', 'Heading']) expect(screen.queryByRole('button', { name })).toBeNull()
  })

  test.each([
    ['Quote', '> The door.'],
    ['Bullet list', '- The door.'],
    ['Numbered list', '1. The door.'],
    ['Heading', '## The door.'],
  ])('%s formats the line, and again takes it off', async (name, want) => {
    const { text } = await open({ kind: 'story', value: 'The door.' })
    fireEvent.click(button(name))
    await waitFor(() => expect(text()).toBe(want))
    expect(button(name)).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(button(name))
    await waitFor(() => expect(text()).toBe('The door.'))
  })

  test('the buttons never post the form the box is in', async () => {
    const posted = vi.fn((e) => e.preventDefault())
    render(<form onSubmit={posted}><TextEditor kind="story" value="A" onChange={() => {}} /></form>)
    await screen.findByRole('textbox')
    await settle()
    for (const el of screen.getAllByRole('button')) if (!el.disabled && !/import/i.test(el.getAttribute('aria-label'))) fireEvent.click(el)
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Link address' }), { key: 'Enter' })
    expect(posted).not.toHaveBeenCalled()
  })

  test.each([
    ['horror.example', '[horror.example](https://horror.example)'],
    ['https://a.example/x_y', '<https://a.example/x_y>'],
    ['me@a.example', '<me@a.example>'],
    ['javascript:alert(1)', '[javascript:alert(1)](https://javascript:alert\\(1\\))'],
  ])('a link to %s', async (address, want) => {
    const { box, text } = await open()
    press(box, 'k')
    const input = await screen.findByRole('textbox', { name: 'Link address' })
    fireEvent.change(input, { target: { value: address } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(text()).not.toBe(''))
    expect(text()).not.toMatch(/\]\((?!https:\/\/)/)
    expect(text().replace(/\\/g, '')).toBe(want.replace(/\\/g, ''))
    expect(screen.queryByRole('textbox', { name: 'Link address' })).toBeNull()
  })
})

describe('undo', () => {
  test('takes back formatting, and redo returns it', async () => {
    const { text } = await open({ value: 'The door.' })
    expect(button('Undo')).toBeDisabled()
    fireEvent.click(button('Quote'))
    await waitFor(() => expect(text()).toBe('> The door.'))
    fireEvent.click(button('Undo'))
    await waitFor(() => expect(text()).toBe('The door.'))
    fireEvent.click(button('Redo'))
    await waitFor(() => expect(text()).toBe('> The door.'))
  })

  test('does not blank a draft that has just loaded', async () => {
    const { box, setText } = await open()
    setText('The walls breathe.')
    expect(box).toHaveTextContent('The walls breathe.')
    expect(button('Undo')).toBeDisabled()
    press(box, 'z')
    expect(box).toHaveTextContent('The walls breathe.')
  })

  test('takes back dictated text', async () => {
    const { box, setText, text } = await open({ value: 'The walls breathe.' })
    setText('The walls breathe.\n\nThey count.')
    expect(box.textContent).toBe('The walls breathe.They count.')
    press(box, 'z')
    expect(text()).toBe('The walls breathe.')
  })
})

// Staff read these counts when a story is suspected of being machine-written.
describe('how the text arrived', () => {
  test('a paste is pasted, and undoing and redoing it adds nothing', async () => {
    const { box, changes, text } = await open({ kind: 'story' })
    paste(box, { 'text/plain': 'She ran.' })
    await waitFor(() => expect(text()).toBe('She ran.'))
    expect(changes).toEqual([{ source: 'pasted', growth: 8 }])
    press(box, 'z')
    press(box, 'z', { ctrlKey: true, shiftKey: true })
    expect(text()).toBe('She ran.')
    expect(changes.slice(1).map((c) => c.source)).toEqual(['undo', 'undo'])
  })

  test('a list pasted from plain text is still pasted', async () => {
    const { box, changes } = await open()
    paste(box, { 'text/plain': '1. One\n2. Two' })
    await waitFor(() => expect(changes).toHaveLength(1))
    expect(changes[0].source).toBe('pasted')
  })

  test('a file is imported', async () => {
    const { changes, text } = await open({ kind: 'story', value: 'Start.' })
    const file = new File(['    She ran.\n- Stop!'], 'a.txt')
    file.text = async () => '    She ran.\n- Stop!'
    fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [file] } })
    await waitFor(() => expect(text()).toBe('Start.\n\nShe ran.\n\\- Stop!'))
    expect(changes).toEqual([{ source: 'imported', growth: expect.any(Number) }])
    expect(changes[0].growth).toBeGreaterThan(15)
    fireEvent.click(button('Undo'))
    await waitFor(() => expect(text()).toBe('Start.'))
  })

  test('formatting adds no typing', async () => {
    const { changes } = await open({ value: 'The door.' })
    fireEvent.click(button('Quote'))
    fireEvent.click(button('Bullet list'))
    await settle()
    expect(changes.map((c) => c.source)).toEqual(['format', 'format'])
  })
})

describe('pasting', () => {
  test.each([
    ['Word', '<p class=MsoNormal><b>Bold</b> and <i>it</i><o:p></o:p></p><p class=MsoNormal><o:p>&nbsp;</o:p></p><p class=MsoNormal>Two</p>', '**Bold** and *it*\n\nTwo'],
    ['Google Docs', '<b style="font-weight:normal"><p><span style="font-weight:700">Bold</span><span style="font-weight:400"> and </span><span style="font-style:italic">it</span></p><br><p><span>Two</span></p></b>', '**Bold** and *it*\n\nTwo'],
  ])('from %s keeps bold and italics, without the blank lines', async (_, html, want) => {
    const { box, text } = await open({ kind: 'story' })
    paste(box, { 'text/html': html, 'text/plain': 'x' })
    await waitFor(() => expect(text()).toBe(want))
  })

  test('a sentence that begins with a year stays a sentence', async () => {
    const { box, text } = await open({ kind: 'story' })
    paste(box, { 'text/plain': '1984. It was a bad year.' })
    await waitFor(() => expect(box.querySelector('ol')).toBeNull())
    expect(text()).toBe('1984\\. It was a bad year.')
  })
})
