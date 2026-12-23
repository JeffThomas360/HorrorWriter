import { useState, useRef, useMemo } from 'react'
import StoryMarkdown from './StoryMarkdown'
import { parseFileToMarkdown } from '../lib/fileParser'

const TOOL_BTN =
  'flex h-10 min-w-10 items-center justify-center rounded-md text-base text-[var(--color-ash)] transition-colors hover:bg-[var(--color-raised)] hover:text-[var(--color-bone)] cursor-pointer disabled:pointer-events-none disabled:opacity-30'
const AREA =
  'md-textarea block w-full bg-transparent px-5 py-5 text-lg leading-relaxed text-[var(--color-bone)] placeholder:text-[var(--color-ash)] placeholder:opacity-85 focus:outline-none disabled:cursor-not-allowed'

function ToolButton({ label, onClick, disabled, children, className = '' }) {
  return (
    <span className="group/tip relative inline-flex">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        className={`${TOOL_BTN} ${className}`}
      >
        {children}
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute -top-9 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-md bg-[var(--color-bone)] px-2.5 py-1 text-xs text-[var(--color-void)] opacity-0 transition-opacity duration-100 group-hover/tip:opacity-100"
      >
        {label}
      </span>
    </span>
  )
}

const VIEWS = [
  { id: 'write', label: 'Write' },
  { id: 'split', label: 'Split view' },
  { id: 'preview', label: 'Preview' },
]

export default function MarkdownEditor({
  value = '',
  onChange,
  placeholder = 'Start writing…',
  rows = 10,
  disabled = false,
}) {
  const [viewMode, setViewMode] = useState('write') // 'write' | 'split' | 'preview'
  const [isUploading, setIsUploading] = useState(false)
  const [uploadError, setUploadError] = useState(null)

  const fileInputRef = useRef(null)
  const textareaRef = useRef(null)

  const wordCount = useMemo(() => {
    if (!value || typeof value !== 'string') return 0
    const matches = value.trim().match(/\S+/g)
    return matches ? matches.length : 0
  }, [value])

  const insertText = (before, after = '') => {
    if (!textareaRef.current) return
    const el = textareaRef.current
    const start = el.selectionStart
    const end = el.selectionEnd
    const text = el.value
    const selectedText = text.substring(start, end)
    
    const newText = text.substring(0, start) + before + selectedText + after + text.substring(end)
    onChange({ target: { value: newText } })
    
    // Focus and restore cursor
    setTimeout(() => {
      el.focus()
      el.setSelectionRange(start + before.length, end + before.length)
    }, 0)
  }

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    
    setIsUploading(true)
    setUploadError(null)
    try {
      const markdown = await parseFileToMarkdown(file)
      const newText = value ? value + '\n\n' + markdown : markdown
      onChange({ target: { value: newText } })
    } catch (err) {
      setUploadError(err.message)
    } finally {
      setIsUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const isEditorDisabled = disabled || viewMode === 'preview'

  return (
    <div
      className={`md-editor w-full rounded-md border border-[var(--color-line-hi)] bg-[color-mix(in_srgb,var(--color-void)_70%,black)] transition-colors focus-within:border-[var(--color-ember)] ${disabled ? 'opacity-60' : ''}`}
    >
      <div className="md-toolbar flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-t-md bg-[var(--color-surface)] p-2">
        <div className="md-tools flex items-center flex-wrap">
          {/* Text Styling */}
          <ToolButton label="Bold (**text**)" onClick={() => insertText('**', '**')} disabled={isEditorDisabled}>
            <span className="font-bold">B</span>
          </ToolButton>
          <ToolButton label="Italic (*text*)" onClick={() => insertText('*', '*')} disabled={isEditorDisabled}>
            <span className="italic">I</span>
          </ToolButton>
          <ToolButton label="Underline (<u>text</u>)" onClick={() => insertText('<u>', '</u>')} disabled={isEditorDisabled}>
            <span className="underline">U</span>
          </ToolButton>
          <ToolButton label="Strikethrough (~~text~~)" onClick={() => insertText('~~', '~~')} disabled={isEditorDisabled}>
            <span className="line-through">S</span>
          </ToolButton>
          <ToolButton label="Highlight (<mark>text</mark>)" onClick={() => insertText('<mark>', '</mark>')} disabled={isEditorDisabled}>
            <span className="rounded-xs bg-[var(--color-ember)]/30 px-1 font-semibold text-[var(--color-ember)]">H</span>
          </ToolButton>

          <div className="md-divider mx-0.5 h-5 w-px bg-[var(--color-line-hi)]" />

          {/* Headings */}
          <ToolButton label="Heading 1 (#)" onClick={() => insertText('# ')} disabled={isEditorDisabled}>
            <span className="font-semibold">H1</span>
          </ToolButton>
          <ToolButton label="Heading 2 (##)" onClick={() => insertText('## ')} disabled={isEditorDisabled}>
            <span className="font-semibold">H2</span>
          </ToolButton>
          <ToolButton label="Heading 3 (###)" onClick={() => insertText('### ')} disabled={isEditorDisabled}>
            <span className="font-semibold">H3</span>
          </ToolButton>

          <div className="md-divider mx-0.5 h-5 w-px bg-[var(--color-line-hi)]" />

          {/* Scene break, dialogue dash, quote */}
          <ToolButton label="Scene Break (* * *)" onClick={() => insertText('\n\n* * *\n\n')} disabled={isEditorDisabled}>
            ***
          </ToolButton>
          <ToolButton label="Dialogue Em-Dash (—)" onClick={() => insertText('— ')} disabled={isEditorDisabled}>
            <span className="font-bold">—</span>
          </ToolButton>
          <ToolButton label="Blockquote (>)" onClick={() => insertText('> ')} disabled={isEditorDisabled}>
            &ldquo;
          </ToolButton>

          <div className="md-divider mx-0.5 h-5 w-px bg-[var(--color-line-hi)]" />

          {/* Lists & Links */}
          <ToolButton label="Bullet List" onClick={() => insertText('- ')} disabled={isEditorDisabled}>
            •
          </ToolButton>
          <ToolButton label="Numbered List" onClick={() => insertText('1. ')} disabled={isEditorDisabled}>
            1.
          </ToolButton>
          <ToolButton label="Code" onClick={() => insertText('`', '`')} disabled={isEditorDisabled}>
            {'</>'}
          </ToolButton>
          <ToolButton label="Link" onClick={() => insertText('[', '](https://)')} disabled={isEditorDisabled}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
            </svg>
          </ToolButton>

          {/* File Import */}
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileChange}
            accept=".txt,.md,.markdown,.docx"
            className="hidden"
          />
          <ToolButton
            label="Import .txt, .md, or .docx"
            onClick={() => fileInputRef.current?.click()}
            disabled={isEditorDisabled || isUploading}
            className="gap-2 px-3"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3v12M7 10l5 5 5-5M4 20h16" />
            </svg>
            {isUploading ? 'Parsing…' : 'Import'}
          </ToolButton>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="hidden md:inline text-xs text-[var(--color-ash)]">
            {wordCount.toLocaleString()} {wordCount === 1 ? 'word' : 'words'}
          </span>
          <div className="md-modes flex gap-1">
            {VIEWS.map((v) => (
              <button key={v.id} type="button" onClick={() => setViewMode(v.id)} aria-pressed={viewMode === v.id} className="chip">
                {v.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {uploadError && (
        <div className="md-error px-5 pt-4 text-[var(--color-ember)]">
          {uploadError}
        </div>
      )}

      {/* Editor Content Area */}
      {viewMode === 'write' && (
        <textarea
          ref={textareaRef}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          rows={rows}
          disabled={disabled}
          aria-label={placeholder}
          className={`${AREA} resize-y`}
        />
      )}

      {viewMode === 'preview' && (
        <div
          className={`md-preview prose-book prose max-w-none! overflow-y-auto px-5 py-5 ${
            rows >= 10 ? 'min-h-[18rem]' : 'min-h-[10rem]'
          }`}
        >
          {value ? (
            <StoryMarkdown content={value} />
          ) : (
            <span className="text-[var(--color-ash)]">Nothing to preview yet… speak into the dark.</span>
          )}
        </div>
      )}

      {viewMode === 'split' && (
        <div className="md-split-grid w-full min-h-[18rem]">
          <div className="border-b md:border-b-0 md:border-r border-[var(--color-line)]">
            <textarea
              ref={textareaRef}
              value={value}
              onChange={onChange}
              placeholder={placeholder}
              rows={rows}
              disabled={disabled}
              aria-label={placeholder}
              className={`${AREA} h-full resize-none`}
            />
          </div>
          <div className="md-preview prose-book prose max-w-none! overflow-y-auto px-5 py-5">
            {value ? (
              <StoryMarkdown content={value} />
            ) : (
              <span className="text-[var(--color-ash)]">Live preview renders here as you type…</span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

