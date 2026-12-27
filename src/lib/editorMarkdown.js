import { remark } from 'remark'
import remarkGfm from 'remark-gfm'
import remarkBreaks from 'remark-breaks'
import remarkProseParagraphs from './remarkProseParagraphs'
import remarkUnderlineHighlight from './remarkUnderlineHighlight'

/**
 * Between stored Markdown and the visual editor's document. Reading and writing both
 * use remark, which is also what draws the published page, so the box and the page
 * cannot disagree about what a piece of text means.
 *
 * Whatever the editor has no way to hold (a table, a picture, raw HTML) makes
 * markdownToDoc return null, and the box then opens the text as plain Markdown
 * instead of quietly dropping part of someone's story.
 */

const handlers = {
  // Every page that shows members' writing keeps single line breaks, so a bare one is
  // enough, and it reads better than a backslash where the text is quoted raw.
  break: (_node, _parent, state) => (state.stack.includes('headingAtx') ? ' ' : '\n'),

  // "AT\&T" is safe but needless, and a notification shows the text raw. Only a real
  // entity ("&amp;") has to stay escaped.
  text: (node, _parent, state, info) => state.safe(node.value, info).replace(/\\([^])/g, (pair, character, at, all) => (
    character === '&' && !/^#?\w+;/.test(all.slice(at + 2)) ? '&' : pair
  )),

  // As the library's own, plus `attention`: that is what makes it check that the ~~ will
  // be read back, which beside a letter and a comma ("very~~, very~~") it is not.
  delete: Object.assign(
    (node, _parent, state, info) => `~~${state.containerPhrasing(node, { ...info, before: '~', after: '~' })}~~`,
    { peek: () => '~', attention: () => ({ construct: 'strikethrough', markers: ['~'], sizes: [2] }) },
  ),
}

const settings = { bullet: '-', emphasis: '*', rule: '*', ruleSpaces: true, fences: true, listItemIndent: 'one', handlers }
const processor = remark().use(remarkGfm).use({ settings })
// Two lists in a row are one list on the page unless their markers differ.
const nextList = remark().use(remarkGfm).use({ settings: { ...settings, bullet: '*', bulletOrdered: ')' } })

// ── Reading ─────────────────────────────────────────────────────────────────

class Unsupported extends Error {}

const MARK_OF = { emphasis: 'italic', strong: 'bold', delete: 'strike' }
const FORMATTED = { u: 'underline', mark: 'highlight' }

function inlineToJson(nodes, marks = []) {
  return nodes.flatMap((node) => {
    const add = (mark) => inlineToJson(node.children, [...marks, mark])
    if (node.type === 'text') return node.value ? [{ type: 'text', text: node.value, marks }] : []
    if (node.type === 'inlineCode') return [{ type: 'text', text: node.value, marks: [...marks, { type: 'code' }] }]
    if (node.type === 'break') return [{ type: 'hardBreak' }]
    if (MARK_OF[node.type]) return add({ type: MARK_OF[node.type] })
    if (node.type === 'formatted') return add({ type: FORMATTED[node.data.hName] })
    if (node.type === 'link') return add({ type: 'link', attrs: { href: node.url, title: node.title ?? null } })
    throw new Unsupported(node.type)
  })
}

const orEmpty = (blocks) => (blocks.length ? blocks : [{ type: 'paragraph' }])

function blockToJson(node) {
  const blocks = () => orEmpty(node.children.map(blockToJson))
  switch (node.type) {
    case 'paragraph': return { type: 'paragraph', content: inlineToJson(node.children) }
    case 'heading': return { type: 'heading', attrs: { level: node.depth }, content: inlineToJson(node.children) }
    case 'thematicBreak': return { type: 'horizontalRule' }
    case 'blockquote': return { type: 'blockquote', content: blocks() }
    case 'code': return { type: 'codeBlock', attrs: { language: node.lang ?? null }, content: node.value ? [{ type: 'text', text: node.value }] : [] }
    case 'list': return node.ordered
      ? { type: 'orderedList', attrs: { start: node.start ?? 1 }, content: node.children.map(blockToJson) }
      : { type: 'bulletList', content: node.children.map(blockToJson) }
    case 'listItem':
      if (node.checked != null) throw new Unsupported('task list')
      // The editor's list items begin with a line of text, if only an empty one.
      return { type: 'listItem', content: node.children[0]?.type === 'paragraph' ? blocks() : [{ type: 'paragraph' }, ...node.children.map(blockToJson)] }
    default: throw new Unsupported(node.type)
  }
}

/**
 * The editor document for some Markdown, or null when the schema can't hold all of it.
 * `splitProse` as on the page: lines of prose with one break between them are paragraphs.
 */
export function markdownToDoc(markdown, schema, { splitProse = true } = {}) {
  const tree = processor.parse(markdown || '')
  if (splitProse) remarkProseParagraphs()(tree)
  remarkUnderlineHighlight()(tree)
  remarkBreaks()(tree)
  try {
    const doc = schema.nodeFromJSON({ type: 'doc', content: orEmpty(tree.children.map(blockToJson)) })
    doc.check()
    return doc
  } catch {
    // Unsupported above, or a node this box's schema does not have or allow there.
    return null
  }
}

// ── Writing ─────────────────────────────────────────────────────────────────

// Outermost first, where two marks cover exactly the same words.
const MARK_ORDER = ['link', 'highlight', 'underline', 'bold', 'strike', 'italic', 'code']
const ADDRESS = /(?:https?:\/\/|www\.)[^\s<>]*[^\s<>.,;:!?'"”’)\]}*_~]|[\w.+-]+@[a-z\d-]+(?:\.[a-z\d-]*[a-z\d])+(?![\w-])/gi

const text = (value) => ({ type: 'text', value })
const html = (value) => ({ type: 'html', value })

function wrap(mark, children) {
  switch (mark.type.name) {
    case 'link': return [{ type: 'link', url: mark.attrs.href, title: mark.attrs.title ?? null, children }]
    case 'bold': return [{ type: 'strong', children }]
    case 'italic': return [{ type: 'emphasis', children }]
    case 'strike': return [{ type: 'delete', children }]
    case 'underline': return [html('<u>'), ...children, html('</u>')]
    case 'highlight': return [html('<mark>'), ...children, html('</mark>')]
    default: return children
  }
}

// The page turns a web or email address into a link whether or not the box had yet.
function plainText(value, insideLink) {
  if (insideLink) return [text(value)]
  const out = []
  let from = 0
  for (const { 0: url, index } of value.matchAll(ADDRESS)) {
    if (index > from) out.push(text(value.slice(from, index)))
    out.push({ type: 'link', url: /^www/i.test(url) ? `http://${url}` : /^https?:/i.test(url) ? url : `mailto:${url}`, title: null, children: [text(url)] })
    from = index + url.length
  }
  if (from < value.length) out.push(text(value.slice(from)))
  return out
}

/**
 * Markdown marks can't open or close beside a space ("**word **" shows its asterisks),
 * and double-clicking a word on Windows selects the space after it. Move such spaces out.
 */
function trimRun(run, start = /^\s*/, end = /\s*$/) {
  const before = []
  const after = []
  const items = [...run]
  while (items.length) {
    const [first] = items
    const space = first.isBreak ? null : start.exec(first.text)[0]
    if (space === '') break
    items.shift()
    if (space === null) before.push(first)
    else {
      before.push({ text: space, marks: [] })
      if (space.length < first.text.length) { items.unshift({ ...first, text: first.text.slice(space.length) }); break }
    }
  }
  while (items.length) {
    const last = items[items.length - 1]
    const space = last.isBreak ? null : end.exec(last.text)[0]
    if (space === '') break
    items.pop()
    if (space === null) after.unshift(last)
    else {
      after.unshift({ text: space, marks: [] })
      if (space.length < last.text.length) { items.push({ ...last, text: last.text.slice(0, -space.length) }); break }
    }
  }
  return { before, items, after }
}

const has = (item, mark) => item.isBreak || item.marks.some((m) => m.eq(mark))

// Marks in the document overlap freely; Markdown's must nest. Open the one that runs furthest first.
function phrasing(items, open = []) {
  const out = []
  for (let i = 0; i < items.length;) {
    const item = items[i]
    const left = item.isBreak ? [] : item.marks.filter((mark) => !open.some((m) => m.eq(mark)))
    if (item.isBreak) out.push({ type: 'break' })
    else if (!left.length) out.push(...plainText(item.text, open.some((m) => m.type.name === 'link')))
    else if (left.every((mark) => mark.type.name === 'code')) out.push({ type: 'inlineCode', value: item.text })
    else {
      const end = (mark) => { let j = i + 1; while (j < items.length && has(items[j], mark)) j++; return j }
      const [outer] = left
        .filter((mark) => mark.type.name !== 'code')
        .map((mark) => ({ mark, end: end(mark), rank: MARK_ORDER.indexOf(mark.type.name) }))
        .sort((a, b) => b.end - a.end || a.rank - b.rank)
      const { before, items: inner, after } = trimRun(items.slice(i, outer.end))
      out.push(...phrasing(before, open))
      if (inner.length) out.push(...wrap(outer.mark, phrasing(inner, [...open, outer.mark])))
      out.push(...phrasing(after, open))
      i = outer.end
      continue
    }
    i++
  }
  return out
}

// The lines of a paragraph or heading, without the spaces at either end of each.
function linesOf(node) {
  const lines = [[]]
  node.forEach((child) => {
    if (child.type.name === 'hardBreak') lines.push([])
    else lines[lines.length - 1].push({ text: child.text, marks: child.marks })
  })
  return lines.map((line) => trimRun(line, /^[ \t]*/, /[ \t]*$/).items)
}

// Two line breaks in a row are a blank line, which in Markdown ends the paragraph.
function paragraphs(node) {
  const groups = [[]]
  for (const line of linesOf(node)) {
    if (line.length) groups[groups.length - 1].push(line)
    else if (groups[groups.length - 1].length) groups.push([])
  }
  return groups.filter((group) => group.length).map((group) => ({
    type: 'paragraph',
    children: phrasing(group.flatMap((line, i) => (i ? [{ isBreak: true }, ...line] : line))),
  }))
}

const childrenOf = (node) => {
  const out = []
  node.forEach((child) => out.push(...blockToMdast(child)))
  return out
}

function blockToMdast(node) {
  switch (node.type.name) {
    case 'paragraph': return paragraphs(node)
    case 'heading': {
      const [first, ...rest] = paragraphs(node)
      if (!first) return []
      return [{ type: 'heading', depth: node.attrs.level, children: [first, ...rest].flatMap((p, i) => (i ? [text(' '), ...p.children] : p.children)) }]
    }
    case 'horizontalRule': return [{ type: 'thematicBreak' }]
    case 'codeBlock': return [{ type: 'code', lang: node.attrs.language, value: node.textContent }]
    case 'blockquote': {
      const children = childrenOf(node)
      return children.length ? [{ type: 'blockquote', children }] : []
    }
    case 'bulletList':
    case 'orderedList': {
      const items = []
      node.forEach((item) => {
        const children = childrenOf(item)
        // A quote, or a list that does not start at 1, is misread straight under a line of text.
        const spread = children.some((child, i) => i > 0 && (child.type !== 'list' || (child.ordered && child.start !== 1)))
        items.push({ type: 'listItem', spread, children })
      })
      if (items.every((item) => !item.children.length)) return []
      const ordered = node.type.name === 'orderedList'
      return [{ type: 'list', ordered, start: ordered ? node.attrs.start : null, spread: false, children: items }]
    }
    default: return []
  }
}

// ProseMirror never changes a node, it replaces it: a paragraph nobody touched is the same
// object, so a keystroke in a long story rewrites one paragraph and not ten thousand words.
const written = new WeakMap()

function stringify(node, writer) {
  const children = blockToMdast(node)
  return children.length ? writer.stringify({ type: 'root', children }).replace(/\n+$/, '') : ''
}

/** The Markdown for an editor document. Blank paragraphs are spacing, not text, and are left out. */
export function docToMarkdown(doc) {
  const blocks = []
  let previous = null
  let swapped = false
  doc.forEach((node) => {
    if (!written.has(node)) written.set(node, stringify(node, processor))
    const markdown = written.get(node)
    if (!markdown) return
    swapped = /List$/.test(node.type.name) && node.type === previous && !swapped
    blocks.push(swapped ? stringify(node, nextList) : markdown)
    previous = node.type
  })
  return blocks.join('\n\n')
}
