-- Behaviour test for 20261215000000_content_warnings.sql. Rolls back; nothing is kept.
-- Success = final row 'ALL PASS'. Any failure raises 'FAIL: ...'.
--
-- Production rehearsal (migration and test in one rolled-back transaction):
--   & .\scripts\sql\rehearse.ps1 -Test scripts\sql\test-content-warnings.sql -Migration supabase\migrations\20261215000000_content_warnings.sql
-- Local stack, after `npx supabase db reset` (`supabase db query -f` refuses
-- multi-statement files locally, so go through psql in the container):
--   Get-Content -Raw scripts/sql/test-content-warnings.sql | docker exec -i supabase_db_horrorwriter psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q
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
            when 'others' then '07' when 'malformed' then '08' when 'stranded' then '09'
            when 'warned' then '10' when 'authored' then '11' when 'appealed' then '12'
            when 'review' then '13' when 'retry' then '14' when 'accepted' then '15'
            when 'gone' then '16' when 'stuck' then '17' when 'possible' then '18'
            when 'recent' then '19' when 'blank' then '20' when 'kept' then '21'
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

-- A well-formed result: all five tags, score 0 and level 0 unless overridden,
-- e.g. pg_temp.res('{"gore":[0.85,2]}').
create function pg_temp.res(p jsonb default '{}')
returns jsonb language sql immutable as $f$
  select jsonb_agg(jsonb_build_object('tag', t,
                                      'score', coalesce((p->t->>0)::numeric, 0),
                                      'level', coalesce((p->t->>1)::int, 0)) order by o)
  from unnest(array['gore','sexual_violence','self_harm','harm_to_children','animal_cruelty'])
       with ordinality as u(t, o);
$f$;

-- Was this save refused as bad_results (22023)?
create function pg_temp.bad(p_book uuid, p_results jsonb)
returns boolean language plpgsql as $f$
begin
  perform public.save_content_warnings(p_book, pg_temp.q(p_book), p_results, true);
  return false;
exception when invalid_parameter_value then
  return true;
end $f$;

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
    pg_temp.res('{"gore":[0.95,3]}'), p_live => false)::text, true);
select pg_temp.must(
  current_setting('test.saved')::boolean
  and (select scores = pg_temp.res('{"gore":[0.95,3]}') and checked_at is not null
       from public.book_warning_checks where book_id = pg_temp.c('story'))
  and (select count(*) from public.book_content_warnings where book_id = pg_temp.c('story')) = (select rows from t_before)
  and pg_temp.notes(pg_temp.u('writer')) = (select notes from t_before)
  and (select count(*) from public.keeper_tasks where target_id = pg_temp.c('story')) = (select tasks from t_before),
  'dark mode stores scores only');

-- ── 4. Live thresholds ─────────────────────────────────
select set_config('test.saved', public.save_content_warnings(pg_temp.c('story'), pg_temp.q(pg_temp.c('story')),
    pg_temp.res('{"gore":[0.85,2]}'), p_live => true)::text, true);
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
    pg_temp.res('{"self_harm":[0.50,1]}'), p_live => true)::text, true);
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
    pg_temp.res('{"harm_to_children":[0.49,1]}'), p_live => true)::text, true);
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
    pg_temp.res('{"gore":[0.10,0]}'), p_live => true)::text, true);
select pg_temp.must(
  current_setting('test.saved')::boolean
  and (select status = 'applied' and score = 0.85 and level = 2
       from public.book_content_warnings
       where book_id = pg_temp.c('story') and tag = 'gore' and source = 'system'),
  'add-only: a lower re-check keeps the tag');

update public.books set content = 'Body, revised again' where id = pg_temp.c('story');
select set_config('test.saved', public.save_content_warnings(pg_temp.c('story'), pg_temp.q(pg_temp.c('story')),
    pg_temp.res('{"self_harm":[0.90,3],"animal_cruelty":[0.60,1]}'),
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
    pg_temp.res('{"gore":[0.99,3]}'), p_live => true)::text, true);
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

-- ── 6b. Malformed results ──────────────────────────────
insert into public.books (id, title, lede, content, author_id) values
  (pg_temp.c('malformed'), 'hwtest Malformed', 'L', 'Body', pg_temp.u('writer'));
select pg_temp.must(
  pg_temp.bad(pg_temp.c('malformed'), null)
  and pg_temp.bad(pg_temp.c('malformed'), '{"tag":"gore","score":0.9,"level":3}'::jsonb)
  and pg_temp.bad(pg_temp.c('malformed'), pg_temp.res() - 4)                                   -- missing a tag
  and pg_temp.bad(pg_temp.c('malformed'), (pg_temp.res() - 4) || (pg_temp.res('{"gore":[0.9,3]}') -> 0))  -- gore twice
  and pg_temp.bad(pg_temp.c('malformed'),
        jsonb_set(pg_temp.res(), '{0,tag}', '"spiders"'))                                       -- unknown tag
  and pg_temp.bad(pg_temp.c('malformed'), jsonb_set(pg_temp.res(), '{0,score}', '1.5'))
  and pg_temp.bad(pg_temp.c('malformed'), jsonb_set(pg_temp.res(), '{0,score}', '"0.5"'))      -- not a number
  and pg_temp.bad(pg_temp.c('malformed'), jsonb_set(pg_temp.res(), '{0,level}', '4'))
  and pg_temp.bad(pg_temp.c('malformed'), jsonb_set(pg_temp.res(), '{0,level}', '1.5'))
  and pg_temp.bad(pg_temp.c('malformed'), pg_temp.res() #- '{0,level}')                        -- level missing
  and (select checked_at is null and scores is null
       from public.book_warning_checks where book_id = pg_temp.c('malformed'))
  and not exists (select 1 from public.book_content_warnings where book_id = pg_temp.c('malformed')),
  'a malformed result is refused and leaves the story pending');

-- Extra fields are accepted but not kept; a level written as 2.0 is fine.
select set_config('test.saved', public.save_content_warnings(pg_temp.c('malformed'), pg_temp.q(pg_temp.c('malformed')),
    jsonb_set(jsonb_set(pg_temp.res('{"gore":[0.95,3]}'), '{0,reason}', '"the model says why"'),
              '{1,level}', '2.0'),
    p_live => false)::text, true);
select pg_temp.must(
  current_setting('test.saved')::boolean
  and (select checked_at is not null
          and scores::text not like '%reason%'
          and scores = jsonb_set(pg_temp.res('{"gore":[0.95,3]}'), '{1,level}', '2')
       from public.book_warning_checks where book_id = pg_temp.c('malformed')),
  'a malformed result is refused and leaves the story pending (extra keys are dropped)');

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

-- A run that crashed on its tenth attempt never reports: the sweep (Task 5)
-- hands such a row to the give-up helper.
insert into public.books (id, title, lede, content, author_id) values
  (pg_temp.c('stranded'), 'hwtest Stranded', 'L', 'Body', pg_temp.u('writer'));
update public.book_warning_checks
   set attempts = 10, last_attempt_at = now() - interval '7 hours', last_error = 'hwtest crash'
 where book_id = pg_temp.c('stranded');
select public.warning_check_give_up(pg_temp.c('stranded'));
select public.warning_check_give_up(pg_temp.c('stranded'));
select pg_temp.must(
  (select gave_up_at is not null from public.book_warning_checks where book_id = pg_temp.c('stranded'))
  and (select count(*) = 1 and bool_and(payload->>'last_error' = 'hwtest crash' and (payload->>'attempts')::int = 10)
       from public.keeper_tasks where target_id = pg_temp.c('stranded') and type = 'tag_check_failed')
  and pg_temp.tasks(pg_temp.c('stranded'), 'tag_check_failed') = 1,
  'give-up helper opens the task for a stranded row');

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

-- Newlines and tabs only: the worker would find no text and fail ten times.
insert into public.books (id, title, lede, content, author_id) values
  (pg_temp.c('blank'), 'hwtest Blank', 'L', E'\n\n \t\n', pg_temp.u('writer'));
select set_config('test.claimed_blank', pg_temp.claimed(pg_temp.c('blank'), 10)::text, true);
select pg_temp.must(
  not current_setting('test.claimed_blank')::boolean
  and (select attempts = 0 from public.book_warning_checks where book_id = pg_temp.c('blank')),
  'a story of only whitespace is not claimed');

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

-- ── 11. Dismissed stays dismissed ──────────────────────
-- Task 5's keeper action will do this; here the admin role stands in.
update public.book_content_warnings set status = 'dismissed'
 where book_id = pg_temp.c('story') and tag = 'gore' and source = 'system';
create temp table t_before_dismissed as select
  pg_temp.notes(pg_temp.u('writer')) as notes,
  (select count(*) from public.keeper_tasks where target_id = pg_temp.c('story')) as tasks;
select set_config('test.saved', public.save_content_warnings(pg_temp.c('story'), pg_temp.q(pg_temp.c('story')),
    pg_temp.res('{"gore":[0.95,3]}'), p_live => true)::text, true);
select pg_temp.must(
  current_setting('test.saved')::boolean
  and (select status = 'dismissed' and score = 0.85 and level = 2
       from public.book_content_warnings
       where book_id = pg_temp.c('story') and tag = 'gore' and source = 'system')
  and pg_temp.notes(pg_temp.u('writer')) = (select notes from t_before_dismissed)
  and (select count(*) from public.keeper_tasks where target_id = pg_temp.c('story'))
        = (select tasks from t_before_dismissed),
  'a dismissed system tag is not re-applied by save');

-- ── 12. A hidden story's tags are not public ───────────
-- The story now has one applied tag (self_harm), one dismissed, one possible.
select pg_temp.be_anon();
select pg_temp.must(
  (select count(*) = 1 from public.book_content_warnings where book_id = pg_temp.c('story')),
  'tags of a hidden story are not public (visible while live)');
select pg_temp.be(pg_temp.u('keeper'));
update public.books set mod_status = 'hidden' where id = pg_temp.c('story');
select pg_temp.be_anon();
select pg_temp.must(
  not exists (select 1 from public.book_content_warnings where book_id = pg_temp.c('story')),
  'tags of a hidden story are not public');
select pg_temp.be(pg_temp.u('other'));
select pg_temp.must(
  not exists (select 1 from public.book_content_warnings where book_id = pg_temp.c('story')),
  'tags of a hidden story are not public (another member)');
select pg_temp.be(pg_temp.u('writer'));
select pg_temp.must(
  (select count(*) = 1 from public.book_content_warnings where book_id = pg_temp.c('story')),
  'tags of a hidden story are not public (the author still sees theirs)');
select pg_temp.be(pg_temp.u('keeper'));
select pg_temp.must(
  (select count(*) = 3 from public.book_content_warnings where book_id = pg_temp.c('story')),
  'tags of a hidden story are not public (the keeper still sees all)');
select pg_temp.be(null);

-- ── 13. Members cannot call the worker functions ───────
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
                     'public.warning_check_give_up(uuid)',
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

-- ══ Part B: keeper and author actions, scheduling ══════

-- The SQLSTATE a statement raises, or 'ok'. Only for errors our own code
-- raises: a missing EXECUTE grant is checked with has_function_privilege
-- (see section 13).
create function pg_temp.state(p_sql text)
returns text language plpgsql as $f$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end $f$;
grant execute on function pg_temp.state(text) to authenticated, anon;

create function pg_temp.changed(p_user uuid)
returns bigint language sql as $f$
  select count(*) from public.notifications where user_id = p_user and kind = 'content_warning_changed';
$f$;

create function pg_temp.sys(p_book uuid, p_tag text)
returns text language sql as $f$
  select status from public.book_content_warnings where book_id = p_book and tag = p_tag and source = 'system';
$f$;

-- The open task of a type on a story (null if none).
create function pg_temp.task(p_book uuid, p_type text, p_tag text default null)
returns uuid language sql as $f$
  select id from public.keeper_tasks
   where target_id = p_book and type = p_type and status = 'open'
     and (p_tag is null or payload->>'tag' = p_tag);
$f$;

insert into public.books (id, title, lede, content, author_id) values
  (pg_temp.c('warned'),   'hwtest Warned',   'L', 'Body', pg_temp.u('writer')),
  (pg_temp.c('authored'), 'hwtest Authored', 'L', 'Body', pg_temp.u('writer')),
  (pg_temp.c('appealed'), 'hwtest Appealed', 'L', 'Body', pg_temp.u('writer')),
  (pg_temp.c('review'),   'hwtest Review',   'L', 'Body', pg_temp.u('writer'));
select public.save_content_warnings(pg_temp.c('warned'), pg_temp.q(pg_temp.c('warned')),
    pg_temp.res('{"gore":[0.95,3]}'), p_live => true);
select public.save_content_warnings(pg_temp.c('authored'), pg_temp.q(pg_temp.c('authored')),
    pg_temp.res('{"gore":[0.95,3]}'), p_live => true);
select public.save_content_warnings(pg_temp.c('appealed'), pg_temp.q(pg_temp.c('appealed')),
    pg_temp.res('{"gore":[0.95,3],"self_harm":[0.90,2]}'), p_live => true);
select public.save_content_warnings(pg_temp.c('review'), pg_temp.q(pg_temp.c('review')),
    pg_temp.res('{"gore":[0.60,1],"self_harm":[0.60,1]}'), p_live => true);

-- ── 14. The keeper sets and removes tags ───────────────
select pg_temp.be(pg_temp.u('writer'));
select pg_temp.must(
  pg_temp.state($q$select public.set_content_warning(pg_temp.c('warned'), 'gore', false, 'mine now')$q$) = '42501'
  and pg_temp.state($q$select public.set_content_warning(pg_temp.c('warned'), 'gore', true)$q$) = '42501',
  'only the keeper sets a warning');
select pg_temp.be(null);
select pg_temp.must(pg_temp.sys(pg_temp.c('warned'), 'gore') = 'applied',
  'only the keeper sets a warning (nothing changed)');

-- The story is live, so anon sees the tag until the keeper removes it: a
-- missing row afterwards is the dismissal, not the story being hidden.
select pg_temp.be_anon();
select pg_temp.must(
  exists (select 1 from public.book_content_warnings where book_id = pg_temp.c('warned') and tag = 'gore'),
  'keeper removal dismisses the system tag, logs and tells the author (anon sees it before)');
select pg_temp.be(null);

create temp table t_before_removal as select
  pg_temp.changed(pg_temp.u('writer')) as changed,
  pg_temp.notes(pg_temp.u('writer')) as notes,
  (select count(*) from public.keeper_tasks where target_id = pg_temp.c('warned')) as tasks;

select pg_temp.be(pg_temp.u('keeper'));
select public.set_content_warning(pg_temp.c('warned'), 'gore', false, 'hwtest note');
select pg_temp.be(null);
select pg_temp.must(
  pg_temp.sys(pg_temp.c('warned'), 'gore') = 'dismissed'
  and (select status = 'dismissed' from public.book_content_warnings
       where book_id = pg_temp.c('warned') and tag = 'gore' and source = 'keeper')
  and (select count(*) = 1 and bool_and(target_type = 'story' and target_user_id = pg_temp.u('writer')
                                         and actor_id = pg_temp.u('keeper') and reason = 'hwtest note'
                                         and metadata = '{"tag":"gore","applied":false}'::jsonb)
       from public.mod_actions where action = 'content_warning_set' and target_id = pg_temp.c('warned'))
  and pg_temp.changed(pg_temp.u('writer')) = (select changed from t_before_removal) + 1
  and (select count(*) = 1 from public.notifications
       where user_id = pg_temp.u('writer') and kind = 'content_warning_changed'
         and title = 'A content warning on your story was removed'
         and body = 'Extreme gore or torture'
         and href = '/library/read/' || pg_temp.c('warned') || '/'),
  'keeper removal dismisses the system tag, logs and tells the author');
select pg_temp.be_anon();
select pg_temp.must(
  not exists (select 1 from public.book_content_warnings where book_id = pg_temp.c('warned') and tag = 'gore'),
  'keeper removal dismisses the system tag, logs and tells the author (anon no longer sees it)');
select pg_temp.be(null);

-- A new check of new text scores gore high again: the keeper's decision stands.
update public.books set content = 'Body, gorier' where id = pg_temp.c('warned');
select set_config('test.saved', public.save_content_warnings(pg_temp.c('warned'), pg_temp.q(pg_temp.c('warned')),
    pg_temp.res('{"gore":[0.99,3]}'), p_live => true)::text, true);
select pg_temp.must(
  current_setting('test.saved')::boolean
  and pg_temp.sys(pg_temp.c('warned'), 'gore') = 'dismissed'
  and (select status = 'dismissed' from public.book_content_warnings
       where book_id = pg_temp.c('warned') and tag = 'gore' and source = 'keeper')
  and pg_temp.notes(pg_temp.u('writer')) = (select notes from t_before_removal)
  and pg_temp.changed(pg_temp.u('writer')) = (select changed from t_before_removal) + 1
  and (select count(*) from public.keeper_tasks where target_id = pg_temp.c('warned')) = (select tasks from t_before_removal),
  'dismissed system tag survives a re-check');

-- The writer's own tag on a story where the keeper removes the system's.
select pg_temp.be(pg_temp.u('writer'));
insert into public.book_content_warnings (book_id, tag, source, status)
values (pg_temp.c('authored'), 'gore', 'author', 'applied');
select pg_temp.be(pg_temp.u('keeper'));
select public.set_content_warning(pg_temp.c('authored'), 'gore', false, 'hwtest note');
select pg_temp.be(null);
select pg_temp.must(
  pg_temp.sys(pg_temp.c('authored'), 'gore') = 'dismissed'
  and (select status = 'applied' from public.book_content_warnings
       where book_id = pg_temp.c('authored') and tag = 'gore' and source = 'author'),
  'an author tag is untouched by the keeper');

-- Adding: a keeper row, the author told; a bad tag or missing story is refused.
select pg_temp.be(pg_temp.u('keeper'));
select public.set_content_warning(pg_temp.c('warned'), 'animal_cruelty', true, 'hwtest add');
select pg_temp.must(
  pg_temp.state($q$select public.set_content_warning(pg_temp.c('warned'), 'spiders', true)$q$) = '22023'
  and pg_temp.state($q$select public.set_content_warning('00000000-0000-4000-8000-0000000dcfff', 'gore', true)$q$) = 'P0002',
  'the keeper adds a warning (bad input refused)');
select pg_temp.be(null);
select pg_temp.must(
  (select status = 'applied' from public.book_content_warnings
   where book_id = pg_temp.c('warned') and tag = 'animal_cruelty' and source = 'keeper')
  and pg_temp.sys(pg_temp.c('warned'), 'animal_cruelty') is null
  and (select count(*) = 1 from public.notifications
       where user_id = pg_temp.u('writer') and kind = 'content_warning_changed'
         and title = 'A content warning on your story was added' and body = 'Animal cruelty'),
  'the keeper adds a warning');

-- Repeats change nothing: no second notification, no second log row.
select pg_temp.be(pg_temp.u('keeper'));
select public.set_content_warning(pg_temp.c('warned'), 'animal_cruelty', true, 'hwtest again');
select public.set_content_warning(pg_temp.c('warned'), 'gore', false, 'hwtest again');
select pg_temp.be(null);
select pg_temp.must(
  (select count(*) = 1 from public.notifications
   where user_id = pg_temp.u('writer') and kind = 'content_warning_changed'
     and title = 'A content warning on your story was added' and body = 'Animal cruelty')
  and (select count(*) = 1 from public.notifications
       where user_id = pg_temp.u('writer') and kind = 'content_warning_changed'
         and title = 'A content warning on your story was removed'
         and href = '/library/read/' || pg_temp.c('warned') || '/')
  and (select count(*) = 1 from public.mod_actions
       where action = 'content_warning_set' and target_id = pg_temp.c('warned') and metadata->>'tag' = 'animal_cruelty')
  and (select count(*) = 1 from public.mod_actions
       where action = 'content_warning_set' and target_id = pg_temp.c('warned') and metadata->>'tag' = 'gore'),
  'setting the same warning twice notifies once');

-- A possible tag was only ever the keeper's to see.
insert into public.books (id, title, lede, content, author_id) values
  (pg_temp.c('possible'), 'hwtest Possible', 'L', 'Body', pg_temp.u('writer'));
select public.save_content_warnings(pg_temp.c('possible'), pg_temp.q(pg_temp.c('possible')),
    pg_temp.res('{"gore":[0.60,1]}'), p_live => true);
select pg_temp.be(pg_temp.u('keeper'));
select public.set_content_warning(pg_temp.c('possible'), 'gore', false, 'hwtest never shown');
select pg_temp.be(null);
select pg_temp.must(
  pg_temp.sys(pg_temp.c('possible'), 'gore') = 'dismissed'
  and (select count(*) = 1 from public.mod_actions
       where action = 'content_warning_set' and target_id = pg_temp.c('possible'))
  and not exists (select 1 from public.notifications
                  where href = '/library/read/' || pg_temp.c('possible') || '/')
  and pg_temp.tasks(pg_temp.c('possible'), 'tag_review') = 0,
  'removing a tag the author never saw sends no notification');

-- The keeper adds tags by hand, then removes them: keeper rows only, no system
-- row. A later check scoring high (or middling) must not bring them back.
insert into public.books (id, title, lede, content, author_id) values
  (pg_temp.c('kept'), 'hwtest Kept', 'L', 'Body', pg_temp.u('writer'));
select pg_temp.be(pg_temp.u('keeper'));
select public.set_content_warning(pg_temp.c('kept'), 'gore', true, 'hwtest add');
select public.set_content_warning(pg_temp.c('kept'), 'self_harm', true, 'hwtest add');
select public.set_content_warning(pg_temp.c('kept'), 'gore', false, 'hwtest remove');
select public.set_content_warning(pg_temp.c('kept'), 'self_harm', false, 'hwtest remove');
select pg_temp.be(null);
create temp table t_before_kept as select
  pg_temp.notes(pg_temp.u('writer')) as notes,
  pg_temp.changed(pg_temp.u('writer')) as changed,
  (select count(*) from public.keeper_tasks where target_id = pg_temp.c('kept')) as tasks;
select set_config('test.saved', public.save_content_warnings(pg_temp.c('kept'), pg_temp.q(pg_temp.c('kept')),
    pg_temp.res('{"gore":[0.95,3],"self_harm":[0.60,1]}'), p_live => true)::text, true);
select pg_temp.must(
  current_setting('test.saved')::boolean
  and not exists (select 1 from public.book_content_warnings
                  where book_id = pg_temp.c('kept') and source = 'system')
  and (select count(*) = 2 and bool_and(status = 'dismissed') from public.book_content_warnings
       where book_id = pg_temp.c('kept') and source = 'keeper')
  and pg_temp.notes(pg_temp.u('writer')) = (select notes from t_before_kept)
  and pg_temp.changed(pg_temp.u('writer')) = (select changed from t_before_kept)
  and (select count(*) from public.keeper_tasks where target_id = pg_temp.c('kept')) = (select tasks from t_before_kept)
  -- The scores are still kept on the check row.
  and (select scores = pg_temp.res('{"gore":[0.95,3],"self_harm":[0.60,1]}') and checked_at is not null
       from public.book_warning_checks where book_id = pg_temp.c('kept')),
  'a keeper removal is sticky even with no system row');

-- ── 15. The author appeals ─────────────────────────────
select pg_temp.be(pg_temp.u('other'));
select set_config('test.other_appeal', pg_temp.state($q$select public.appeal_content_warning(pg_temp.c('appealed'), 'gore',
    'This is not my story but I object anyway.')$q$), true);
select pg_temp.be(pg_temp.u('writer'));
select pg_temp.must(
  current_setting('test.other_appeal') = 'P0002'
  and pg_temp.state($q$select public.appeal_content_warning(pg_temp.c('appealed'), 'animal_cruelty',
        'There is no animal cruelty in this story at all.')$q$) = 'P0002'
  -- A dismissed system tag is not applied, so there is nothing to appeal.
  and pg_temp.state($q$select public.appeal_content_warning(pg_temp.c('warned'), 'gore',
        'There is no gore in this story, honestly none.')$q$) = 'P0002',
  'appeal: only the author, only an applied system tag');
select pg_temp.must(
  pg_temp.state(format('select public.appeal_content_warning(%L, %L, %L)',
                       pg_temp.c('appealed'), 'gore', repeat('x', 24))) = '22023'
  and pg_temp.state(format('select public.appeal_content_warning(%L, %L, %L)',
                           pg_temp.c('appealed'), 'gore', '   ' || repeat('x', 24) || '   ')) = '22023'
  and pg_temp.state(format('select public.appeal_content_warning(%L, %L, %L)',
                           pg_temp.c('appealed'), 'gore', repeat('x', 1001))) = '22023',
  'appeal: a short message is refused');

select set_config('test.appeal1', public.appeal_content_warning(pg_temp.c('appealed'), 'gore',
    '  The violence is off-page and brief, not gore.  ')::text, true);
select set_config('test.appeal2', public.appeal_content_warning(pg_temp.c('appealed'), 'gore',
    'Asking again, with a different message this time.')::text, true);
select pg_temp.be(null);
select pg_temp.must(
  current_setting('test.appeal1') = current_setting('test.appeal2')
  and (select count(*) = 1 from public.keeper_tasks where target_id = pg_temp.c('appealed') and type = 'tag_appeal')
  and (select type = 'tag_appeal' and status = 'open'
          and dedupe_key = 'tag_appeal:' || pg_temp.c('appealed') || ':gore'
          and target_type = 'story'
          and payload->>'tag' = 'gore'
          and payload->>'message' = 'The violence is off-page and brief, not gore.'
          and (payload->>'score')::numeric = 0.95 and (payload->>'level')::int = 3
       from public.keeper_tasks where id = current_setting('test.appeal1')::uuid),
  'appeal opens one task, once');

-- ── 16. The keeper resolves appeals ────────────────────
create temp table t_before_appeal as select
  pg_temp.changed(pg_temp.u('writer')) as changed,
  (select count(*) from public.mod_actions where action = 'content_warning_set' and target_id = pg_temp.c('appealed')) as logged;
select pg_temp.be(pg_temp.u('keeper'));
select public.resolve_keeper_task(current_setting('test.appeal1')::uuid, 'remove', 'hwtest fair point');
select pg_temp.be(null);
select pg_temp.must(
  pg_temp.sys(pg_temp.c('appealed'), 'gore') = 'dismissed'
  and (select status = 'dismissed' from public.book_content_warnings
       where book_id = pg_temp.c('appealed') and tag = 'gore' and source = 'keeper')
  and (select status = 'resolved' and resolved_by = pg_temp.u('keeper')
       from public.keeper_tasks where id = current_setting('test.appeal1')::uuid)
  and (select count(*) from public.mod_actions where action = 'content_warning_set' and target_id = pg_temp.c('appealed'))
        = (select logged from t_before_appeal) + 1
  and pg_temp.changed(pg_temp.u('writer')) = (select changed from t_before_appeal) + 1,
  'resolve remove takes the tag off');

select pg_temp.be(pg_temp.u('writer'));
select set_config('test.appeal3', public.appeal_content_warning(pg_temp.c('appealed'), 'self_harm',
    'Nobody in this story harms themselves, please look again.')::text, true);
select pg_temp.be(pg_temp.u('keeper'));
select public.resolve_keeper_task(current_setting('test.appeal3')::uuid, 'uphold', 'hwtest chapter three');
select pg_temp.be(null);
select pg_temp.must(
  pg_temp.sys(pg_temp.c('appealed'), 'self_harm') = 'applied'
  and not exists (select 1 from public.book_content_warnings
                  where book_id = pg_temp.c('appealed') and tag = 'self_harm' and source = 'keeper')
  and (select status = 'resolved' from public.keeper_tasks where id = current_setting('test.appeal3')::uuid)
  and (select count(*) = 1 from public.notifications
       where user_id = pg_temp.u('writer') and kind = 'content_warning_appeal'
         and title = 'Your content warning appeal was reviewed: the warning stays'
         and body = 'hwtest chapter three'),
  'resolve uphold keeps it and tells the author');

-- The upheld tag is still applied, so only the decided appeal stands in the way.
select pg_temp.be(pg_temp.u('writer'));
select set_config('test.appeal4', pg_temp.state($q$select public.appeal_content_warning(pg_temp.c('appealed'), 'self_harm',
    'I still think this is wrong, please look once more.')$q$), true);
select pg_temp.be(null);
select pg_temp.must(
  current_setting('test.appeal4') = '23505'
  and (select count(*) = 1 from public.keeper_tasks
       where target_id = pg_temp.c('appealed') and type = 'tag_appeal' and payload->>'tag' = 'self_harm')
  and (select status = 'resolved' from public.keeper_tasks where id = current_setting('test.appeal3')::uuid),
  'a second appeal after a decision is refused');

-- ── 17. The keeper reviews possible tags ───────────────
create temp table t_before_review as select pg_temp.notes(pg_temp.u('writer')) as notes;
select set_config('test.review_gore', pg_temp.task(pg_temp.c('review'), 'tag_review', 'gore')::text, true);
select set_config('test.review_self', pg_temp.task(pg_temp.c('review'), 'tag_review', 'self_harm')::text, true);
select pg_temp.be(pg_temp.u('keeper'));
select public.resolve_keeper_task(current_setting('test.review_gore')::uuid, 'promote');
select public.resolve_keeper_task(current_setting('test.review_self')::uuid, 'dismiss', 'hwtest not really');
select pg_temp.be(null);
select pg_temp.must(
  pg_temp.sys(pg_temp.c('review'), 'gore') = 'applied'
  and not exists (select 1 from public.book_content_warnings
                  where book_id = pg_temp.c('review') and tag = 'gore' and source = 'keeper')
  and (select status = 'resolved' from public.keeper_tasks where id = current_setting('test.review_gore')::uuid)
  and pg_temp.notes(pg_temp.u('writer')) = (select notes from t_before_review) + 1
  and (select count(*) = 1 from public.notifications
       where user_id = pg_temp.u('writer') and kind = 'content_warning_added'
         and title = 'A content warning was added to your story'
         and href = '/library/read/' || pg_temp.c('review') || '/'),
  'review promote applies and notifies');

update public.books set content = 'Body, darker' where id = pg_temp.c('review');
select set_config('test.saved', public.save_content_warnings(pg_temp.c('review'), pg_temp.q(pg_temp.c('review')),
    pg_temp.res('{"gore":[0.60,1],"self_harm":[0.99,3]}'), p_live => true)::text, true);
select pg_temp.must(
  current_setting('test.saved')::boolean
  and (select status = 'dismissed' from public.keeper_tasks where id = current_setting('test.review_self')::uuid)
  and pg_temp.sys(pg_temp.c('review'), 'self_harm') = 'dismissed'
  and pg_temp.notes(pg_temp.u('writer')) = (select notes from t_before_review) + 1
  and (select count(*) = 1 from public.keeper_tasks
       where target_id = pg_temp.c('review') and type = 'tag_review' and payload->>'tag' = 'self_harm'),
  'review dismiss is sticky');

-- A review dismissed late never takes down a tag that is already applied.
select set_config('test.late_review', public.create_keeper_task(
    p_type => 'tag_review', p_dedupe_key => 'hwtest:late-review', p_target_type => 'story',
    p_target_id => pg_temp.c('review'), p_payload => '{"tag":"gore"}')::text, true);
select pg_temp.be(pg_temp.u('keeper'));
select public.resolve_keeper_task(current_setting('test.late_review')::uuid, 'dismiss');
select pg_temp.be(null);
select pg_temp.must(pg_temp.sys(pg_temp.c('review'), 'gore') = 'applied',
  'review dismiss is sticky (an applied tag stays)');

-- ── 18. The keeper handles failed checks ───────────────
insert into public.books (id, title, lede, content, author_id) values
  (pg_temp.c('retry'),    'hwtest Retry',    'L', 'Body', pg_temp.u('writer')),
  (pg_temp.c('accepted'), 'hwtest Accepted', 'L', 'Body', pg_temp.u('writer'));
select pg_temp.claimed(pg_temp.c('retry'));
select pg_temp.claimed(pg_temp.c('accepted'));
select public.fail_warning_check(pg_temp.c('retry'), pg_temp.q(pg_temp.c('retry')), 'hwtest down', true);
select public.fail_warning_check(pg_temp.c('accepted'), pg_temp.q(pg_temp.c('accepted')), 'too_long', true);
select set_config('test.retry_q', pg_temp.q(pg_temp.c('retry'))::text, true);
select set_config('test.retry_task', pg_temp.task(pg_temp.c('retry'), 'tag_check_failed')::text, true);
select set_config('test.accept_task', pg_temp.task(pg_temp.c('accepted'), 'tag_check_failed')::text, true);
select pg_temp.must(
  current_setting('test.retry_task') <> '' and current_setting('test.accept_task') <> ''
  and not exists (select 1 from public.claim_warning_checks(1, pg_temp.c('retry'))),
  'retry makes a given-up story claimable again (gave up first)');

select pg_temp.be(pg_temp.u('keeper'));
select public.resolve_keeper_task(current_setting('test.retry_task')::uuid, 'retry');
select public.resolve_keeper_task(current_setting('test.accept_task')::uuid, 'accept', 'hwtest too long to check');
select pg_temp.be(null);
select pg_temp.must(
  (select attempts = 0 and last_attempt_at is null and gave_up_at is null and last_error is null
          and queued_at = current_setting('test.retry_q')::timestamptz
   from public.book_warning_checks where book_id = pg_temp.c('retry'))
  and (select status = 'resolved' from public.keeper_tasks where id = current_setting('test.retry_task')::uuid),
  'retry makes a given-up story claimable again');
select pg_temp.must(pg_temp.claimed(pg_temp.c('retry')),
  'retry makes a given-up story claimable again (claimed)');

-- Same text, same queued_at: the keeper must still hear of the second failure.
select public.fail_warning_check(pg_temp.c('retry'), pg_temp.q(pg_temp.c('retry')), 'hwtest down again', true);
select pg_temp.must(
  (select gave_up_at is not null from public.book_warning_checks where book_id = pg_temp.c('retry'))
  and (select count(*) = 2 from public.keeper_tasks where target_id = pg_temp.c('retry') and type = 'tag_check_failed')
  and pg_temp.tasks(pg_temp.c('retry'), 'tag_check_failed') = 1
  and pg_temp.task(pg_temp.c('retry'), 'tag_check_failed') <> current_setting('test.retry_task')::uuid,
  'a second give-up after retry opens a new task');

select pg_temp.must(
  (select checked_at is not null and checked_at >= queued_at
   from public.book_warning_checks where book_id = pg_temp.c('accepted'))
  and (select status = 'dismissed' from public.keeper_tasks where id = current_setting('test.accept_task')::uuid)
  and not exists (select 1 from public.claim_warning_checks(5, pg_temp.c('accepted'))),
  'accept marks it checked');

-- ── 19. Gone stories and unknown actions ───────────────
insert into public.books (id, title, lede, content, author_id) values
  (pg_temp.c('gone'), 'hwtest Gone', 'L', 'Body', pg_temp.u('writer'));
select public.save_content_warnings(pg_temp.c('gone'), pg_temp.q(pg_temp.c('gone')),
    pg_temp.res('{"gore":[0.60,1]}'), p_live => true);
select set_config('test.gone_task', pg_temp.task(pg_temp.c('gone'), 'tag_review', 'gore')::text, true);
select set_config('test.gone_check', public.create_keeper_task(
    p_type => 'tag_check_failed', p_dedupe_key => 'hwtest:gone-check', p_target_type => 'story',
    p_target_id => pg_temp.c('gone'))::text, true);
select set_config('test.gone_appeal', public.create_keeper_task(
    p_type => 'tag_appeal', p_dedupe_key => 'hwtest:gone-appeal', p_target_type => 'story',
    p_target_id => pg_temp.c('gone'), p_payload => '{"tag":"gore"}')::text, true);
delete from public.books where id = pg_temp.c('gone');
select pg_temp.be(pg_temp.u('keeper'));
select public.resolve_keeper_task(current_setting('test.gone_task')::uuid, 'promote');
select public.resolve_keeper_task(current_setting('test.gone_check')::uuid, 'retry');
select public.resolve_keeper_task(current_setting('test.gone_appeal')::uuid, 'remove', 'hwtest');
select pg_temp.be(null);
select pg_temp.must(
  (select count(*) = 3 and bool_and(status = 'dismissed') from public.keeper_tasks
   where id in (current_setting('test.gone_task')::uuid, current_setting('test.gone_check')::uuid,
                current_setting('test.gone_appeal')::uuid)),
  'a task whose story is gone is dismissed');

-- One open task of each new type, on a story that exists, plus a manual one.
select set_config('test.unknown', (select string_agg(public.create_keeper_task(
    p_type => t, p_dedupe_key => 'hwtest:unknown:' || t, p_target_type => 'story',
    p_target_id => pg_temp.c('appealed'), p_payload => '{"tag":"gore"}')::text, ',')
  from unnest(array['tag_review', 'tag_appeal', 'tag_check_failed']) t), true);
select set_config('test.manual', public.create_keeper_task(
    p_type => 'manual', p_dedupe_key => 'hwtest:manual', p_payload => '{"title":"hwtest"}')::text, true);
select pg_temp.be(pg_temp.u('keeper'));
select set_config('test.unknown_states', (select string_agg(pg_temp.state(format(
    'select public.resolve_keeper_task(%L, %L)', id, 'nope')), ',')
  from unnest(string_to_array(current_setting('test.unknown') || ',' || current_setting('test.manual'), ',')) id), true);
select public.resolve_keeper_task(current_setting('test.manual')::uuid, 'done');
select pg_temp.be(null);
select pg_temp.must(
  current_setting('test.unknown_states') = 'HW012,HW012,HW012,HW012'
  and (select count(*) = 3 and bool_and(status = 'open') from public.keeper_tasks
       where id = any(string_to_array(current_setting('test.unknown'), ',')::uuid[]))
  and (select status = 'resolved' from public.keeper_tasks where id = current_setting('test.manual')::uuid),
  'an unknown action is still refused');

-- ── 20. Sweep, requeue, dispatch ───────────────────────
-- 'warned' loses its check row; so does a hidden story, which must stay out.
delete from public.book_warning_checks where book_id in (pg_temp.c('warned'), pg_temp.c('hidden'));
insert into public.books (id, title, lede, content, author_id) values
  (pg_temp.c('stuck'), 'hwtest Stuck', 'L', 'Body', pg_temp.u('writer'));
-- A tenth attempt that crashed before it could report.
update public.book_warning_checks
   set attempts = 10, last_attempt_at = now() - interval '7 hours'
 where book_id = pg_temp.c('stuck');
-- Controls. Tried an hour ago: not stranded yet.
insert into public.books (id, title, lede, content, author_id) values
  (pg_temp.c('recent'), 'hwtest Recent', 'L', 'Body', pg_temp.u('writer'));
update public.book_warning_checks
   set attempts = 10, last_attempt_at = now() - interval '1 hour'
 where book_id = pg_temp.c('recent');
-- Stranded, but the author removed the story: nobody can see it.
update public.book_warning_checks
   set attempts = 10, last_attempt_at = now() - interval '7 hours'
 where book_id = pg_temp.c('removed');
create temp table t_unchecked as
  select b.id from public.books b
   where b.mod_status <> 'hidden' and not b.removed_by_author and b.content ~ '\S'
     and not exists (select 1 from public.book_warning_checks c where c.book_id = b.id);
select set_config('test.swept', public.sweep_tag_checks()::text, true);
select pg_temp.must(
  current_setting('test.swept')::integer >= 1
  and current_setting('test.swept')::integer = (select count(*) from t_unchecked)
  and pg_temp.c('warned') in (select id from t_unchecked)
  and (select checked_at is null and attempts = 0 and gave_up_at is null
       from public.book_warning_checks where book_id = pg_temp.c('warned'))
  and not exists (select 1 from public.book_warning_checks where book_id = pg_temp.c('hidden'))
  and not exists (select 1 from t_unchecked u
                  where not exists (select 1 from public.book_warning_checks c where c.book_id = u.id)),
  'sweep queues a story that has no check row');
select pg_temp.must(
  (select gave_up_at is not null and attempts = 10 from public.book_warning_checks where book_id = pg_temp.c('stuck'))
  and pg_temp.tasks(pg_temp.c('stuck'), 'tag_check_failed') = 1
  -- Tried too recently: left alone.
  and (select gave_up_at is null from public.book_warning_checks where book_id = pg_temp.c('recent'))
  and not exists (select 1 from public.keeper_tasks where target_id = pg_temp.c('recent'))
  -- Author-removed: left alone.
  and (select gave_up_at is null from public.book_warning_checks where book_id = pg_temp.c('removed'))
  and not exists (select 1 from public.keeper_tasks where target_id = pg_temp.c('removed'))
  -- Given up already: no second task.
  and (select count(*) = 1 from public.keeper_tasks where target_id = pg_temp.c('stranded') and type = 'tag_check_failed')
  and (select count(*) = 2 from public.keeper_tasks where target_id = pg_temp.c('retry') and type = 'tag_check_failed'),
  'sweep gives up a stranded row');
-- A second sweep opens nothing new.
select public.sweep_tag_checks();
select pg_temp.must(
  (select count(*) = 1 from public.keeper_tasks where target_id = pg_temp.c('stuck') and type = 'tag_check_failed'),
  'sweep gives up a stranded row (once)');

select public.requeue_all_warning_checks();
select pg_temp.must(
  (select bool_and(attempts = 0 and last_attempt_at is null and gave_up_at is null and queued_at > checked_at)
   from public.book_warning_checks where checked_at is not null)
  and (select bool_and(gave_up_at is null) from public.book_warning_checks)
  and not exists (select 1 from public.keeper_tasks where type = 'tag_check_failed' and status = 'open')
  and (select status = 'resolved' and resolution = 'auto: requeued' from public.keeper_tasks
       where target_id = pg_temp.c('stuck') and type = 'tag_check_failed'),
  'requeue puts every story back in the queue');

-- No secrets locally: keeper_dispatch only warns. This proves it never raises.
select public.dispatch_tag_checks();

-- ── 21. Grants, public log, schedule ───────────────────
select pg_temp.must(
  (select bool_and(has_function_privilege('authenticated', f, 'execute')
                   and not has_function_privilege('anon', f, 'execute'))
   from unnest(array['public.set_content_warning(uuid,text,boolean,text)',
                     'public.appeal_content_warning(uuid,text,text)']) f)
  and (select bool_and(not has_function_privilege(r, f, 'execute'))
       from unnest(array['authenticated', 'anon']) r,
            unnest(array['public.dispatch_tag_checks()',
                         'public.sweep_tag_checks()',
                         'public.requeue_all_warning_checks()',
                         'public.content_warning_apply(uuid,text,boolean,text)']) f),
  'the new functions have the right grants');

select pg_temp.be_anon();
select set_config('test.public_cw', (select count(*) from public.get_transparency_log(100000)
                                      where action like 'content_warning%')::text, true);
select pg_temp.be(null);
select pg_temp.must(
  (select count(*) >= 3 from public.mod_actions where action = 'content_warning_set')
  and current_setting('test.public_cw')::integer = 0,
  'warning decisions stay out of the public log');

select pg_temp.must(
  (select count(*) = 2 from cron.job
   where (jobname, schedule, command) in (
     ('tag-content-worker', '*/5 * * * *', 'select public.dispatch_tag_checks()'),
     ('tag-check-sweep',    '23 4 * * *',  'select public.sweep_tag_checks()'))),
  'cron jobs exist');

select 'ALL PASS' as result;
rollback;
