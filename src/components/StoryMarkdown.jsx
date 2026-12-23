import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkBreaks from 'remark-breaks'
import rehypeRaw from 'rehype-raw'
import remarkProseParagraphs from '../lib/remarkProseParagraphs'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'

// Story bodies are author-supplied and read by everyone, so raw HTML is parsed
// (for the editor's <u> and <mark>) and then sanitized against GitHub's schema.
// Sanitize must run AFTER rehype-raw, or the raw nodes it creates skip it.
const storySchema = {
  ...defaultSchema,
  tagNames: [...defaultSchema.tagNames, 'u', 'mark'],
}

export const storyRehypePlugins = [rehypeRaw, [rehypeSanitize, storySchema]]

// A drop cap needs a plain Latin capital to enlarge and enough prose to wrap
// round it. A story that opens on a quote mark, a dash, a number, emphasis or a
// short line opens plain; chapter headings above the first line are skipped.
// Checked line by line: one pattern across the whole story could be made to
// backtrack for minutes by a crafted run of headings.
const HEADING = /^\s*#{1,6}/
const OPENING_CAPITAL = /^(?=\p{Lu})\p{Script=Latin}/u
function suitsDropCap(content) {
  const opening = content.split('\n').find((line) => line.trim() && !HEADING.test(line))
  const text = opening?.trimStart() ?? ''
  return text.length > 320 && OPENING_CAPITAL.test(text)
}

const DROP_CAP = [
  'supports-[(initial-letter:3)_or_(-webkit-initial-letter:3)]:[&>p:first-of-type]:first-letter:font-display',
  'supports-[(initial-letter:3)_or_(-webkit-initial-letter:3)]:[&>p:first-of-type]:first-letter:font-medium',
  'supports-[(initial-letter:3)_or_(-webkit-initial-letter:3)]:[&>p:first-of-type]:first-letter:mr-[0.35em]',
  'supports-[(initial-letter:3)_or_(-webkit-initial-letter:3)]:[&>p:first-of-type]:first-letter:[-webkit-initial-letter:3]',
  'supports-[(initial-letter:3)_or_(-webkit-initial-letter:3)]:[&>p:first-of-type]:first-letter:[initial-letter:3]',
].join(' ')

/**
 * Classes for the element around a story that make its first letter a drop cap,
 * or '' when the opening does not suit one. Three lines deep at any reader size,
 * font and line height; browsers without initial-letter show the plain letter.
 */
export function dropCapClass(content) {
  return suitsDropCap(content || '') ? DROP_CAP : ''
}

export default function StoryMarkdown({ content }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkProseParagraphs, remarkBreaks]} rehypePlugins={storyRehypePlugins}>
      {content || ''}
    </ReactMarkdown>
  )
}
