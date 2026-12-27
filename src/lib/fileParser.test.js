import { describe, it, expect, vi } from 'vitest'
import JSZip from 'jszip'
import { parseFileToMarkdown } from './fileParser'

// The browser's build of mammoth takes an arrayBuffer; Node's, which tests get, takes a buffer.
vi.mock('mammoth', async (original) => {
  const { default: mammoth } = await original()
  const convertToHtml = ({ arrayBuffer }, options) => mammoth.convertToHtml({ buffer: Buffer.from(arrayBuffer) }, options)
  return { default: { ...mammoth, convertToHtml } }
})

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

async function wordFile(body) {
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  zip.file('_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`)
  zip.file('word/_rels/document.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="i1" Type="${REL}/image" Target="media/a.png"/></Relationships>`)
  zip.file('word/media/a.png', PNG, { base64: true })
  zip.file('word/document.xml', `<w:document ${NS}><w:body>${body}</w:body></w:document>`)
  const bytes = await zip.generateAsync({ type: 'arraybuffer' })
  return { name: 'story.docx', arrayBuffer: async () => bytes }
}

describe('importing a Word file', () => {
  it('keeps the words and leaves its pictures out', async () => {
    const markdown = await parseFileToMarkdown(await wordFile(
      '<w:p><w:r><w:t xml:space="preserve">It was </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>never</w:t></w:r><w:r><w:t xml:space="preserve"> locked.</w:t></w:r></w:p>'
      + '<w:p><w:r><w:drawing><wp:inline><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="i1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
      + '<w:p><w:r><w:t>She ran.</w:t></w:r></w:p>',
    ))
    expect(markdown.trim()).toBe('It was **never** locked.\n\nShe ran.')
  })
})
