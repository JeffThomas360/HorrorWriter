-- Grant-surface check for SECURITY DEFINER functions in `public`.
--
-- MUST RETURN ZERO ROWS. Do not trust the migration tool's exit code.
--
-- Every row is a SECURITY DEFINER function that PostgREST publishes at
-- /rest/v1/rpc/<name> to a role that should not have it. Advisor lints
-- 0028 (anon) and 0029 (authenticated) flag the same thing, but this runs in
-- one query, after every migration, without a dashboard visit.
--
-- Why this exists: a function created for the first time gets Postgres's
-- default ACL, which is EXECUTE TO PUBLIC. `CREATE OR REPLACE` preserves an
-- existing ACL, so a lockdown survives edits -- but every NEW function starts
-- wide open. 20260702000000 locked three trigger functions; the 2026-08-19 and
-- 2026-09-08 migrations then added new ones without grants and reopened the
-- hole. This check makes that regression visible the day it happens.
--
-- The allowlist below is the complete set of client-callable SECURITY DEFINER
-- functions as of 20260910000000_lock_down_security_definer_grants.sql.
-- Adding a row here is a decision, not a fix: write down why.
--
-- Run: psql "$DATABASE_URL" -f scripts/sql/verify-grants.sql
--   or paste into the SQL editor. Zero rows = healthy.

with allow(name, role, why) as (values
  -- RLS predicates. Policies evaluate these AS THE CALLING ROLE, so anon and
  -- authenticated must keep EXECUTE or reads break site-wide. Read-only.
  ('mod_can',                 'anon',          'RLS predicate in 12 policies'),
  ('mod_can',                 'authenticated', 'RLS predicate in 12 policies'),
  ('content_visible',         'anon',          'RLS predicate in 4 policies'),
  ('content_visible',         'authenticated', 'RLS predicate in 4 policies'),
  -- INSERT WITH CHECK on books/threads/posts/book_comments (20260822000000).
  -- Only signed-in users insert, so anon is deliberately NOT here.
  ('is_banned',               'authenticated', 'INSERT WITH CHECK in 4 policies'),
  ('is_blocked_by',           'authenticated', 'INSERT WITH CHECK in 2 policies'),
  -- Public by design.
  ('get_transparency_log',    'anon',          'public moderation transparency (20260907000000)'),
  ('get_transparency_log',    'authenticated', 'public moderation transparency (20260907000000)'),
  -- Signed-in user RPC. Binds author_id to auth.uid() internally.
  ('create_thread_with_post', 'authenticated', 'atomic thread+post create, author = auth.uid()'),
  -- Moderator / Keeper RPCs. Each enforces mod_can(...) or a Keeper check
  -- internally and logs to mod_actions. anon is deliberately NOT here.
  ('resolve_report',          'authenticated', 'mod RPC, checks mod_can(handle_report, area)'),
  ('resolve_appeal',          'authenticated', 'mod RPC, checks mod_can(handle_report, area)'),
  ('resolve_storm',           'authenticated', 'mod RPC, checks mod_can(handle_report, all)'),
  ('set_content_mod_status',  'authenticated', 'mod RPC, checks mod_can(hide|screen, area)'),
  ('set_site_setting',        'authenticated', 'keeper RPC, checks mod_can(configure, all)'),
  ('set_mod_role',            'authenticated', 'keeper RPC, explicit keeper check'),
  ('set_role_badge',          'authenticated', 'keeper RPC, explicit keeper check'),
  -- Member badges (20261223000000). Recognition only; each checks mod_can(configure, all) and logs.
  ('save_member_badge',       'authenticated', 'keeper RPC, mod_can(configure, all)'),
  ('delete_member_badge',     'authenticated', 'keeper RPC, mod_can(configure, all)'),
  ('set_member_badge',        'authenticated', 'keeper RPC, mod_can(configure, all)'),
  -- Midnight Ritual (20260930000000). Keeper RPCs: each calls ritual_require_keeper()
  -- = mod_can(configure, all) and logs to mod_actions.
  ('ritual_add_prompt',        'authenticated', 'keeper RPC, mod_can(configure, all)'),
  ('ritual_edit_prompt',       'authenticated', 'keeper RPC, mod_can(configure, all)'),
  ('ritual_approve_prompt',    'authenticated', 'keeper RPC, mod_can(configure, all)'),
  ('ritual_unschedule_prompt', 'authenticated', 'keeper RPC, mod_can(configure, all)'),
  ('ritual_reject_prompt',     'authenticated', 'keeper RPC, mod_can(configure, all)'),
  -- Ritual publish (20261018000000). Binds author to auth.uid(), checks ban and
  -- that the prompt is live; get-or-creates the prompt's Crypt thread.
  ('ritual_publish_entry',     'authenticated', 'publish entry, author = auth.uid(), prompt must be live'),
  ('ritual_edit_entry',        'authenticated', 'edit own entry, author = auth.uid(), re-checks title and 100-2000 words'),
  ('ritual_start_revision',    'authenticated', 'mentor RPC, mod_can(hide, forum)'),
  ('ritual_finish_revision',   'authenticated', 'mentor RPC, mod_can(hide, forum)'),
  ('ritual_post_feedback',     'authenticated', 'private feedback, author or mod_can(hide, forum), open revision only'),
  ('ritual_mark_ready',        'authenticated', 'author marks own revision ready, author = auth.uid()'),
  ('ritual_revision_placeholders', 'anon',      'readers see which entries are under revision (author name only)'),
  ('ritual_revision_placeholders', 'authenticated', 'readers see which entries are under revision (author name only)'),
  -- Ritual vault "Keep it" (20261024000000). All bind to auth.uid(); the internal seal/collect
  -- helpers are NOT here (no client grant). restore re-verifies every server seal.
  ('ritual_vault_prepare',     'authenticated', 'reads own entry + seals it, nothing changed'),
  ('ritual_vault_commit',      'authenticated', 'archive own entry into the vault, snapshot must match'),
  ('ritual_vault_restore',     'authenticated', 'restore own vault row, every seal re-verified, sanction re-checked'),
  -- Story vault "Keep it" (20261106000000). Same shape as the Ritual vault: all bind to
  -- auth.uid(); story_vault_collect / story_vault_seal are not SECURITY DEFINER and have no grant.
  ('story_vault_prepare',      'authenticated', 'reads own story + seals it, nothing changed'),
  ('story_vault_commit',       'authenticated', 'archive own story into the vault, seal must match'),
  ('story_vault_restore',      'authenticated', 'restore own vault row, seal re-verified, sanction re-checked'),
  -- Public by design: the next unlock TIME, never the prompt text.
  ('ritual_next_unlock',       'anon',          'next weekly unlock time for the home countdown'),
  ('ritual_next_unlock',       'authenticated', 'next weekly unlock time for the home countdown'),
  -- Keeper work queue (20261005000000). Keeper RPCs: each calls
  -- keeper_task_require_keeper() = mod_can(configure, all) and logs to mod_actions.
  ('resolve_keeper_task',      'authenticated', 'keeper RPC, mod_can(configure, all)'),
  ('snooze_keeper_task',       'authenticated', 'keeper RPC, mod_can(configure, all)'),
  ('keeper_add_task',          'authenticated', 'keeper RPC, mod_can(configure, all)'),
  -- Member tickets (20261028010000). Member RPCs bind to auth.uid() and the caller's own
  -- tickets and carry every guard; keeper RPCs call keeper_task_require_keeper() and log
  -- to mod_actions. open_ticket is NOT here: service_role only, called by the open-ticket
  -- Edge Function after Turnstile.
  ('reply_ticket',             'authenticated', 'member reply, own ticket, ban/limit/duplicate guards'),
  ('mark_ticket_seen',         'authenticated', 'member marks own ticket seen, owner = auth.uid()'),
  ('keeper_reply_ticket',      'authenticated', 'keeper RPC, mod_can(configure, all)'),
  ('keeper_close_ticket',      'authenticated', 'keeper RPC, mod_can(configure, all)'),
  -- Client error capture (20261020010000). Write-only, truncated, capped at
  -- 300 rows/hour; visitors who crash are often signed out, so anon too.
  ('log_client_error',         'anon',          'error capture, write-only, rate-capped'),
  ('log_client_error',         'authenticated', 'error capture, write-only, rate-capped'),
  -- Site event log (20261116000000). Same guards as log_client_error, wider fields.
  ('log_site_event',           'anon',          'error capture, write-only, rate-capped'),
  ('log_site_event',           'authenticated', 'error capture, write-only, rate-capped'),
  -- Member dossier, arrivals and steps (20261117000000).
  ('record_arrival',           'authenticated', 'own row, once, account under 24 h, values cleaned'),
  ('record_found_via',         'authenticated', 'own row, once, account under 7 days'),
  ('arrival_prompt_due',       'authenticated', 'own state only, boolean'),
  -- Choose a handle (20261210000000). Reads the caller's own flag, nothing else.
  ('handle_needs_choosing',    'authenticated', 'own state only, boolean'),
  -- First critique (20261211000000). Whether the caller may publish another piece.
  ('may_post_work',            'authenticated', 'own state only, boolean'),
  ('log_member_step',          'authenticated', 'own row, fixed step list, one per day'),
  ('tally_step',               'anon',          'join steps only, count without identity, daily cap'),
  ('tally_step',               'authenticated', 'join steps only, count without identity, daily cap'),
  ('mod_user_dossier',         'authenticated', 'keeper RPC, mod_can(configure, all)'),
  ('admin_member_funnel',      'authenticated', 'keeper RPC, mod_can(configure, all)'),
  ('admin_step_funnel',        'authenticated', 'keeper RPC, mod_can(configure, all)'),
  -- Response emails (20261123000000). The claim and the trigger are private.
  ('get_email_pref',           'authenticated', 'own preference only, boolean'),
  ('set_email_pref',           'authenticated', 'own preference only, user = auth.uid()'),
  ('email_off',                'anon',          'emailed turn-off link, unguessable token, can only switch off'),
  ('email_off',                'authenticated', 'emailed turn-off link, unguessable token, can only switch off'),
  -- Sanction columns private (20261020020000). Mod reads gated by mod_can inside.
  ('mod_get_profile',          'authenticated', 'mod RPC, mod_can(handle_report, all)'),
  ('mod_list_users',           'authenticated', 'warden/keeper RPC, mod_can(ban, all)'),
  ('mod_active_sanctions',     'authenticated', 'mod RPC, mod_can(handle_report, all)'),
  -- Member submissions (20261109000000). Same gate as opening a case file; hidden rows follow the moderator's scope.
  ('mod_user_submissions',     'authenticated', 'mod RPC, mod_can(handle_report, all)'),
  -- Logged sanctions (20261108000000). The only client path to a sanction; each writes mod_actions.
  ('mod_apply_sanction',       'authenticated', 'warden/keeper RPC, mod_can(ban, all), reason required, logged'),
  ('mod_revoke_sanction',      'authenticated', 'warden/keeper RPC, mod_can(ban, all), reason required, logged'),
  ('public_profile_handles',   'anon',          'sitemap: non-shadowbanned handles, flag not exposed'),
  ('public_profile_handles',   'authenticated', 'sitemap: non-shadowbanned handles, flag not exposed'),
  -- Admin writing export (20261114000000). Every member's published writing; keepers only.
  ('admin_export_writing',     'authenticated', 'keeper RPC, mod_can(configure, all)'),
  -- Suspected-AI tag and evidence (20261127000000). Staff RPCs check mod_can(screen, area)
  -- inside and never write mod_actions. record_machine_score is NOT here: service_role only.
  ('mod_set_ai_suspected',     'authenticated', 'mod RPC, mod_can(screen, area), staff-only history'),
  ('mod_ai_suspected_list',    'authenticated', 'mod RPC, rows only where mod_can(screen, area)'),
  ('mod_ai_evidence',          'authenticated', 'mod RPC, mod_can(screen, area)'),
  ('record_compose_signals',   'authenticated', 'own story only, ten clamped counts, newest 20 kept'),
  -- Content warnings (20261215000000). The worker, sweep and dispatch functions are NOT
  -- here: service_role or cron only.
  ('set_content_warning',      'authenticated', 'keeper-gated inside, keeper_task_require_keeper(), logged'),
  ('appeal_content_warning',   'authenticated', 'author-gated inside, own story and an applied system tag only')
),
grants as (
  select
    p.proname                                        as name,
    pg_get_function_identity_arguments(p.oid)        as args,
    case when a.grantee = 0 then 'PUBLIC'
         else pg_get_userbyid(a.grantee) end         as role,
    p.proacl is null                                 as acl_is_default
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  -- NULL proacl means "never granted or revoked" = Postgres default = PUBLIC.
  -- acldefault() expands that so the regression is not hidden behind a NULL.
  cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  where n.nspname = 'public'
    and p.prosecdef
    and a.privilege_type = 'EXECUTE'
    and (a.grantee = 0 or pg_get_userbyid(a.grantee) in ('anon', 'authenticated'))
)
select
  g.name,
  g.args,
  g.role,
  case
    when g.role = 'PUBLIC' then 'PUBLIC is never allowed on a SECURITY DEFINER function'
    when g.acl_is_default  then 'default ACL -- function was created without any grant statement'
    else 'explicit grant not in allowlist'
  end as problem
from grants g
left join allow al on al.name = g.name and al.role = g.role
where al.name is null
order by (g.role = 'PUBLIC') desc, g.name, g.role;
