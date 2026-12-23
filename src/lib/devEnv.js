/**
 * Keeps `npm run dev` on the local Supabase stack. Used by astro.config.mjs only.
 *
 * The Cloudflare adapter copies wrangler.toml `[vars]` and .env.local, which hold the live
 * site's values, into process.env. Vite ranks process.env above every .env file, so dev was
 * compiled against production no matter what .env.development said.
 */
const isClientVar = (key) => /^(VITE|PUBLIC)_/.test(key)
const clientVars = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => isClientVar(key)))

const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '[::1]']
const isLocal = (url) => URL.canParse(url ?? '') && LOCAL_HOSTS.includes(new URL(url).hostname)

/** Throws unless every Supabase URL that pages can read points at this machine. */
export function assertLocalSupabase(env) {
  const names = ['VITE_SUPABASE_URL', ...(env.PUBLIC_SUPABASE_URL ? ['PUBLIC_SUPABASE_URL'] : [])]
  for (const name of names) {
    if (isLocal(env[name])) continue
    throw new Error(
      `Dev server stopped: ${name} is not a local address, and dev must never use the live database. ` +
      'Check .env.development, .env.development.local and your shell environment.',
    )
  }
}

/**
 * Astro integration, active in `astro dev` only. It undoes the adapter's writes (Astro runs the
 * adapter's hooks before any integration's, and Vite reads the .env files after both), then
 * refuses to start if Vite still resolved a remote Supabase URL.
 *
 * `mocked` is for Playwright, which is compiled against hosts that do not exist (PLAYWRIGHT_ENV in
 * testMode.js): not local, but not the live database either.
 */
export function devEnv({ mocked = false } = {}) {
  const shell = clientVars()
  let isDev = false
  return {
    name: 'horrorwriter:dev-env',
    hooks: {
      'astro:config:setup': ({ command, updateConfig }) => {
        isDev = command === 'dev'
        if (!isDev || mocked) return
        updateConfig({
          vite: { plugins: [{ name: 'horrorwriter:local-supabase-only', configResolved: ({ env }) => assertLocalSupabase(env) }] },
        })
      },
      'astro:config:done': () => {
        if (!isDev) return
        for (const key of Object.keys(clientVars())) if (!(key in shell)) delete process.env[key]
        Object.assign(process.env, shell)
      },
    },
  }
}
