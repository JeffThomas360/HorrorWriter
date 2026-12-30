import { useEffect, useRef, useState } from 'react'
import { useEditor, useEditorState, EditorContent } from '@tiptap/react'
import { closeHistory, isHistoryTransaction, redoDepth, undoDepth } from '@tiptap/pm/history'
import { Selection } from '@tiptap/pm/state'
import { INPUT_RULES, editorExtensions, editorSchema } from '../lib/editorExtensions'
import { docToMarkdown, markdownToDoc } from '../lib/editorMarkdown'
import { dropBlankParagraphs, sliceOf, tidyPlainText } from '../lib/pastedText'
import { startAdding, toggleQuoteMark } from '../lib/quoteMarks'
import { classifyInput } from '../lib/composeSignals'
import { parseFileToMarkdown } from '../lib/fileParser'

/**
 * The writing box, everywhere on the site: what you see is what is published, and what is
 * stored is Markdown. `kind` decides the tools (see editorExtensions.js), and `marks` adds
 * Cut, Add and Highlight inside a quote, for critiques. Pages use it through
 * LazyTextEditor, so readers do not download it.
 *
 * onChange(markdown, { source, growth }) fires only when the text really changed. `source`
 * is typed, pasted, imported, format or undo; `growth` is about how many characters it added.
 *
 * Text this box could not show without losing part of it (a table, a picture, raw HTML)
 * opens as plain Markdown instead.
 *
 * onReady(focus) says the box can be written in; `focus` puts the caret at the end of it.
 */

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const shortcutLabel = (keys) => (MAC ? keys.replace('Ctrl+', '⌘').replace('Shift+', '⇧') : keys)

const BOX = 'text-editor group/box w-full rounded-md border border-[var(--color-line-hi)] bg-[color-mix(in_srgb,var(--color-void)_70%,black)] transition-colors focus-within:border-[var(--color-ember)]'

function Tool({ label, tip, keys, pressed, onClick, disabled, wide = false, className = '', children, ...rest }) {
  return (
    <span className={`group/tip relative inline-flex ${className}`}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        disabled={disabled}
        // Keep the caret, and the selection, in the text.
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
        className={`flex h-10 items-center justify-center gap-2 rounded-md text-base transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-30 min-w-9 ${wide ? 'px-2' : ''} ${
          pressed
            ? 'bg-[var(--color-bone)] text-[var(--color-void)]'
            : 'text-[var(--color-ash)] hover:bg-[var(--color-raised)] hover:text-[var(--color-bone)]'
        }`}
        {...rest}
      >
        {children}
      </button>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-9 left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-[var(--color-bone)] px-2.5 py-1 text-xs text-[var(--color-void)] group-hover/tip:block"
      >
        {tip || label}{keys ? ` (${shortcutLabel(keys)})` : ''}
      </span>
    </span>
  )
}

const Icon = ({ children }) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
)
const Divider = () => <span aria-hidden="true" className="mx-0.5 hidden h-5 w-px bg-[var(--color-line-hi)] sm:block" />

// ── Text size, for a Midnight Ritual entry ──────────────────────────────────

const SIZES = [
  { label: 'Small', px: 16 },
  { label: 'Medium', px: 18 },
  { label: 'Large', px: 20 },
  { label: 'Extra large', px: 24 },
]
const DEFAULT_SIZE = 1
const SIZE_KEY = 'hw.ritual.fontSize'

function readSize() {
  try {
    const n = Number(window.localStorage.getItem(SIZE_KEY) ?? DEFAULT_SIZE)
    return SIZES[n] ? n : DEFAULT_SIZE
  } catch {
    return DEFAULT_SIZE
  }
}

function TextSize({ index, onChoose, disabled }) {
  const choose = (n) => {
    onChoose(n)
    try {
      window.localStorage.setItem(SIZE_KEY, String(n))
    } catch {
      /* storage unavailable: the choice just lasts for this visit */
    }
  }
  return (
    <div className="ml-auto flex items-center gap-0.5" role="group" aria-label="Text size">
      <Tool label="Smaller text" disabled={disabled || index === 0} onClick={() => choose(index - 1)}>A&minus;</Tool>
      <span className="sr-only px-1 text-xs text-[var(--color-ash)] sm:not-sr-only" aria-live="polite">{SIZES[index].label}</span>
      <Tool label="Larger text" disabled={disabled || index === SIZES.length - 1} onClick={() => choose(index + 1)}>A+</Tool>
    </div>
  )
}

// ── Link ────────────────────────────────────────────────────────────────────

function toAddress(text) {
  const address = text.trim()
  if (!address || /^(https?:\/\/|mailto:)/i.test(address)) return address
  return /^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(address) ? `mailto:${address}` : `https://${address}`
}

// Not a <form>: the box sits inside one, and Enter here must not post it.
function LinkBar({ editor, onClose }) {
  const current = editor.getAttributes('link').href || ''
  const [address, setAddress] = useState(current)
  const input = useRef(null)
  useEffect(() => input.current?.focus(), [])

  const close = () => { onClose(); editor.commands.focus() }
  const apply = () => {
    const href = toAddress(address)
    const chain = editor.chain().focus().extendMarkRange('link')
    if (!href) chain.unsetLink().run()
    else if (!current && editor.state.selection.empty) {
      chain.insertContent([{ type: 'text', text: address.trim(), marks: [{ type: 'link', attrs: { href } }] }]).unsetMark('link').run()
    } else chain.setLink({ href }).run()
    onClose()
  }
  const onKeyDown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); apply() }
    if (e.key === 'Escape') { e.preventDefault(); close() }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-[var(--color-line)] p-2">
      <input
        ref={input}
        type="text"
        inputMode="url"
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        value={address}
        onChange={(e) => setAddress(e.target.value)}
        onKeyDown={onKeyDown}
        aria-label="Link address"
        placeholder="https://"
        className="field min-w-0 flex-1 basis-48 py-1.5!"
      />
      <button type="button" onClick={apply} className="btn">{current && !address.trim() ? 'Remove link' : 'Add link'}</button>
      <button type="button" onClick={close} className="btn">Cancel</button>
    </div>
  )
}

// ── Toolbar ─────────────────────────────────────────────────────────────────

const nothingActive = { undo: false, redo: false }

function Toolbar({ editor, kind, marks, disabled, importing, onImport, onLink, linking, children }) {
  const [more, setMore] = useState(false)
  const fileInput = useRef(null)
  const on = useEditorState({
    editor,
    selector: ({ editor: ed }) => (ed ? {
      undo: undoDepth(ed.state) > 0,
      redo: redoDepth(ed.state) > 0,
      bold: ed.isActive('bold'),
      italic: ed.isActive('italic'),
      quote: ed.isActive('blockquote'),
      heading: ed.isActive('heading'),
      bullets: ed.isActive('bulletList'),
      numbers: ed.isActive('orderedList'),
      link: ed.isActive('link'),
      underline: ed.isActive('underline'),
      strike: ed.isActive('strike'),
      highlight: ed.isActive('highlight'),
    } : nothingActive),
  }) ?? nothingActive

  const run = (command) => () => command(editor.chain().focus()).run()
  // A quote mark or a bullet is not writing, so it is not counted as any.
  const format = (command) => run((chain) => command(chain.setMeta('source', 'format')))
  const off = disabled || !editor
  const comment = kind === 'comment'
  // Second row on a phone for a story; everything fits in one for the rest.
  const extra = comment || more ? '' : 'max-md:hidden'
  // The marks take the place of tools a quoted line has no use for. The bar stays one row,
  // so the text does not jump under the finger that has just tapped it.
  const marking = comment && marks && !!on.quote

  const lists = (
    <>
      <Tool label="Bullet list" keys="Ctrl+Shift+8" className={extra} pressed={!!on.bullets} disabled={off} onClick={format((c) => c.toggleBulletList())}>
        <Icon><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" /></Icon>
      </Tool>
      <Tool label="Numbered list" keys="Ctrl+Shift+7" className={extra} pressed={!!on.numbers} disabled={off} onClick={format((c) => c.toggleOrderedList())}>
        <Icon><path d="M10 6h10M10 12h10M10 18h10M4 4.5 5.5 4v4M4 14.5c.3-1.3 2.3-1.2 2.3.2 0 1-2.3 1.8-2.3 2.8h2.5" /></Icon>
      </Tool>
      <Tool label="Link" keys="Ctrl+K" className={extra} pressed={!!on.link || linking} disabled={off} onClick={onLink}>
        <Icon>
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
        </Icon>
      </Tool>
    </>
  )

  return (
    <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center p-1 sm:gap-0.5 sm:p-2">
      <Tool label="Undo" keys="Ctrl+Z" disabled={off || !on.undo} onClick={run((c) => c.undo())}>
        <Icon><path d="M8 5 4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11h-3" /></Icon>
      </Tool>
      <Tool label="Redo" keys="Ctrl+Shift+Z" disabled={off || !on.redo} onClick={run((c) => c.redo())}>
        <Icon><path d="m16 5 4 4-4 4M20 9H10a5.5 5.5 0 0 0 0 11h3" /></Icon>
      </Tool>
      <Divider />
      <Tool label="Bold" className={marking ? 'max-sm:hidden' : ''} keys="Ctrl+B" pressed={!!on.bold} disabled={off} onClick={format((c) => c.toggleBold())}><strong>B</strong></Tool>
      <Tool label="Italic" className={marking ? 'max-sm:hidden' : ''} keys="Ctrl+I" pressed={!!on.italic} disabled={off} onClick={format((c) => c.toggleItalic())}><em>I</em></Tool>
      <Divider />
      {kind === 'story' && (
        <Tool label="Heading" keys="Ctrl+Alt+2" pressed={!!on.heading} disabled={off} onClick={format((c) => c.toggleHeading({ level: 2 }))}>
          <span className="font-semibold">H</span>
        </Tool>
      )}
      {!comment && (
        <Tool label="Scene break" disabled={off} onClick={format((c) => c.setHorizontalRule())}>
          <span className="tracking-tighter">***</span>
        </Tool>
      )}
      <Tool label="Quote" keys="Ctrl+Shift+B" wide pressed={!!on.quote} disabled={off} onClick={format((c) => c.toggleBlockquote())}>
        <span aria-hidden="true" className="text-xl leading-none font-bold">&ldquo;</span>
        <span className={`hidden text-sm ${comment ? 'sm:inline' : '@min-[45rem]:inline'}`}>Quote</span>
      </Tool>
      {kind !== 'ritual' && <Divider />}
      {comment && !marking && lists}
      {marking && (
        <>
          <Tool label="Cut" tip="Strike out these words" wide pressed={!!on.strike} disabled={off} onClick={format((c) => c.command(toggleQuoteMark('strike')))}><span className="mark-cut">Cut</span></Tool>
          <Tool label="Add" tip="Suggest new words" wide pressed={!!on.underline} disabled={off} onClick={format((c) => c.command(startAdding))}><span className="mark-add">Add</span></Tool>
          <Tool label="Highlight" tip="Point at these words" wide pressed={!!on.highlight} disabled={off} onClick={format((c) => c.command(toggleQuoteMark('highlight')))}><span className="mark-look">Highlight</span></Tool>
        </>
      )}
      {kind === 'story' && (
        <>
          <Tool label="More tools" className="md:hidden" pressed={more} disabled={off} onClick={() => setMore(!more)}>
            <Icon><path d="M5 12h.01M12 12h.01M19 12h.01" /></Icon>
          </Tool>
          {more && <span className="basis-full md:hidden" />}
          <Tool label="Underline" keys="Ctrl+U" className={extra} pressed={!!on.underline} disabled={off} onClick={format((c) => c.toggleUnderline())}><span className="underline">U</span></Tool>
          <Tool label="Strikethrough" keys="Ctrl+Shift+S" className={extra} pressed={!!on.strike} disabled={off} onClick={format((c) => c.toggleStrike())}><span className="line-through">S</span></Tool>
          <Tool label="Highlight" keys="Ctrl+Shift+H" className={extra} pressed={!!on.highlight} disabled={off} onClick={format((c) => c.toggleMark('highlight'))}><span className="rounded-xs bg-[var(--color-ember)]/30 px-1 font-semibold">H</span></Tool>
          {lists}
          <Tool label="Import a .txt, .md or .docx file" wide className={extra} disabled={off || importing} onClick={() => fileInput.current?.click()}>
            <Icon><path d="M12 3v12M7 10l5 5 5-5M4 20h16" /></Icon>
            <span className="hidden text-sm @min-[42rem]:inline">{importing ? 'Reading…' : 'Import'}</span>
          </Tool>
          <input
            ref={fileInput}
            type="file"
            accept=".txt,.md,.markdown,.docx"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) onImport(file)
            }}
          />
        </>
      )}
      {children}
    </div>
  )
}

// ── The box ─────────────────────────────────────────────────────────────────

function sourceOf(transaction) {
  if (transaction.getMeta('source')) return transaction.getMeta('source')
  if (isHistoryTransaction(transaction)) return 'undo'
  return ['paste', 'drop'].includes(transaction.getMeta('uiEvent')) ? 'pasted' : 'typed'
}

// TipTap keeps an empty line under a closing quote or list, to go on writing on, but only
// from the first change. Text that opens the box needs it too.
function roomBelow(doc) {
  const { content, ...rest } = doc.toJSON()
  return { ...rest, content: doc.lastChild.type.name === 'paragraph' ? content : [...content, { type: 'paragraph' }] }
}

function VisualBox({ kind, marks, id, label, doc, onChange, placeholder, rows, disabled, onReady, splitProse }) {
  const [sizeIndex, setSizeIndex] = useState(() => (kind === 'ritual' ? readSize() : DEFAULT_SIZE))
  const [linking, setLinking] = useState(false)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState(null)
  const [extensions] = useState(() => editorExtensions(kind, placeholder))
  const loaded = useRef(doc)
  // What the document reads as, in this box's own wording, so that only a real change counts.
  const [written] = useState(() => ({ markdown: docToMarkdown(doc), untold: 0 }))

  const editor = useEditor({
    immediatelyRender: false,
    editable: !disabled,
    extensions,
    enableInputRules: INPUT_RULES,
    enablePasteRules: ['bold', 'italic', 'strike', 'link'],
    content: roomBelow(doc),
    editorProps: {
      attributes: { ...(id && { id }), role: 'textbox', 'aria-multiline': 'true', 'aria-label': label || placeholder || 'Your text' },
      transformPasted: dropBlankParagraphs,
      // `literal` is Ctrl+Shift+V. A single line goes in as it is, too.
      clipboardTextParser: (text, _at, literal, view) => {
        if (literal || !/\S[^\S\n]*[\r\n]\s*\S/.test(text)) return null
        const pasted = markdownToDoc(tidyPlainText(text, kind), view.state.schema, { splitProse })
        return pasted && sliceOf(pasted.content)
      },
      // TipTap would turn plain text that begins with a number into a list. It may still
      // have a lone web address, which it puts on the selected words as a link.
      handlePaste: (view, event, slice) => {
        const data = event.clipboardData
        const text = data?.getData('text/plain').trim()
        if (!text || data.getData('text/html').trim() || /^(https?:\/\/|www\.)\S+$/i.test(text)) return false
        view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'))
        return true
      },
      handleKeyDown: (_view, event) => {
        if (kind === 'ritual' || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return false
        event.preventDefault()
        setLinking(true)
        return true
      },
    },
    onUpdate: ({ editor: ed, transaction }) => {
      const markdown = docToMarkdown(ed.state.doc)
      const source = sourceOf(transaction)
      const growth = ed.state.doc.content.size - transaction.before.content.size
      if (markdown === written.markdown) {
        // A space at the end of a line is not text yet. Count it with what follows.
        if (source === 'typed') written.untold += growth
        return
      }
      written.markdown = markdown
      const change = { source, growth: source === 'typed' ? growth + written.untold : growth }
      if (source === 'typed') written.untold = 0
      onChange(markdown, change)
    },
  })

  // The page put other text in: a saved draft, or dictation added to the end.
  useEffect(() => {
    if (!editor || doc === loaded.current) return
    loaded.current = doc
    // Text arriving in an empty box is a saved draft loading, not the writer's change, so
    // undo must not take it away. Text added to what is there (dictation) can be undone.
    editor.chain().setMeta('addToHistory', !editor.isEmpty).setContent(doc.toJSON(), { emitUpdate: false }).run()
    written.markdown = docToMarkdown(editor.state.doc)
  }, [editor, doc, written])

  // After the effect above, so that what is handed over is up to date.
  useEffect(() => {
    if (!editor) return
    // Not TipTap's focus(), which waits for the next frame: keys pressed until then are lost.
    onReady?.(() => {
      const { state, view } = editor
      view.dispatch(state.tr.setSelection(Selection.atEnd(state.doc)).scrollIntoView())
      view.focus()
    })
  }, [editor])

  useEffect(() => {
    // false: don't report an update. By default TipTap announces one here, on opening.
    editor?.setEditable(!disabled, false)
  }, [editor, disabled])

  const importFile = async (file) => {
    setImporting(true)
    setError(null)
    try {
      const raw = await parseFileToMarkdown(file)
      const markdown = /\.txt$/i.test(file.name) ? tidyPlainText(raw, kind) : raw
      const added = markdownToDoc(markdown, editor.schema, { splitProse })
      if (!added) {
        const all = [docToMarkdown(editor.state.doc), markdown].filter(Boolean).join('\n\n')
        onChange(all, { source: 'imported', growth: markdown.length }, true)
        return
      }
      const { tr, doc: current } = editor.state
      const last = current.lastChild
      const end = current.content.size
      const from = last.type.name === 'paragraph' && !last.content.size ? end - last.nodeSize : end
      editor.view.dispatch(closeHistory(tr.replaceWith(from, end, added.content)).setMeta('source', 'imported'))
    } catch (err) {
      setError(err.message)
    } finally {
      setImporting(false)
    }
  }

  return (
    <div className={`${BOX} ${marks ? 'quote-marks' : ''} ${disabled ? 'opacity-60' : ''}`}>
      {/* While someone is writing, the tools go over a series story's own sticky bar (z-40). */}
      <div className="@container sticky top-18 z-10 group-focus-within/box:z-41 rounded-t-md bg-[var(--color-surface)]">
        <Toolbar
          editor={editor}
          kind={kind}
          marks={marks}
          disabled={disabled}
          importing={importing}
          onImport={importFile}
          linking={linking}
          onLink={() => setLinking(!linking)}
        >
          {kind === 'ritual' && <TextSize index={sizeIndex} onChoose={setSizeIndex} disabled={disabled} />}
        </Toolbar>
        {linking && editor && <LinkBar editor={editor} onClose={() => setLinking(false)} />}
      </div>
      {error && <p role="alert" className="px-5 pt-4 text-[var(--color-ember)]">{error}</p>}
      <EditorContent
        editor={editor}
        className="text-editor-body prose-book prose max-w-none!"
        style={{ '--rows': rows, ...(kind === 'ritual' && { fontSize: `${SIZES[sizeIndex].px}px` }) }}
      />
    </div>
  )
}

function PlainBox({ id, label, value, onChange, placeholder, rows, disabled, onReady }) {
  const box = useRef(null)
  useEffect(() => { onReady?.(() => box.current.focus()) }, [])
  return (
    <div className={`${BOX} ${disabled ? 'opacity-60' : ''}`}>
      <p className="rounded-t-md bg-[var(--color-surface)] px-5 py-3 text-sm text-[var(--color-ash)]">
        This text has a table, picture or web code the editor can’t show, so you’re seeing its Markdown. Nothing is lost.
      </p>
      <textarea
        ref={box}
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value, classifyInput(e, value))}
        placeholder={placeholder}
        rows={Math.max(rows, 10)}
        disabled={disabled}
        aria-label={label || placeholder || 'Your text'}
        className="block w-full resize-y bg-transparent px-5 py-5 text-lg leading-relaxed text-[var(--color-bone)] focus:outline-none"
      />
    </div>
  )
}

export default function TextEditor({ kind = 'comment', value = '', onChange, rows = 5, ...rest }) {
  // A Ritual entry's page keeps every line break; the others turn lines of prose into paragraphs.
  const splitProse = kind !== 'ritual'
  const read = (text) => markdownToDoc(text, editorSchema(kind), { splitProse })
  const [shown, setShown] = useState(() => ({ value, doc: read(value) }))
  // Not what this box last reported, so the page has put other text in.
  if (value !== shown.value) setShown({ value, doc: read(value) })

  // `reread`: the box could not take this in itself (an imported table), so show it afresh.
  const report = (markdown, change, reread = false) => {
    setShown((was) => ({ value: markdown, doc: reread ? read(markdown) : was.doc }))
    onChange?.(markdown, change)
  }

  return shown.doc
    ? <VisualBox {...rest} kind={kind} doc={shown.doc} rows={rows} splitProse={splitProse} onChange={report} />
    : <PlainBox {...rest} value={value} rows={rows} onChange={report} />
}
