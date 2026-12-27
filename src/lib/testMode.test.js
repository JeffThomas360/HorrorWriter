import { afterEach, describe, expect, it } from 'vitest'
import { isPlaywrightTest, PLAYWRIGHT_ENV } from './testMode'

describe('isPlaywrightTest', () => {
  afterEach(() => {
    delete globalThis.__PLAYWRIGHT_TEST__
  })

  it('is false when the build-time flag is absent (production, vitest)', () => {
    expect(isPlaywrightTest()).toBe(false)
  })

  it('is true only for the literal true the define injects', () => {
    globalThis.__PLAYWRIGHT_TEST__ = true
    expect(isPlaywrightTest()).toBe(true)
    globalThis.__PLAYWRIGHT_TEST__ = 'true'
    expect(isPlaywrightTest()).toBe(false)
  })
})

describe('PLAYWRIGHT_ENV', () => {
  it('points every service at a host that can never resolve', () => {
    const urls = Object.entries(PLAYWRIGHT_ENV).filter(([key]) => key.endsWith('_URL'))
    expect(urls.length).toBeGreaterThan(0)
    for (const [key, url] of urls) expect(new URL(url).hostname, key).toMatch(/\.invalid$/)
  })
})
