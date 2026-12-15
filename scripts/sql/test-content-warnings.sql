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
            when 'others' then '07' when 'malformed' then '08' when 'stranded' then '09'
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

select 'ALL PASS' as result;
rollback;
