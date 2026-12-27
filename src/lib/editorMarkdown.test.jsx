import { describe, test, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkBreaks from 'remark-breaks'
import { DOMSerializer } from '@tiptap/pm/model'
import StoryMarkdown from '../components/StoryMarkdown'
import remarkProseParagraphs from './remarkProseParagraphs'
import remarkUnderlineHighlight from './remarkUnderlineHighlight'
import { editorSchema } from './editorExtensions'
import { docToMarkdown, markdownToDoc } from './editorMarkdown'

const schema = editorSchema('story')
const t = (text, ...marks) => ({ type: 'text', text, marks: marks.map((type) => ({ type })) })
const br = { type: 'hardBreak' }
const p = (...content) => ({ type: 'paragraph', content })
const li = (...content) => ({ type: 'listItem', content })
const write = (...content) => docToMarkdown(schema.nodeFromJSON({ type: 'doc', content }))
const reopen = (markdown) => { const doc = markdownToDoc(markdown, schema); return doc && docToMarkdown(doc) }

describe('writing', () => {
  // The staff lists and notifications show this text raw, so it should read like the prose it is.
  test.each([
    ['prose', [p(t('“No,” she said. AT&T & R&B <3 snake_case—5% … ‘ok’'))], '“No,” she said. AT&T & R&B <3 snake_case—5% … ‘ok’'],
    ['a year first', [p(t('1984. It was a bad year.'))], '1984\\. It was a bad year.'],
    ['speech after a dash', [p(t('- Who’s there?'))], '\\- Who’s there?'],
    ['a tag that is a word', [p(t('<scream> &amp;'))], '\\<scream> \\&amp;'],
    ['a word picked with its space', [p(t('The '), t('word ', 'bold'), t('next'))], 'The **word** next'],
    ['a selection that ends in a line break', [p(t('One', 'bold'), { ...br, marks: [{ type: 'bold' }] }, t('two'))], '**One**\ntwo'],
    ['marks that overlap', [p(t('a ', 'bold'), t('b', 'bold', 'italic'), t(' c', 'italic'))], '**a _b_** *c*'],
    ['a break before an underline', [p(t('a'), br, t('b', 'underline'))], 'a\n<u>b</u>'],
    ['a highlight', [p(t('a', 'highlight'))], '<mark>a</mark>'],
    ['blank paragraphs', [p(t('a')), p(), p(br), p(t('b')), p()], 'a\n\nb'],
    ['two breaks in a row', [p(t('a'), br, br, t('b'))], 'a\n\nb'],
    ['an address', [p(t('See https://a.example/x_y?a=1&b=2, ok'))], 'See <https://a.example/x_y?a=1&b=2>, ok'],
    ['a scene break', [p(t('a')), { type: 'horizontalRule' }, p(t('b'))], 'a\n\n* * *\n\nb'],
    ['two lists in a row', [{ type: 'orderedList', content: [li(p(t('a')))] }, p(), { type: 'orderedList', content: [li(p(t('b')))] }], '1. a\n\n1) b'],
  ])('%s', (_, content, want) => expect(write(...content)).toBe(want))

  test('an edit to a long story rewrites only the paragraph that changed', () => {
    const doc = schema.nodeFromJSON({ type: 'doc', content: Array.from({ length: 400 }, (_, i) => p(t(`Paragraph ${i} of the *story*.`))) })
    const timed = (run) => { const started = performance.now(); run(); return performance.now() - started }
    const whole = timed(() => docToMarkdown(doc))
    const edited = doc.replace(1, 1, schema.nodeFromJSON({ type: 'doc', content: [p(t('X'))] }).slice(1, 2))
    let text
    expect(timed(() => { text = docToMarkdown(edited) })).toBeLessThan(whole / 2)
    expect(text.startsWith('XParagraph 0')).toBe(true)
  })
})

describe('reading', () => {
  test.each([
    ['a table', '| a | b |\n| - | - |\n| 1 | 2 |'],
    ['a picture', '![i](https://a.example/i.png)'],
    ['other HTML', 'a <b>b</b>'],
    ['a comment', '<!-- a -->'],
    ['a footnote', 'a[^1]\n\n[^1]: b'],
    ['a task list', '- [ ] a'],
  ])('refuses %s, which the box could not keep', (_, markdown) => expect(markdownToDoc(markdown, schema)).toBeNull())

  test('a Ritual entry cannot hold a heading, a list or a link', () => {
    const ritual = editorSchema('ritual')
    for (const markdown of ['# a', '- a', '1. a', '[a](https://a.example)', '~~a~~', '<u>a</u>']) expect(markdownToDoc(markdown, ritual)).toBeNull()
    expect(docToMarkdown(markdownToDoc('*a* **b**\n\n* * *\n\n> c', ritual))).toBe('*a* **b**\n\n* * *\n\n> c')
  })

  test('lines of prose with one break between them are paragraphs, except in a Ritual entry', () => {
    const long = `She ${'waited '.repeat(20)}there.`
    expect(reopen(`${long}\n${long}`)).toBe(`${long}\n\n${long}`)
    expect(docToMarkdown(markdownToDoc(`${long}\n${long}`, editorSchema('ritual'), { splitProse: false }))).toBe(`${long}\n${long}`)
  })
})

/* What is in the box is what goes on the page. Random documents, awkward ones on purpose, are
   written, drawn by both of the site's renderers, and compared letter by letter: which
   block each is in, and whether it is bold, italic, struck, underlined or highlighted. */

const PLUGINS = [remarkGfm, remarkProseParagraphs, remarkUnderlineHighlight, remarkBreaks]
const post = (markdown) => renderToStaticMarkup(<ReactMarkdown remarkPlugins={PLUGINS}>{markdown}</ReactMarkdown>)
const story = (markdown) => renderToStaticMarkup(<StoryMarkdown content={markdown} />)
function inBox(doc) {
  const el = document.createElement('div')
  el.appendChild(DOMSerializer.fromSchema(schema).serializeFragment(doc.content))
  return el.innerHTML
}

const MARK = { STRONG: 'b', EM: 'i', DEL: 's', S: 's', U: 'u', MARK: 'm', CODE: 'c', A: '' }

function lettersOf(html) {
  const root = document.createElement('div')
  root.innerHTML = html
  const lines = []
  const inline = (node, marks, line) => {
    if (node.nodeType === 3) for (const c of node.data) line.text += /\s/.test(c) ? ' ' : c + (marks && `{${marks}}`)
    else if (node.tagName === 'BR') line.text += line.where.endsWith('H') ? ' ' : '\n'
    else for (const child of node.childNodes) inline(child, [...new Set(marks + MARK[node.tagName])].sort().join(''), line)
  }
  const block = (node, where) => {
    let line = null
    for (const child of node.childNodes) {
      const isInline = child.nodeType === 3 || child.tagName === 'BR' || (child.tagName in MARK && node.tagName !== 'PRE')
      if (child.nodeType === 3 && !child.data.trim() && (node !== root) && !line) continue
      if (isInline || /^(P|H\d|HR|PRE)$/.test(child.tagName)) {
        if (!isInline || !line) lines.push(line = { where: `${where}/${isInline ? 'P' : child.tagName.replace(/\d/, '')}`, text: '' })
        if (isInline) inline(child, '', line)
        else { for (const c of child.childNodes) inline(c, '', line); if (child.tagName === 'HR') line.text = '* * *'; line = null }
      } else { line = null; block(child, `${where}/${child.tagName}`) }
    }
  }
  block(root, '')
  return lines.flatMap(({ where, text }) => text
    .replace(/ +/g, ' ').replace(/ ?\n ?/g, '\n').replace(/^\s+|\s+$/g, '').split(/\n\n+/)
    .filter(Boolean).map((part) => `${where}: ${part}`))
}

function random(seed) {
  let n = seed
  const next = () => { n = (n + 0x6D2B79F5) | 0; let x = Math.imul(n ^ (n >>> 15), 1 | n); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296 }
  return { chance: (odds) => next() < odds, upTo: (max) => 1 + Math.floor(next() * max), pick: (list) => list[Math.floor(next() * list.length)] }
}

const BITS = ['The lamp', ' ', 'word', ' word ', '“No,”', ' she said', '—', '* * *', '*', '**', '_', 'snake_case', '`', '~~', '[', ']', '(x)', '![', '<', '<scream>', '</u>', '<u>', '&amp;', 'AT&T', '\\', '#', '# ', '1984. It was', '- Who?', '-', '+ ', '> ', '1) ', '---', '===', '| a | b |', ':', 'https://a.example/x_y', 'www.a.example', 'a@b.example', '!', '.', ',', '  ', '\t', 'é', '字', "'", '"', '[^1]', '[ ] ', '```', '\u00a0']

function randomDoc({ chance, upTo, pick }) {
  const inline = () => {
    let marks = []
    return Array.from({ length: upTo(6) }, () => {
      if (chance(0.45)) marks = ['bold', 'italic', 'strike', 'underline', 'highlight'].filter(() => chance(0.3))
      return chance(0.08) ? br : t(pick(BITS), ...marks)
    })
  }
  const block = (depth) => {
    if (depth > 2 || chance(0.6)) return p(...inline())
    if (chance(0.25)) return { type: 'heading', attrs: { level: upTo(3) }, content: inline() }
    if (chance(0.15)) return { type: 'horizontalRule' }
    if (chance(0.35)) return { type: 'blockquote', content: Array.from({ length: upTo(2) }, () => block(depth + 1)) }
    const items = Array.from({ length: upTo(3) }, () => li(p(...inline()), ...(chance(0.25) ? [block(depth + 1)] : [])))
    return chance(0.5) ? { type: 'bulletList', content: items } : { type: 'orderedList', attrs: { start: upTo(3) }, content: items }
  }
  return schema.nodeFromJSON({ type: 'doc', content: Array.from({ length: upTo(3) }, () => block(0)) })
}

const LINES = ['- a', '- b', '  - c', '  more', '1. one', '2. two', '5) five', '* x', '> q', '> - q', '>', '', '', '', '***', '---', '# H', '## H *i*', '    indented', '   three', '```', 'x\\', 'x  ', '**b** and *i*', '***bi***', '~~s~~', '~~s', '<u>u</u>', '<mark>m *i*</mark>', '[l](https://a.example)', '[l][r]', 'https://a.example/x_y', 'a@b.example', '`code`', '&amp; &copy; AT&T', '1984. It', 'He said, “No.”', `${'A'.repeat(60)} a long line of prose ${'b'.repeat(60)}`, '===', '\u00a0\u00a0nbsp', '\tTab']

describe('the box and the page agree', () => {
  test('on whatever is written in the box', () => {
    const r = random(20261227)
    for (let i = 0; i < 250; i++) {
      const doc = randomDoc(r)
      const markdown = docToMarkdown(doc)
      const want = lettersOf(inBox(doc))
      expect(lettersOf(story(markdown)), markdown).toEqual(want)
      expect(lettersOf(post(markdown)), markdown).toEqual(want)
      const again = markdownToDoc(markdown, schema)
      expect(again && lettersOf(inBox(again)), markdown).toEqual(want)
    }
  }, 30000)

  test('on whatever text is opened in it, before and after it is saved again', () => {
    const r = random(31)
    let opened = 0
    for (let i = 0; i < 300; i++) {
      const markdown = Array.from({ length: r.upTo(6) }, () => r.pick(LINES)).join('\n')
      const doc = markdownToDoc(markdown, schema)
      if (!doc) continue
      opened++
      const want = lettersOf(story(markdown))
      expect(lettersOf(inBox(doc)), markdown).toEqual(want)
      expect(lettersOf(story(docToMarkdown(doc))), markdown).toEqual(want)
      expect(lettersOf(post(docToMarkdown(doc))), markdown).toEqual(want)
    }
    expect(opened).toBeGreaterThan(200)
  }, 30000)
})
