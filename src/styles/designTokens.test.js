import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const FONTS_CSS = join(__dirname, 'fonts.css')
const FONT_DIR = join(__dirname, '..', '..', 'public', 'fonts')

describe('self-hosted fonts', () => {
  const css = () => readFileSync(FONTS_CSS, 'utf8')

  it('declares exactly the approved families', () => {
    const families = new Set([...css().matchAll(/font-family:\s*'([^']+)'/g)].map((m) => m[1]))
    expect([...families].sort()).toEqual(['Faustina', 'Grenze Gotisch', 'IBM Plex Mono'])
  })

  it('loads every font from a local path, never a CDN', () => {
    const urls = [...css().matchAll(/url\(([^)]+)\)/g)].map((m) => m[1].replace(/['"]/g, ''))
    expect(urls.length).toBeGreaterThan(0)
    for (const url of urls) expect(url.startsWith('/fonts/')).toBe(true)
  })

  it('every referenced font file exists on disk', () => {
    const urls = [...css().matchAll(/url\(([^)]+)\)/g)].map((m) => m[1].replace(/['"]/g, ''))
    for (const url of urls) {
      expect(existsSync(join(FONT_DIR, url.replace('/fonts/', '')))).toBe(true)
    }
  })

  it('sets font-display: swap on every face', () => {
    const faces = css().split('@font-face').slice(1)
    expect(faces.length).toBeGreaterThan(0)
    for (const face of faces) expect(face).toMatch(/font-display:\s*swap/)
  })
})

const GLOBAL_CSS = join(__dirname, 'global.css')

describe('palette', () => {
  const css = () => readFileSync(GLOBAL_CSS, 'utf8')
  const token = (name) => css().match(new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, 'i'))?.[1]

  // WCAG relative luminance and contrast ratio.
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
  }

  const TEXT = ['bone', 'ash', 'ember', 'upside']
  const GROUNDS = ['void', 'surface', 'raised']
  it.each(TEXT.flatMap((t) => GROUNDS.map((g) => [t, g])))('%s text is readable on %s (4.5:1)', (text, ground) => {
    expect(contrast(token(text), token(ground))).toBeGreaterThanOrEqual(4.5)
  })

  it('the black look (html.dread) keeps text and buttons readable too', () => {
    const block = css().match(/html\.dread \{([^}]+)\}/)[1]
    const dark = (name) => block.match(new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, 'i'))?.[1] ?? token(name)
    for (const t of TEXT) for (const g of GROUNDS) expect(contrast(dark(t), dark(g))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(dark('void'), dark('ember'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(dark('bone'), dark('blood'))).toBeGreaterThanOrEqual(4.5)
  })

  it('button labels are readable on their fills', () => {
    expect(contrast(token('void'), token('ember'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(token('bone'), token('blood'))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(token('bone'), token('blood-hi'))).toBeGreaterThanOrEqual(4.5)
  })

  it('keeps the legacy aliases so existing Tailwind utilities keep resolving', () => {
    const src = css()
    for (const alias of [
      '--color-bg-primary',
      '--color-bg-surface',
      '--color-text-primary',
      '--color-text-secondary',
      '--color-accent-crimson',
    ]) {
      expect(src).toMatch(new RegExp(`${alias}\\s*:`))
    }
  })

  // 100vw counts the scrollbar: it set every band's text 7px left of the page column on Windows.
  it('sizes full-width bands from the shell, never from a bare 100vw', () => {
    const rule = css().match(/\n\.bleed\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(rule).toMatch(/width:\s*calc\(100% \+ 2 \* var\(--shell-pad\)/)
    expect(rule).not.toMatch(/width:\s*100vw/)
    const shell = css().match(/\nmain\.shell\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(shell).toMatch(/max-width:\s*var\(--shell-max\)/)
    expect(shell).toMatch(/padding:\s*\S+\s+var\(--shell-pad\)/)
  })

  it('prints badge emoji in one ink, with staff in their own', () => {
    expect(css()).toMatch(/\n\.badge-glyph\s*\{\s*filter:\s*grayscale\(1\)/)
    expect(css()).toMatch(/\n\.mod-badge \.badge-glyph\s*\{\s*filter:\s*grayscale\(1\)/)
  })

  it('stops animate-pulse under prefers-reduced-motion', () => {
    const blocks = css().split(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/).slice(1)
    expect(blocks.some((b) => /\.animate-pulse\s*\{\s*animation:\s*none/.test(b.split(/\n\}/)[0]))).toBe(true)
  })
})

// The VHS look was replaced in the 2026-12 redesign. This keeps it from drifting back in.
describe('no VHS leftovers', () => {
  it('no source file uses the old classes or fonts', () => {
    const found = walk(SRC).filter((f) => /btn-vhs|vhs-header|tape-(case|sleeve|cover)|Fraunces|Merriweather/.test(readFileSync(f, 'utf8')))
    expect(found.map((f) => relative(SRC, f))).toEqual([])
  })
})

const SRC = join(__dirname, '..')
const EXTS = ['.jsx', '.js', '.astro', '.css']

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (EXTS.some((e) => entry.name.endsWith(e)) && !entry.name.includes('.test.')) {
      out.push(full)
    }
  }
  return out
}

const BANNED = [
  { hex: '#2d2d2a', replacement: 'var(--color-line)' },
  { hex: '#991B1B', replacement: 'var(--color-blood)' },
]

// Files still carrying legacy hex values. Tasks 4-7 empty this list.
// Paths are relative to src/, with forward slashes.
const NOT_YET_MIGRATED = []

function offenders() {
  const found = new Map()
  for (const file of walk(SRC)) {
    const rel = relative(SRC, file).split('\\').join('/')
    const text = readFileSync(file, 'utf8')
    const hits = BANNED.filter((b) => new RegExp(b.hex, 'i').test(text)).map((b) => b.hex)
    if (hits.length) found.set(rel, hits)
  }
  return found
}

describe('legacy hex migration', () => {
  it('finds source files to scan', () => {
    expect(walk(SRC).length).toBeGreaterThan(20)
  })

  it('has no hardcoded legacy hex outside the allowlist', () => {
    const unexpected = [...offenders().keys()].filter((f) => !NOT_YET_MIGRATED.includes(f))
    expect(unexpected).toEqual([])
  })

  it('has no stale allowlist entries', () => {
    const dirty = offenders()
    const stale = NOT_YET_MIGRATED.filter((f) => !dirty.has(f))
    expect(stale).toEqual([])
  })
})
