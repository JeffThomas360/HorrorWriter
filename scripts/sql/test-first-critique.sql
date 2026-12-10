-- Behaviour test for 20261211000000_first_critique.sql. Rolls back; nothing is kept.
-- Success = final row 'ALL PASS'. Any failure raises 'FAIL: ...'.
--
--   & .\scripts\sql\rehearse.ps1 -Test scripts\sql\test-first-critique.sql -Migration supabase\migrations\20261211000000_first_critique.sql
--
-- Uses throwaway accounts (...0fc0x), stories (...0fcb0x) and two prompts (...0fcf0x).
begin;

do $$ begin
  if to_regprocedure('public.may_post_work()') is null then
    raise exception 'FAIL: the migration is not loaded';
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
  select ('00000000-0000-4000-8000-00000000fc0' || case p_name
            when 'writer' then '1' when 'other' then '2' when 'entrant' then '3'
            when 'mod' then '4' when 'returner' then '5' end)::uuid;
$f$;

-- True when the statement fails with exactly this error code.
create function pg_temp.fails_with(p_sql text, p_code text)
returns boolean language plpgsql as $f$
begin
  execute p_sql;
  return false;
exception when others then
  return sqlstate = p_code;
end $f$;

-- n different words, so the text is long enough and not filler.
create function pg_temp.words(n integer)
returns text language sql immutable as $f$
  select string_agg('word' || g, ' ') from generate_series(1, n) as g;
$f$;

grant execute on function pg_temp.must(boolean, text)     to authenticated, anon;
grant execute on function pg_temp.be(uuid)                to authenticated, anon;
grant execute on function pg_temp.be_anon()               to authenticated, anon;
grant execute on function pg_temp.u(text)                 to authenticated, anon;
grant execute on function pg_temp.fails_with(text, text)  to authenticated, anon;
grant execute on function pg_temp.words(integer)          to authenticated, anon;

-- ── Actors, one story to critique, two live prompts ────
insert into auth.users (id, email, aud, role, instance_id, created_at, email_confirmed_at)
select pg_temp.u(n), 'firstcrit-' || n || '@example.test', 'authenticated', 'authenticated',
       '00000000-0000-0000-0000-000000000000', now() - interval '30 days', now() - interval '30 days'
from unnest(array['writer','other','entrant','mod','returner']) as n;
update public.profiles set mod_role = 'moderator', mod_scope = 'all' where id = pg_temp.u('mod');

-- auth.uid() is null here, so the rule does not apply to this set-up.
insert into public.books (id, title, lede, content, author_id) values
  ('00000000-0000-4000-8000-0000000fcb01', 'hwtest Other''s story', 'L', 'Body', pg_temp.u('other'));
insert into public.ritual_prompts (id, body, status, goes_live_at, source) values
  ('00000000-0000-4000-8000-0000000fcf01', 'First-critique prompt one, for testing only.', 'scheduled', now() - interval '1 day 3 minutes 17 seconds', 'keeper'),
  ('00000000-0000-4000-8000-0000000fcf02', 'First-critique prompt two, for testing only.', 'scheduled', now() - interval '2 days 5 minutes 29 seconds', 'keeper');

-- ── 1. One free post, then a critique is needed ────────
select pg_temp.be(pg_temp.u('writer'));
select pg_temp.must(public.may_post_work() = true, '1: a member who has posted nothing may post');
insert into public.books (id, title, lede, content, author_id) values
  ('00000000-0000-4000-8000-0000000fcb02', 'hwtest First story', 'L', 'Body', pg_temp.u('writer'));
select pg_temp.must(public.may_post_work() = false, '1: after one post, a critique is needed');
select pg_temp.must(
  pg_temp.fails_with($q$insert into public.books (title, lede, content, author_id)
                        values ('hwtest Second story', 'L', 'Body', pg_temp.u('writer'))$q$, 'HW040'),
  '1: a second story is refused with HW040');

-- ── 2. A critique must be 25 words, and it unlocks posting ──
select pg_temp.must(
  pg_temp.fails_with($q$insert into public.book_comments (book_id, author_id, content)
                        values ('00000000-0000-4000-8000-0000000fcb01', pg_temp.u('writer'), pg_temp.words(10))$q$, 'HW041'),
  '2: a 10-word critique is refused with HW041');
select pg_temp.must(
  pg_temp.fails_with($q$insert into public.book_comments (book_id, author_id, content)
                        values ('00000000-0000-4000-8000-0000000fcb01', pg_temp.u('writer'), btrim(repeat('good ', 40)))$q$, 'HW042'),
  '2: forty repeats of one word are refused with HW042');
select pg_temp.must(public.may_post_work() = false, '2: a refused critique unlocks nothing');
insert into public.book_comments (book_id, author_id, content)
  values ('00000000-0000-4000-8000-0000000fcb01', pg_temp.u('writer'), pg_temp.words(25));
select pg_temp.must(public.may_post_work() = true, '2: a 25-word critique unlocks posting');
insert into public.books (id, title, lede, content, author_id) values
  ('00000000-0000-4000-8000-0000000fcb03', 'hwtest Second story', 'L', 'Body', pg_temp.u('writer'));
insert into public.books (title, lede, content, author_id) values
  ('hwtest Third story', 'L', 'Body', pg_temp.u('writer'));
select pg_temp.must(true, '2: after one critique, posting is unlimited');
-- The critique cannot be trimmed afterwards.
select pg_temp.must(
  pg_temp.fails_with($q$update public.book_comments set content = 'Nice.'
                         where book_id = '00000000-0000-4000-8000-0000000fcb01' and author_id = pg_temp.u('writer')$q$, 'HW041'),
  '2: editing the only full critique down to one word is refused');
update public.book_comments set content = pg_temp.words(30)
 where book_id = '00000000-0000-4000-8000-0000000fcb01' and author_id = pg_temp.u('writer');
select pg_temp.must(true, '2: editing it and keeping it full is fine');

-- ── 3. Short follow-ups and author replies are fine ────
insert into public.book_comments (book_id, author_id, content)
  values ('00000000-0000-4000-8000-0000000fcb01', pg_temp.u('writer'), 'Glad that helped.');
select pg_temp.be(pg_temp.u('other'));
insert into public.book_comments (book_id, author_id, content)
  values ('00000000-0000-4000-8000-0000000fcb01', pg_temp.u('other'), 'Thank you!');
select pg_temp.must(true, '3: a critic''s follow-up and the author''s reply may be short');
-- A critique of your own story does not count as giving one.
insert into public.book_comments (book_id, author_id, content)
  values ('00000000-0000-4000-8000-0000000fcb01', pg_temp.u('other'), pg_temp.words(30));
select pg_temp.must(public.may_post_work() = false, '3: commenting on your own story unlocks nothing');

-- ── 4. Ritual entries count as posts; critiques of entries count as critiques ──
select pg_temp.be(pg_temp.u('entrant'));
select public.ritual_publish_entry('00000000-0000-4000-8000-0000000fcf01', 'hwtest Entry one', pg_temp.words(120));
select pg_temp.must(public.may_post_work() = false, '4: a Ritual entry is the one free post');
select pg_temp.must(
  pg_temp.fails_with($q$select public.ritual_publish_entry('00000000-0000-4000-8000-0000000fcf02', 'hwtest Entry two', pg_temp.words(120))$q$, 'HW040'),
  '4: a second entry is refused with HW040');
select pg_temp.must(
  pg_temp.fails_with($q$insert into public.books (title, lede, content, author_id)
                        values ('hwtest Story after entry', 'L', 'Body', pg_temp.u('entrant'))$q$, 'HW040'),
  '4: a story after an entry is refused too');
select pg_temp.be(null);
create temp table t_entry as
  select e.id, e.thread_id from public.posts e
   where e.author_id = pg_temp.u('entrant') and e.title = 'hwtest Entry one';
grant select on t_entry to authenticated;

select pg_temp.be(pg_temp.u('other'));
select pg_temp.must(
  pg_temp.fails_with($q$insert into public.posts (thread_id, author_id, parent_post_id, content)
                        select thread_id, pg_temp.u('other'), id, pg_temp.words(8) from t_entry$q$, 'HW041'),
  '4: a short critique of an entry is refused with HW041');
insert into public.posts (thread_id, author_id, parent_post_id, content)
  select thread_id, pg_temp.u('other'), id, pg_temp.words(26) from t_entry;
select pg_temp.must(public.may_post_work() = true, '4: a 25-word critique of an entry unlocks posting');
select pg_temp.be(pg_temp.u('entrant'));
insert into public.posts (thread_id, author_id, parent_post_id, content)
  select thread_id, pg_temp.u('entrant'), id, 'Thanks, that is useful.' from t_entry;
select pg_temp.must(true, '4: the entry''s author may answer briefly');
-- A reply to a critique is conversation: any member, any length.
select pg_temp.be(pg_temp.u('writer'));
insert into public.posts (thread_id, author_id, parent_post_id, content)
  select c.thread_id, pg_temp.u('writer'), c.id, 'Agreed.'
    from public.posts c join t_entry e on e.id = c.parent_post_id
   where c.author_id = pg_temp.u('other');
select pg_temp.must(
  (select count(*) = 1 from public.posts where author_id = pg_temp.u('writer') and content = 'Agreed.'),
  '4: a short reply to a critique is accepted');
-- Ordinary forum replies are not critiques and are not held to 25 words.

-- ── 5. Moderators are exempt ───────────────────────────
select pg_temp.be(pg_temp.u('mod'));
insert into public.books (title, lede, content, author_id) values ('hwtest Mod one', 'L', 'Body', pg_temp.u('mod'));
insert into public.books (title, lede, content, author_id) values ('hwtest Mod two', 'L', 'Body', pg_temp.u('mod'));
insert into public.book_comments (book_id, author_id, content)
  values ('00000000-0000-4000-8000-0000000fcb01', pg_temp.u('mod'), 'Noted.');
select pg_temp.must(public.may_post_work() = true, '5: a moderator is not gated');

-- ── 6. Restores are recognised by a server record, not by a date ──
select pg_temp.be(pg_temp.u('returner'));
insert into public.books (title, lede, content, author_id) values ('hwtest Returner one', 'L', 'Body', pg_temp.u('returner'));
select pg_temp.must(
  pg_temp.fails_with($q$insert into public.books (title, lede, content, author_id, created_at)
                        values ('hwtest Backdated', 'L', 'Body', pg_temp.u('returner'), now() - interval '40 days')$q$, 'HW040'),
  '6: an old date alone does not get past the rule');

-- An unseal grant (written by the sealed-writing function) lets old-dated stories back in.
select pg_temp.be(null);
insert into public.unseal_grants (user_id) values (pg_temp.u('returner'));
select pg_temp.be(pg_temp.u('returner'));
insert into public.books (title, lede, content, author_id, created_at)
  values ('hwtest Unsealed', 'L', 'Body', pg_temp.u('returner'), now() - interval '40 days');
select pg_temp.must(
  pg_temp.fails_with($q$insert into public.books (title, lede, content, author_id)
                        values ('hwtest Returner new', 'L', 'Body', pg_temp.u('returner'))$q$, 'HW040'),
  '6: with a grant, an unsealed story passes and a new one is still refused');
select pg_temp.must(
  pg_temp.fails_with($q$insert into public.unseal_grants (user_id) values (pg_temp.u('writer'))$q$, '42501'),
  '6: a member cannot write themselves a grant');

-- A story coming back from the vault passes: the vault holds its id for this member.
select pg_temp.be(null);
delete from public.unseal_grants where user_id = pg_temp.u('returner');
insert into public.story_vault (owner_id, book_id, nonce, key_version, bundle)
  select pg_temp.u('returner'), '00000000-0000-4000-8000-0000000fcb09', gen_random_uuid(),
         (select max(version) from public.ritual_vault_keys), decode(repeat('00', 64), 'hex');
select pg_temp.be(pg_temp.u('returner'));
insert into public.books (id, title, lede, content, author_id)
  values ('00000000-0000-4000-8000-0000000fcb09', 'hwtest Back from the vault', 'L', 'Body', pg_temp.u('returner'));
select pg_temp.must(true, '6: a vault restore passes');

-- ── 7. Only the caller's own state is exposed ──────────
select pg_temp.must(
  pg_temp.fails_with($q$select public.member_may_post(pg_temp.u('writer'))$q$, '42501'),
  '7: a member cannot ask about another member');
select pg_temp.be_anon();
select pg_temp.must(pg_temp.fails_with('select public.may_post_work()', '42501'),
  '7: a visitor cannot call may_post_work()');
select pg_temp.be(null);

select 'ALL PASS' as result;
rollback;
