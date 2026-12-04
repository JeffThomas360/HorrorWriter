import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const css = () => readFileSync(join(__dirname, 'global.css'), 'utf8')
const layout = () => readFileSync(join(__dirname, '..', 'layouts', 'MainLayout.astro'), 'utf8')

// The VHS page-load sweep, scanlines and glows were removed in the simplification pass.
// These keep them from drifting back in.
describe('no VHS motion or overlays', () => {
  it('has no signal-lock sweep in the stylesheet or the layout', () => {
    expect(css()).not.toMatch(/vhs-signal|vhsSignalBloom|vhsSweepDown|vhs-scanlines/)
    expect(layout()).not.toMatch(/vhs-signal/)
  })

  it('stops animate-pulse under prefers-reduced-motion', () => {
    const blocks = css().split(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/).slice(1)
    expect(blocks.some((b) => /\.animate-pulse\s*\{\s*animation:\s*none/.test(b.split(/\n\}/)[0]))).toBe(true)
  })
})
