/**
 * True only under Playwright's dev server, where pages skip their server-side
 * database lookups so the browser-side mocks are the only data source.
 *
 * The flag is baked in by astro.config (`vite.define`) from PLAYWRIGHT_TEST,
 * not read from process.env here: the Cloudflare adapter renders pages inside
 * workerd, where the host shell's environment is not visible, so an env check
 * in a page is always false and its lookups hit the live database. Production
 * builds compile this to `false`.
 */
export function isPlaywrightTest() {
  return typeof __PLAYWRIGHT_TEST__ !== 'undefined' && __PLAYWRIGHT_TEST__ === true
}

/**
 * The services the app is compiled against under Playwright. `.invalid` is reserved and never
 * resolves (RFC 2606), so a request that no mock answers fails in the browser, or in a page's
 * server code, and cannot reach the live project.
 *
 * astro.config bakes these in with `vite.define`, which outranks process.env and every .env file,
 * so the live values in wrangler.toml can never win.
 */
export const PLAYWRIGHT_ENV = {
  VITE_SUPABASE_URL: 'https://supabase-mock.invalid',
  VITE_SUPABASE_ANON_KEY: 'playwright-anon-key',
  VITE_TRANSCRIBE_URL: 'https://transcribe-mock.invalid',
}
