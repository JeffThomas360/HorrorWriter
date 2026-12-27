// The editor writes Underline and Highlight as <u> and <mark>, which Markdown has no
// marks of its own for. Stories go through a full HTML parser and a sanitiser
// (StoryMarkdown), about 50 KB that a forum page does not otherwise need. This plugin
// understands those two tags and nothing else: any other HTML stays visible as text.
//
// It wraps each piece of text between the tags on its own, so a selection that ran
// across bold text or several paragraphs works, as it does in the editor's Preview.

const TAG = /^\s*<(\/?)(u|mark)>\s*$/i

export default function remarkUnderlineHighlight() {
  return (tree) => {
    const open = new Set()
    const wrap = (node) =>
      [...open].reduceRight((inner, tag) => ({ type: 'formatted', data: { hName: tag }, children: [inner] }), node)
    const walk = (parent) => {
      parent.children = parent.children.flatMap((child) => {
        if (child.type === 'html') {
          const [, closing, name] = TAG.exec(child.value) ?? []
          if (!name) return [child]
          if (closing) open.delete(name.toLowerCase())
          else open.add(name.toLowerCase())
          return []
        }
        if (child.children) walk(child)
        return [child.type === 'text' || child.type === 'inlineCode' ? wrap(child) : child]
      })
    }
    walk(tree)
  }
}
