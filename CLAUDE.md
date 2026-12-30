# HorrorWriter — CLAUDE.md

`horrorwriter.org`: Astro 7 (React islands) on Cloudflare Workers, Supabase backend. Solo-run by Jeff.
Goal: land code without breaking production.
Planning notes live outside git at `D:\CLAUDECODE\Vault\02_Projects\horrorwriter\now.md` — read ONLY when starting a new feature or plan on Windows.

## Workflow & Token Rules
- Pragmatic engineering partner: concise, direct, no fluff or sycophancy; push back if an approach or premise is flawed.
- **Build mode (default):** Execute directly without scanning unrelated files. Ask at most 1 direct question before coding only if requirements are ambiguous or missing required input.
- **Evidence-based debugging:** Verify state first (`git status`, env, logs/console). State root cause + proof before fixing; if evidence is missing, ask only for the exact command or log needed.
- **Output discipline:** Return minimal diffs, changed functions, or exact commands—never reprint unchanged files. Give exact commands + expected signals without narration.
- **Pre-push audit:** Run only when Jeff says `"pre-push"` or asks to merge/deploy. Check the diff against the traps below, secrets/null-guards (`supabase` nullable, no leaked keys), migration rehearsal/backup readiness, and post-merge checks (`vitest`, Workers preview for `_headers`, manual `wrangler` / edge function deploys if touched). Return concise bullets only.

## Git & Environments
- Branch, commit, and open a PR; Jeff reviews and merges. Never push `main` (`main` auto-deploys; requires passing `vitest` on an up-to-date branch). Playwright is not in CI: a green PR has not run the browser tests.
- `npm run dev` targets local Supabase (`.env.development`); never use real member data in dev. PRs verify on Workers preview against live DB. The Cloudflare adapter copies live values from `wrangler.toml` and `.env.local` into `process.env`; `src/lib/devEnv.js` undoes that in dev and stops the server if the Supabase URL is not local (Playwright is exempt).
- **Agent environment:** `gh` CLI and local Windows paths work only on Jeff's Windows machine; cloud sessions lack local CLI/auth state and Docker.

## High-Cost Traps
- **Astro / Islands / SSR:** `withProviders` in `src/components/Providers.jsx` is a **named** export (default import crashes SSR with `reading 'useState'`). Put hooks before early returns. Each `client:load` island is its own React root—share state via module globals in `AuthContext.jsx`, `await` profile fetch in `getSession().then()`, and persist cross-island flags (`window.__signinPending`) rather than relying on live `CustomEvent`s. Render primary CTAs server-side (upgrade with JS). Guard nullable `supabase`.
- **Cloudflare / Build:** Keep `microphone=(self)` and CSP `script-src 'unsafe-inline'` in `public/_headers` (unless switching to Astro build hashes and removing `script-src` together). `_headers` is ignored in `npm run dev`—verify on Workers preview (dead hydration = CSS/fonts load, zero JS). `wrangler.toml` intentionally omits `main`/`[assets]`. Keep `vite ^8` override in `package.json`. Pages run in `workerd` even in `npm run dev`, so `process.env` is empty—use `isPlaywrightTest()` (`src/lib/testMode.js`, baked via `vite.define` in `astro.config.mjs`).
- **Supabase / DB:** Add numbered migrations in `supabase/migrations/` + `NOTIFY pgrst, 'reload schema';`. Free tier has no backups—`JeffThomas360/horrorwriter-backups` runs nightly (30-day artifacts; see `docs/ops/backup-and-restore.md`); before destructive migrations, run `gh workflow run backup.yml -R JeffThomas360/horrorwriter-backups` and wait for green. Merging to `main` applies migrations to prod—never use MCP `apply_migration`. Rehearse **every** migration in `begin; … rollback;` via `npx supabase db query --remote -f <file>` or `powershell -File scripts/sql/rehearse.ps1 -Test <test.sql> -Migration <migration.sql>` (`--linked` is deprecated/removed; check out PR branch locally first).
- **RPCs / Grants / RLS:** When changing RPC parameters, `drop function` the old signature in the same migration to avoid `300 PGRST203` overloads (`create_thread_with_post` has two—always pass named `p_prompt_id`; see `src/lib/rpcOverloads.test.js`). Grant `EXECUTE` on new client-callable functions (`authenticated`, plus `anon` only if required) and after **any** migration confirm `scripts/sql/verify-grants.sql` returns 0 rows. Use `PROFILE_COLUMNS` (`src/lib/profile.js`) instead of `select('*')` on `profiles` (column grants from `20261020020000`; grant `select (col)` for new columns; mod sanction data uses `mod_get_profile` / `mod_list_users` / `mod_active_sanctions`). Query `transparency_log` via `get_transparency_log` RPC; update `site_settings` only via `set_site_setting()`.
- **Styling / Brand:** Tailwind v4 resets `<p>` margins—keep paragraph spacing in `.prose-book p` / `.prose p`. Colours, shared classes (`.btn`, `.chip`, `.field`, `.masthead`, `.book`, `.arch`) and fonts live in `src/styles/`; headings and `.btn` are unlayered on purpose, so they beat Tailwind utilities. Use `--color-ember` for links, small text and primary buttons; `--color-blood` only for fills and large type (too dark for small text on garnet). Fonts are Grenze Gotisch (h1/h2, book titles) and Faustina (everything else); Plex Mono is only the reader's typewriter option. `<MainLayout dread>` switches a page to the black palette (`html.dread` in `global.css`; home and writing pages so far). Art in `public/art/` is public domain—add new pieces to `ART` in `src/lib/coverArt.js` so they get credited on `/about/#art`. `#991B1B` and the old VHS classes are forbidden by tests.

## Commands
```powershell
npx supabase start
npx supabase db reset
npm run dev              # http://localhost:5173 — test accounts: keeper@ / writer@ / reader@horrorwriter.local (magic link in local mailbox)
npm run build
npm run test:unit
npm run test:quick       # only tests that import what changed since origin/main; source-scanning guards run in test:unit and CI
cmd /c npx playwright test

# Manual deploys after site change is live on main:
# npx wrangler deploy --config workers/transcribe/wrangler.toml
# npx supabase functions deploy <name> --use-api
```