// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { assertLocalSupabase, devEnv } from './devEnv.js'

// Named through variables: `astro dev` scans every file in src/ for packages to bundle, and
// bundling the adapter (it brings in wrangler) stops the dev server from starting.
const [ADAPTER, VITE] = ['@astrojs/cloudflare', 'vite']
const { default: cloudflare } = await import(ADAPTER)
const { loadEnv } = await import(VITE)

const ROOT = new URL('../../', import.meta.url)
const LOCAL = 'http://127.0.0.1:54321'
const REMOTE = 'https://project.supabase.co'

let saved
beforeEach(() => {
  saved = { ...process.env }
  for (const key of Object.keys(process.env)) if (/^(VITE|PUBLIC)_/.test(key)) delete process.env[key]
})
afterEach(() => {
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env, saved)
})

// Runs the setup hook the way Astro does and returns the Vite plugins it adds.
function setup(integration, command) {
  const plugins = []
  integration.hooks['astro:config:setup']({
    command,
    updateConfig: (config) => plugins.push(...(config.vite?.plugins ?? [])),
  })
  return plugins
}

describe('assertLocalSupabase', () => {
  it.each([LOCAL, 'http://localhost:54321', 'http://[::1]:54321'])('accepts %s', (url) => {
    expect(() => assertLocalSupabase({ VITE_SUPABASE_URL: url })).not.toThrow()
  })

  it.each([
    ['the live host', { VITE_SUPABASE_URL: REMOTE }],
    ['a host that only starts like a local one', { VITE_SUPABASE_URL: 'http://127.0.0.1.example.com' }],
    ['a local name in the user part', { VITE_SUPABASE_URL: 'http://localhost@example.com' }],
    ['something that is not a URL', { VITE_SUPABASE_URL: 'nonsense' }],
    ['a missing URL', {}],
    ['a remote PUBLIC_ URL, which the home page reads first', { VITE_SUPABASE_URL: LOCAL, PUBLIC_SUPABASE_URL: REMOTE }],
  ])('rejects %s', (_, env) => {
    expect(() => assertLocalSupabase(env)).toThrow(/SUPABASE_URL is not a local address/)
  })

  it('names the variable but never repeats its value', () => {
    expect(() => assertLocalSupabase({ VITE_SUPABASE_URL: REMOTE })).toThrow(expect.objectContaining({
      message: expect.not.stringContaining(REMOTE),
    }))
  })

  it('accepts the committed .env.development', () => {
    expect(() => assertLocalSupabase(parseEnv(readFileSync(new URL('.env.development', ROOT), 'utf8')))).not.toThrow()
  })
})

describe('devEnv', () => {
  it('in dev, drops client variables an adapter added and restores the ones it overwrote', () => {
    process.env.VITE_FROM_SHELL = 'shell'
    const integration = devEnv()
    setup(integration, 'dev')
    process.env.VITE_FROM_SHELL = 'adapter'
    process.env.VITE_SUPABASE_URL = REMOTE
    process.env.DEV_ENV_TEST_OTHER = 'kept'
    integration.hooks['astro:config:done']()
    expect(process.env.VITE_FROM_SHELL).toBe('shell')
    expect(process.env.VITE_SUPABASE_URL).toBeUndefined()
    expect(process.env.DEV_ENV_TEST_OTHER).toBe('kept')
  })

  it.each(['build', 'preview', 'sync'])('leaves %s alone', (command) => {
    const integration = devEnv()
    expect(setup(integration, command)).toEqual([])
    process.env.VITE_SUPABASE_URL = REMOTE
    integration.hooks['astro:config:done']()
    expect(process.env.VITE_SUPABASE_URL).toBe(REMOTE)
  })

  it('stops the dev server when Vite resolved a remote Supabase URL', () => {
    const [plugin] = setup(devEnv(), 'dev')
    expect(() => plugin.configResolved({ env: { VITE_SUPABASE_URL: REMOTE } })).toThrow(/not a local address/)
    expect(() => plugin.configResolved({ env: { VITE_SUPABASE_URL: LOCAL } })).not.toThrow()
  })

  it('lets Playwright keep its mocked remote URL', () => {
    expect(setup(devEnv({ mocked: true }), 'dev')).toEqual([])
  })

  // Dependabot merges adapter bumps unattended, so run the real adapter's hook, not a stand-in.
  it('undoes what the real Cloudflare adapter reads from wrangler.toml', () => {
    const integration = devEnv()
    setup(integration, 'dev')
    cloudflare().hooks['astro:config:done']({
      config: { root: ROOT, base: '/', build: { client: new URL('dist/client/', ROOT) } },
      buildOutput: 'server',
      setAdapter: vi.fn(),
      injectTypes: vi.fn(),
      logger: { warn: vi.fn(), debug: vi.fn(), info: vi.fn() },
    })
    integration.hooks['astro:config:done']()
    const env = loadEnv('development', fileURLToPath(ROOT), ['PUBLIC_', 'VITE_'])
    expect(() => assertLocalSupabase(env)).not.toThrow()
  })
})
