-- Behaviour test for 20261215000000_content_warnings.sql. Rolls back; nothing is kept.
-- Success = final row 'ALL PASS'. Any failure raises 'FAIL: ...'.
--
--   & .\scripts\sql\rehearse.ps1 -Test scripts\sql\test-content-warnings.sql -Migration supabase\migrations\20261215000000_content_warnings.sql
--
-- Uses throwaway accounts (...cc0xx) and stories (...dc0xx).
begin;

do $$ begin
  if to_regprocedure('public.claim_warning_checks(integer,uuid)') is null then
    raise exception 'FAIL: the migration is loaded';
  end if;
end $$;

-- ── Helpers (session-temporary) ────────────────────────
create function pg_temp.must(p_ok boolean, p_what text)
returns void language plpgsql as $f$
begin
  if p_ok is distinct from true then raise exception 'FAIL: %', p_what; end if;
end $f$;

select set_config('test.admin_role', current_user, true);
create function pg_temp.be(p_id uuid)
returns void language plpgsql as $f$
begin
  if p_id is null then
    perform set_config('request.jwt.claims', '', true);
    perform set_config('role', current_setting('test.admin_role'), true);
  else
    perform set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
  end if;
end $f$;

create function pg_temp.be_anon()
returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', '', true);
  perform set_config('role', 'anon', true);
end $f$;

create function pg_temp.u(p_name text)
returns uuid language sql immutable as $f$
  select ('00000000-0000-4000-8000-0000000cc0' || case p_name
            when 'writer' then '01' when 'other' then '02' when 'keeper' then '03'
          end)::uuid;
$f$;

create function pg_temp.c(p_name text)
returns uuid language sql immutable as $f$
  select ('00000000-0000-4000-8000-0000000dc0' || case p_name
            when 'story' then '01' when 'stale' then '02' when 'fails' then '03'
            when 'final' then '04' when 'hidden' then '05' when 'removed' then '06'
            when 'others' then '07'
          end)::uuid;
$f$;

create function pg_temp.refused(p_sql text)
returns boolean language plpgsql as $f$
begin
  execute p_sql;
  return false;
exception when insufficient_privilege then
  return true;
end $f$;

-- The generation the worker would carry: the check row's queued_at.
create function pg_temp.q(p_book uuid)
returns timestamptz language sql as $f$
  select queued_at from public.book_warning_checks where book_id = p_book;
$f$;

-- Was this story among the rows a claim returned?
create function pg_temp.claimed(p_book uuid, p_limit integer default 5)
returns boolean language sql as $f$
  select exists (select 1 from public.claim_warning_checks(p_limit) c where c.book_id = p_book);
$f$;

create function pg_temp.notes(p_user uuid)
returns bigint language sql as $f$
  select count(*) from public.notifications where user_id = p_user and kind = 'content_warning_added';
$f$;

create function pg_temp.tasks(p_book uuid, p_type text)
returns bigint language sql as $f$
  select count(*) from public.keeper_tasks where target_id = p_book and type = p_type and status = 'open';
$f$;

grant execute on function pg_temp.must(boolean, text) to authenticated, anon;
grant execute on function pg_temp.be(uuid)            to authenticated, anon;
grant execute on function pg_temp.be_anon()           to authenticated, anon;
grant execute on function pg_temp.u(text)             to authenticated, anon;
grant execute on function pg_temp.c(text)             to authenticated, anon;
grant execute on function pg_temp.refused(text)       to authenticated, anon;

-- ── Actors ─────────────────────────────────────────────
-- handle_new_user() creates their profiles.
insert into auth.users (id, email, aud, role, instance_id, created_at, email_confirmed_at)
select pg_temp.u(n), 'warnings-' || n || '@example.test', 'authenticated', 'authenticated',
       '00000000-0000-0000-0000-000000000000', now() - interval '30 days', now() - interval '30 days'
from unnest(array['writer','other','keeper']) as n;
update public.profiles set mod_role = 'keeper', mod_scope = 'all' where id = pg_temp.u('keeper');

-- Checks already in the queue (seed stories locally) are parked for the length
-- of the test, so the claims below see only the throwaway stories.
update public.book_warning_checks set gave_up_at = now() where gave_up_at is null;

-- ── 1. Publishing queues a check ───────────────────────
insert into public.books (id, title, lede, content, author_id) values
  (pg_temp.c('story'), 'hwtest Warnings', 'L', 'Body', pg_temp.u('writer'));

select pg_temp.must(
  (select count(*) = 1 and bool_and(attempts = 0 and checked_at is null)
   from public.book_warning_checks where book_id = pg_temp.c('story')),
  'publishing queues a check');

-- ── 2. Claiming ────────────────────────────────────────
-- One statement per claim: a statement reads the table as it was when it began.
select set_config('test.first',  pg_temp.claimed(pg_temp.c('story'))::text, true);
select set_config('test.second', pg_temp.claimed(pg_temp.c('story'))::text, true);
select pg_temp.must(current_setting('test.first')::boolean
                    and not current_setting('test.second')::boolean
                    and (select attempts = 1 from public.book_warning_checks where book_id = pg_temp.c('story')),
  'claim returns it once');

update public.book_warning_checks set last_attempt_at = now() - interval '7 hours'
 where book_id = pg_temp.c('story');
select pg_temp.must(pg_temp.claimed(pg_temp.c('story')), 'claim honours the 6 hour wait');

-- ── 3. Dark mode stores scores only ────────────────────
create temp table t_before as select
  (select count(*) from public.book_content_warnings where book_id = pg_temp.c('story')) as rows,
  pg_temp.notes(pg_temp.u('writer')) as notes,
  (select count(*) from public.keeper_tasks where target_id = pg_temp.c('story')) as tasks;

select set_config('test.saved', public.save_content_warnings(pg_temp.c('story'), pg_temp.q(pg_temp.c('story')),
    '[{"tag":"gore","score":0.95,"level":3}]'::jsonb, p_live => false)::text, true);
select pg_temp.must(
  current_setting('test.saved')::boolean
  and (select scores = '[{"tag":"gore","score":0.95,"level":3}]'::jsonb and checked_at is not null
       from public.book_warning_checks where book_id = pg_temp.c('story'))
  and (select count(*) from public.book_content_warnings where book_id = pg_temp.c('story')) = (select rows from t_before)
  and pg_temp.notes(pg_temp.u('writer')) = (select notes from t_before)
  and (select count(*) from public.keeper_tasks where target_id = pg_temp.c('story')) = (select tasks from t_before),
  'dark mode stores scores only');

-- ── 4. Live thresholds ─────────────────────────────────
select set_config('test.saved', public.save_content_warnings(pg_temp.c('story'), pg_temp.q(pg_temp.c('story')),
    '[{"tag":"gore","score":0.85,"level":2}]'::jsonb, p_live => true)::text, true);
select pg_temp.must(
  current_setting('test.saved')::boolean
  and (select count(*) = 1 and bool_and(status = 'applied')
       from public.book_content_warnings
       where book_id = pg_temp.c('story') and tag = 'gore' and source = 'system')
  and pg_temp.notes(pg_temp.u('writer')) = (select notes from t_before) + 1
  and (select count(*) = 1 from public.notifications
       where user_id = pg_temp.u('writer') and kind = 'content_warning_added'
         and title = 'A content warning was added to your story'
         and body = 'Extreme gore or torture'
         and href = '/library/read/' || pg_temp.c('story') || '/'),
  'live: 0.85 applies and tells the author');

select set_config('test.saved', public.save_content_warnings(pg_temp.c('story'), pg_temp.q(pg_temp.c('story')),
    '[{"tag":"self_harm","score":0.50,"level":1}]'::jsonb, p_live => true)::text, true);
select pg_temp.must(
  current_setting('test.saved')::boolean
  and (select count(*) = 1 and bool_and(status = 'possible')
       from public.book_content_warnings
       where book_id = pg_temp.c('story') and tag = 'self_harm' and source = 'system')
  and (select count(*) = 1 and bool_and(payload->>'tag' = 'self_harm' and (payload->>'score')::numeric = 0.50)
       from public.keeper_tasks
       where target_id = pg_temp.c('story') and type = 'tag_review' and status = 'open'
         and dedupe_key = 'tag_review:' || pg_temp.c('story') || ':self_harm')
  and pg_temp.notes(pg_temp.u('writer')) = (select notes from t_before) + 1,
  'live: 0.50 is possible and opens a review task');

select set_config('test.saved', public.save_content_warnings(pg_temp.c('story'), pg_temp.q(pg_temp.c('story')),
    '[{"tag":"harm_to_children","score":0.49,"level":1}]'::jsonb, p_live => true)::text, true);
select pg_temp.must(
  current_setting('test.saved')::boolean
  and not exists (select 1 from public.book_content_warnings
                  where book_id = pg_temp.c('story') and tag = 'harm_to_children')
  and pg_temp.tasks(pg_temp.c('story'), 'tag_review') = 1
  and pg_temp.notes(pg_temp.u('writer')) = (select notes from t_before) + 1,
  'live: 0.49 does nothing');

-- ── 5. Re-checks only add ──────────────────────────────
update public.books set content = 'Body, revised' where id = pg_temp.c('story');
select set_config('test.saved', public.save_content_warnings(pg_temp.c('story'), pg_temp.q(pg_temp.c('story')),
    '[{"tag":"gore","score":0.10,"level":0}]'::jsonb, p_live => true)::text, true);
select pg_temp.must(
  current_setting('test.saved')::boolean
  and (select status = 'applied' and score = 0.85 and level = 2
       from public.book_content_warnings
       where book_id = pg_temp.c('story') and tag = 'gore' and source = 'system'),
  'add-only: a lower re-check keeps the tag');

update public.books set content = 'Body, revised again' where id = pg_temp.c('story');
select set_config('test.saved', public.save_content_warnings(pg_temp.c('story'), pg_temp.q(pg_temp.c('story')),
    '[{"tag":"self_harm","score":0.90,"level":3},{"tag":"animal_cruelty","score":0.60,"level":1}]'::jsonb,
    p_live => true)::text, true);
select pg_temp.must(
  current_setting('test.saved')::boolean
  and (select status = 'applied' and score = 0.90 and level = 3
       from public.book_content_warnings
       where book_id = pg_temp.c('story') and tag = 'self_harm' and source = 'system')
  and pg_temp.notes(pg_temp.u('writer')) = (select notes from t_before) + 2
  and (select count(*) = 1 from public.notifications
       where user_id = pg_temp.u('writer') and kind = 'content_warning_added' and body = 'Self-harm or suicide')
  -- Its review task is resolved; the new animal_cruelty review stays open.
  and (select status = 'resolved' and resolution = 'auto: applied by re-check'
       from public.keeper_tasks where dedupe_key = 'tag_review:' || pg_temp.c('story') || ':self_harm')
  and (select status = 'open'
       from public.keeper_tasks where dedupe_key = 'tag_review:' || pg_temp.c('story') || ':animal_cruelty'),
  'possible is raised to applied');

-- ── 6. Stale results and edits ─────────────────────────
insert into public.books (id, title, lede, content, author_id) values
  (pg_temp.c('stale'), 'hwtest Stale', 'L', 'First draft', pg_temp.u('writer'));
select pg_temp.claimed(pg_temp.c('stale'));
select set_config('test.old_queued_at', pg_temp.q(pg_temp.c('stale'))::text, true);
update public.books set content = 'Second draft' where id = pg_temp.c('stale');

select set_config('test.saved', public.save_content_warnings(pg_temp.c('stale'), current_setting('test.old_queued_at')::timestamptz,
    '[{"tag":"gore","score":0.99,"level":3}]'::jsonb, p_live => true)::text, true);
select pg_temp.must(
  not current_setting('test.saved')::boolean
  and (select checked_at is null and scores is null
       from public.book_warning_checks where book_id = pg_temp.c('stale'))
  and not exists (select 1 from public.book_content_warnings where book_id = pg_temp.c('stale')),
  'stale result is ignored');

select pg_temp.must(
  (select attempts = 0 and gave_up_at is null and last_attempt_at is null
   from public.book_warning_checks where book_id = pg_temp.c('stale')),
  'an edit resets attempts');

-- ── 7. Failures ────────────────────────────────────────
insert into public.books (id, title, lede, content, author_id) values
  (pg_temp.c('fails'), 'hwtest Fails', 'L', 'Body', pg_temp.u('writer'));
do $$ begin
  for i in 1..10 loop
    update public.book_warning_checks set last_attempt_at = null where book_id = pg_temp.c('fails');
    if not exists (select 1 from public.claim_warning_checks(1, pg_temp.c('fails'))) then
      raise exception 'FAIL: ten failures give up and open a task (claim % returned nothing)', i;
    end if;
    perform public.fail_warning_check(pg_temp.c('fails'), pg_temp.q(pg_temp.c('fails')), 'hwtest error ' || i);
  end loop;
end $$;
update public.book_warning_checks set last_attempt_at = null where book_id = pg_temp.c('fails');
select pg_temp.must(
  (select gave_up_at is not null and attempts = 10 and last_error = 'hwtest error 10'
   from public.book_warning_checks where book_id = pg_temp.c('fails'))
  and (select count(*) = 1 and bool_and(payload->>'last_error' = 'hwtest error 10'
                                         and (payload->>'attempts')::int = 10)
       from public.keeper_tasks
       where target_id = pg_temp.c('fails') and type = 'tag_check_failed' and status = 'open')
  and not exists (select 1 from public.claim_warning_checks(1, pg_temp.c('fails'))),
  'ten failures give up and open a task');

insert into public.books (id, title, lede, content, author_id) values
  (pg_temp.c('final'), 'hwtest Final', 'L', 'Body', pg_temp.u('writer'));
select pg_temp.claimed(pg_temp.c('final'));
select public.fail_warning_check(pg_temp.c('final'), pg_temp.q(pg_temp.c('final')), 'too_long', true);
select pg_temp.must(
  (select gave_up_at is not null and last_error = 'too_long'
   from public.book_warning_checks where book_id = pg_temp.c('final'))
  and pg_temp.tasks(pg_temp.c('final'), 'tag_check_failed') = 1,
  'final failure gives up at once');

-- An edit closes the failure task and puts the story back in the queue.
update public.books set content = 'Body, shorter' where id = pg_temp.c('final');
select pg_temp.must(
  pg_temp.tasks(pg_temp.c('final'), 'tag_check_failed') = 0
  and (select gave_up_at is null and attempts = 0 from public.book_warning_checks where book_id = pg_temp.c('final')),
  'an edit closes the failure task');

-- ── 8. Hidden and author-removed stories ───────────────
-- Set at insert: changing mod_status later needs a moderator (prevent_mod_status_reset).
insert into public.books (id, title, lede, content, author_id, mod_status, removed_by_author) values
  (pg_temp.c('hidden'),  'hwtest Hidden',  'L', 'Body', pg_temp.u('writer'), 'hidden', false),
  (pg_temp.c('removed'), 'hwtest Removed', 'L', 'Body', pg_temp.u('writer'), 'live',   true);
select set_config('test.claimed_hidden', exists (
  select 1 from public.claim_warning_checks(10) c
  where c.book_id in (pg_temp.c('hidden'), pg_temp.c('removed')))::text, true);
select pg_temp.must(
  not current_setting('test.claimed_hidden')::boolean
  and (select count(*) = 2 and bool_and(attempts = 0) from public.book_warning_checks
       where book_id in (pg_temp.c('hidden'), pg_temp.c('removed'))),
  'hidden and author-removed stories are not claimed');

-- ── 9. Who reads what ──────────────────────────────────
select pg_temp.be_anon();
select pg_temp.must(
  (select count(*) = 2 and bool_and(tag in ('gore', 'self_harm'))
   from public.book_content_warnings where book_id = pg_temp.c('story'))
  and pg_temp.refused($q$select score from public.book_content_warnings$q$),
  'anon sees applied tags but not scores');
select pg_temp.be(null);

select pg_temp.be(pg_temp.u('writer'));
select pg_temp.must(
  (select count(*) = 2 from public.book_content_warnings where book_id = pg_temp.c('story')),
  'the author sees only applied tags too');
select pg_temp.be(pg_temp.u('keeper'));
select pg_temp.must(
  (select count(*) = 3 from public.book_content_warnings where book_id = pg_temp.c('story')),
  'the keeper sees possible tags as well');
select pg_temp.be(null);

-- ── 10. Writers' own tags ──────────────────────────────
insert into public.books (id, title, lede, content, author_id) values
  (pg_temp.c('others'), 'hwtest Not Yours', 'L', 'Body', pg_temp.u('other'));

select pg_temp.be(pg_temp.u('writer'));
insert into public.book_content_warnings (book_id, tag, source, status)
values (pg_temp.c('story'), 'gore', 'author', 'applied');
select pg_temp.must(
  (select count(*) = 1 from public.book_content_warnings
   where book_id = pg_temp.c('story') and tag = 'gore' and source = 'author'),
  'a writer adds and removes only their own author tags (add)');
delete from public.book_content_warnings
 where book_id = pg_temp.c('story') and tag = 'gore' and source = 'author';
select pg_temp.must(
  not exists (select 1 from public.book_content_warnings
              where book_id = pg_temp.c('story') and tag = 'gore' and source = 'author')
  and pg_temp.refused($q$insert into public.book_content_warnings (book_id, tag, source, status)
                         values (pg_temp.c('story'), 'animal_cruelty', 'system', 'applied')$q$)
  and pg_temp.refused($q$insert into public.book_content_warnings (book_id, tag, source, status)
                         values (pg_temp.c('others'), 'gore', 'author', 'applied')$q$),
  'a writer adds and removes only their own author tags');

-- A writer cannot remove the system's tag either.
delete from public.book_content_warnings where book_id = pg_temp.c('story') and source = 'system';
select pg_temp.be(null);
select pg_temp.must(
  (select count(*) = 3 from public.book_content_warnings where book_id = pg_temp.c('story') and source = 'system'),
  'a writer cannot delete system tags');

-- ── 11. Members cannot call the worker functions ───────
-- Checked with has_function_privilege rather than by calling: on the local
-- stack's Postgres 17.6 image, a "permission denied for function" error
-- crashes the server (signal 11) before 42501 reaches the caller. Execute
-- privilege is exactly what raises that 42501, so the meaning is the same.
select pg_temp.must(
  (select bool_and(not has_function_privilege(r, f, 'execute'))
   from unnest(array['authenticated', 'anon']) r,
        unnest(array['public.claim_warning_checks(integer,uuid)',
                     'public.save_content_warnings(uuid,timestamptz,jsonb,boolean)',
                     'public.fail_warning_check(uuid,timestamptz,text,boolean)',
                     'public.queue_warning_check()',
                     'public.content_warning_label(text)']) f)
  and (select bool_and(has_function_privilege('service_role', f, 'execute'))
       from unnest(array['public.claim_warning_checks(integer,uuid)',
                         'public.save_content_warnings(uuid,timestamptz,jsonb,boolean)',
                         'public.fail_warning_check(uuid,timestamptz,text,boolean)']) f),
  'members cannot call the worker functions');
select pg_temp.be(pg_temp.u('writer'));
select pg_temp.must(pg_temp.refused($q$select 1 from public.book_warning_checks$q$),
  'members cannot read the check queue');
select pg_temp.be(null);

select 'ALL PASS' as result;
rollback;
