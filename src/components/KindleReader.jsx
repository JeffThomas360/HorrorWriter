import { useState, useEffect } from 'react'

/**
 * Focus mode: the full-screen, distraction-free reader shared by
 * Library stories (ReadStory) and Ritual entries in the Forum (ThreadView).
 * Readers never see the word "Kindle" (Amazon's trademark); it survives only
 * in internal names (KindleReader, useKindlePrefs, .kindle-* classes, hw_kindle_* keys).
 *
 * useKindlePrefs() owns the reader's typography (persisted per browser under
 * hw_kindle_* / hw_reader_format) so the inline reader and Focus Mode agree.
 */
export function useKindlePrefs() {
  const [format, setFormatState] = useState('modern') // 'modern' | 'novel'
  const [theme, setTheme] = useState('void') // 'void' | 'sepia' | 'paper'
  const [font, setFont] = useState('bookerly') // 'bookerly' | 'literata' | 'sans' | 'mono'
  const [size, setSize] = useState(18) // 16, 18, 20, 22, 26
  const [width, setWidth] = useState('normal') // 'narrow' | 'normal' | 'wide'
  const [spacing, setSpacing] = useState('normal') // 'compact' | 'normal' | 'relaxed'

  useEffect(() => {
    try {
      const f = localStorage.getItem('hw_reader_format')
      if (f) setFormatState(f)
      const t = localStorage.getItem('hw_kindle_theme')
      if (t) setTheme(t)
      const fo = localStorage.getItem('hw_kindle_font')
      if (fo) setFont(fo)
      const sz = localStorage.getItem('hw_kindle_size')
      if (sz) {
        setSize(Number(sz))
      } else if (typeof window !== 'undefined' && window.innerWidth < 768) {
        // 18px on a 375px screen is ~30 characters a line; comfortable measure
        // is 45-75. Start narrow screens a step down; once chosen it persists.
        setSize(16)
      }
      const w = localStorage.getItem('hw_kindle_width')
      if (w) setWidth(w)
      const sp = localStorage.getItem('hw_kindle_spacing')
      if (sp) setSpacing(sp)
    } catch {
      // Ignore localStorage errors
    }
  }, [])

  const setters = { theme: setTheme, font: setFont, size: setSize, width: setWidth, spacing: setSpacing }

  function update(key, value) {
    setters[key](value)
    try {
      localStorage.setItem(`hw_kindle_${key}`, String(value))
    } catch {}
  }

  function setFormat(mode) {
    setFormatState(mode)
    try {
      localStorage.setItem('hw_reader_format', mode)
    } catch {}
  }

  return { format, theme, font, size, width, spacing, update, setFormat }
}

// The two light themes re-point the site's colour tokens, so everything drawn
// inside the reader (bold text, lists, buttons, rules) turns dark-on-light with
// the page. The dark theme uses the site's own colours.
const THEMES = {
  void: { label: 'Dark', ground: '#1C040B' },
  sepia: {
    label: 'Sepia',
    ground: '#EBD8B7',
    tokens: {
      colorScheme: 'light',
      '--color-void': '#EBD8B7', '--color-surface': '#DFC9A3', '--color-raised': '#D2B98E',
      '--color-line': '#D3C4B4', '--color-line-hi': '#8F7B68',
      '--color-bone': '#2B231D', '--color-ash': '#5C4E43', '--color-ember': '#8A2B1D', '--color-upside': '#2F5F50',
    },
  },
  paper: {
    label: 'Light',
    ground: '#FAF9F6',
    tokens: {
      colorScheme: 'light',
      '--color-void': '#FAF9F6', '--color-surface': '#EFEDE6', '--color-raised': '#E2DFD5',
      '--color-line': '#D6D2C6', '--color-line-hi': '#827C72',
      '--color-bone': '#1A1A1A', '--color-ash': '#4A4A4A', '--color-ember': '#9C1B2C', '--color-upside': '#2A5C4C',
    },
  },
}

const FONTS = [
  { id: 'bookerly', label: 'House serif' },
  { id: 'literata', label: 'Classic serif' },
  { id: 'sans', label: 'Clean sans' },
  { id: 'mono', label: 'Typewriter' },
]
const WIDTHS = [
  { id: 'narrow', label: 'Narrow' },
  { id: 'normal', label: 'Normal' },
  { id: 'wide', label: 'Wide' },
]
const SPACINGS = [
  { id: 'compact', label: 'Compact' },
  { id: 'normal', label: 'Normal' },
  { id: 'relaxed', label: 'Relaxed' },
]
const FORMATS = [
  { id: 'modern', label: 'Modern' },
  { id: 'novel', label: 'Novel' },
]

function Setting({ label, children }) {
  return (
    <fieldset>
      <legend className="mb-2 text-xs text-[var(--color-ash)]">{label}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  )
}

// The light themes force dark text on every button in the bars, so a pressed
// choice has to insist on its own colour.
function Choice({ pressed, onClick, className = '', children }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`chip inline-flex items-center gap-2 px-3.5! aria-pressed:text-[var(--color-void)]! ${className}`}
    >
      {children}
    </button>
  )
}

/**
 * Props:
 *  prefs       from useKindlePrefs()
 *  onExit      leave Focus Mode (also bound to Esc)
 *  hudTitle    centred in the top bar
 *  eyebrow     the byline under the title ("A story by …")
 *  title, lede header text; title may be omitted
 *  children    the prose
 *  endNote     optional node under "The end" (e.g. copyright)
 *  exitLabel   label for the end-of-text exit button
 *  footerLeft  bottom-left HUD text (author)
 *  wordCount   drives the minutes-left estimate
 *  onNext, nextLabel  optional "read the next one" button at the end
 */
export default function KindleReader({
  prefs, onExit, hudTitle, eyebrow, title, lede, children, endNote = null,
  exitLabel = 'Exit focus mode', footerLeft, wordCount = 0, onNext, nextLabel,
}) {
  const [showSettings, setShowSettings] = useState(false)
  const [scrollPercent, setScrollPercent] = useState(0)

  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        setShowSettings(false)
        onExit()
      }
      if ((e.key === 't' || e.key === 'T') && !showSettings) {
        const themes = ['void', 'sepia', 'paper']
        prefs.update('theme', themes[(themes.indexOf(prefs.theme) + 1) % themes.length])
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [prefs, showSettings, onExit])

  useEffect(() => {
    const el = document.getElementById('kindle-viewport')
    if (!el) return
    el.scrollTop = 0
    setScrollPercent(0)
    function handleScroll() {
      const max = el.scrollHeight - el.clientHeight
      if (max > 0) setScrollPercent(Math.min(100, Math.max(0, Math.round((el.scrollTop / max) * 100))))
    }
    el.addEventListener('scroll', handleScroll)
    return () => el.removeEventListener('scroll', handleScroll)
  }, [title])

  // Unify with readMinutes() in src/lib/readMinutes.js (~230 words/min) so Focus Mode
  // agrees with the Library card, the story header, and the Publish manuscript bar.
  const totalMins = Math.max(1, Math.round(wordCount / 230))
  const remainingMins = Math.max(0, Math.ceil(totalMins * (1 - scrollPercent / 100)))

  return (
    <div
      id="kindle-viewport"
      className={`kindle-immersive-mode kindle-theme-${prefs.theme} kindle-font-${prefs.font} kindle-leading-${prefs.spacing}`}
      style={THEMES[prefs.theme]?.tokens}
    >
      <header className="kindle-hud fixed top-0 inset-x-0 h-16 z-50 flex items-center justify-between gap-4 px-4 sm:px-8 backdrop-blur-md">
        <button
          type="button"
          onClick={() => {
            setShowSettings(false)
            onExit()
          }}
          className="btn"
          title="Exit focus mode (or press Esc)"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M19 12H5M11 6l-6 6 6 6" />
          </svg>
          Exit focus
        </button>

        <div className="hidden md:block max-w-md truncate text-center">{hudTitle}</div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setShowSettings(!showSettings)}
            className="btn"
            title="Typography & Theme Settings (Aa)"
          >
            Aa
            <span className="hidden sm:inline">Theme and type</span>
          </button>

          {showSettings && (
            <div className="absolute right-0 top-14 z-50 w-[min(25rem,calc(100vw-2rem))] max-h-[calc(100vh-8.5rem)] overflow-y-auto rounded-md border border-[var(--color-line)] bg-[var(--color-void)] p-5 text-[var(--color-bone)] shadow-2xl">
              <div className="mb-4 flex items-center justify-between gap-4">
                <h3 className="text-xl">Reader settings</h3>
                <button
                  type="button"
                  onClick={() => setShowSettings(false)}
                  aria-label="Close settings"
                  className="flex h-10 w-10 items-center justify-center rounded-full cursor-pointer hover:bg-[var(--color-raised)]"
                >
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>

              <div className="flex flex-col gap-5">
                <Setting label="Theme">
                  {Object.entries(THEMES).map(([id, t]) => (
                    <Choice key={id} pressed={prefs.theme === id} onClick={() => prefs.update('theme', id)}>
                      <span aria-hidden="true" className="h-5 w-5 rounded-full border border-[var(--color-line-hi)]" style={{ background: t.ground }} />
                      {t.label}
                    </Choice>
                  ))}
                </Setting>

                <Setting label="Font">
                  {FONTS.map((f) => (
                    <Choice key={f.id} pressed={prefs.font === f.id} onClick={() => prefs.update('font', f.id)} className={`kindle-font-${f.id}`}>
                      {f.label}
                    </Choice>
                  ))}
                </Setting>

                <Setting label="Text size">
                  {[16, 18, 20, 22, 26].map((sz) => (
                    <Choice key={sz} pressed={prefs.size === sz} onClick={() => prefs.update('size', sz)}>{sz}</Choice>
                  ))}
                </Setting>

                <Setting label="Column width">
                  {WIDTHS.map((w) => (
                    <Choice key={w.id} pressed={prefs.width === w.id} onClick={() => prefs.update('width', w.id)}>{w.label}</Choice>
                  ))}
                </Setting>

                <Setting label="Line height">
                  {SPACINGS.map((sp) => (
                    <Choice key={sp.id} pressed={prefs.spacing === sp.id} onClick={() => prefs.update('spacing', sp.id)}>{sp.label}</Choice>
                  ))}
                </Setting>

                <Setting label="Paragraphs">
                  {FORMATS.map((f) => (
                    <Choice key={f.id} pressed={prefs.format === f.id} onClick={() => prefs.setFormat(f.id)}>{f.label}</Choice>
                  ))}
                </Setting>
              </div>
            </div>
          )}
        </div>
      </header>

      <main
        className={`kindle-width-${prefs.width} mx-auto pt-12 pb-24`}
        style={{ fontSize: `${prefs.size}px` }}
      >
        <div className="mb-14">
          {title && (
            <h1 className={`${title.length > 40 ? 'text-5xl md:text-6xl' : 'text-6xl md:text-8xl'} [overflow-wrap:anywhere]`}>{title}</h1>
          )}
          {lede && <p className="mt-6 text-xl">{lede}</p>}
          {eyebrow && <p className="mt-4 text-base">{eyebrow}</p>}
        </div>

        {children && (
          // Paragraphs carry their own font-family in the shared prose styles;
          // here they take the reader's choice from the page around them.
          <article className={`prose-book prose max-w-none! [&_p]:[font-family:inherit]! ${prefs.format === 'novel' ? 'format-novel' : ''}`}>
            {children}
          </article>
        )}

        <div className="mt-20 text-center text-base">
          <p className="font-display text-4xl mb-5">The end</p>
          {endNote}
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                setShowSettings(false)
                onExit()
              }}
              className="btn"
            >
              {exitLabel}
            </button>
            {onNext && (
              <button type="button" onClick={onNext} className="btn btn-primary">
                {nextLabel || 'Next'}
              </button>
            )}
          </div>
        </div>
      </main>

      <footer className="kindle-hud fixed bottom-0 inset-x-0 h-11 z-50 flex items-center justify-between gap-4 px-4 sm:px-8 backdrop-blur-md text-xs select-none">
        <div className="truncate max-w-[40%]">{footerLeft}</div>

        <div className="flex items-center gap-3">
          <div className="hidden sm:block w-36 h-1 bg-[var(--color-line)] rounded-full overflow-hidden">
            <div className="h-full bg-[var(--color-ember)]" style={{ width: `${scrollPercent}%` }} />
          </div>
          {scrollPercent}%
        </div>

        <div className="text-right">
          {remainingMins === 0 ? 'Complete' : `~${remainingMins} min left`}
        </div>
      </footer>
    </div>
  )
}
