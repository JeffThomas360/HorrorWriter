import { Extension, InputRule, Mark, getSchema, textInputRule, wrappingInputRule } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Placeholder } from '@tiptap/extensions'

/**
 * What the writing box can hold, by kind:
 *   story    a manuscript or a forum thread
 *   comment  a critique or a reply
 *   ritual   a Midnight Ritual entry: bold, italic, scene break and quote only, so an
 *            entry can't carry headings, links or lists
 */

// Stored as <mark>, like underline's <u>; see remarkUnderlineHighlight.js.
const Highlight = Mark.create({
  name: 'highlight',
  parseHTML: () => [{ tag: 'mark' }],
  renderHTML: () => ['mark', 0],
  addKeyboardShortcuts() {
    return { 'Mod-Shift-h': () => this.editor.commands.toggleMark('highlight') }
  },
})

const LINE_RULES = {
  sceneBreak: () => new InputRule({
    find: /^\* \* \*$/,
    handler: ({ range, chain }) => { chain().deleteRange(range).setHorizontalRule().run() },
  }),
  // Two hyphens make a dash, except inside a web address. A third, at the start of a line,
  // still makes a scene break.
  dash: () => textInputRule({
    find: (text) => (/--$/.test(text) && !/(\/\/|www\.)\S*$/i.test(text) ? { index: text.length - 2, text: '--' } : null),
    replace: '—',
  }),
  bullets: (schema) => wrappingInputRule({ find: /^-\s$/, type: schema.nodes.bulletList }),
  numbers: (schema) => wrappingInputRule({ find: /^1\.\s$/, type: schema.nodes.orderedList }),
}

const TypingRules = Extension.create({
  name: 'typingRules',
  addOptions: () => ({ rules: [] }),
  addInputRules() {
    return this.options.rules.map((rule) => LINE_RULES[rule](this.editor.schema))
  },
})

// Fiction opens lines with "- " for speech and "1984. " for a year, so only a critique or
// reply turns them into lists as you type. A story has the list buttons.
const RULES = {
  story: ['sceneBreak', 'dash'],
  ritual: ['sceneBreak', 'dash'],
  comment: ['sceneBreak', 'dash', 'bullets', 'numbers'],
}

/** Extensions whose own shortcuts-as-you-type are kept (**bold**, "> ", "# ", "---"). */
export const INPUT_RULES = ['typingRules', 'bold', 'italic', 'strike', 'heading', 'blockquote', 'horizontalRule']

const isWebAddress = (url) => /^(https?:\/\/|www\.)/i.test(url)

const LINK = {
  openOnClick: false,
  defaultProtocol: 'https',
  // Only what is plainly an address: "the door.It opened" is a missed space, not a link.
  shouldAutoLink: isWebAddress,
}

const NOT_IN_A_RITUAL = {
  heading: false, bulletList: false, orderedList: false, listItem: false, listKeymap: false,
  code: false, codeBlock: false, strike: false, link: false, underline: false,
}

export function editorExtensions(kind, placeholder = '') {
  return [
    StarterKit.configure(kind === 'ritual' ? NOT_IN_A_RITUAL : { link: LINK }),
    ...(kind === 'ritual' ? [] : [Highlight]),
    TypingRules.configure({ rules: RULES[kind] }),
    Placeholder.configure({ placeholder }),
  ]
}

const schemas = {}
/** The schema for a kind of box, for reading Markdown before there is an editor. */
export const editorSchema = (kind) => (schemas[kind] ??= getSchema(editorExtensions(kind)))
