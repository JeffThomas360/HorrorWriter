-- Behaviour test for 20261210000000_choose_handle.sql. Rolls back; nothing is kept.
-- Success = final row 'ALL PASS'. Any failure raises 'FAIL: ...'.
-- The row before it, will_be_asked, is how many current members will be asked to
-- choose a handle at their next visit.
--
--   & .\scripts\sql\rehearse.ps1 -Test scripts\sql\test-choose-handle.sql -Migration supabase\migrations\20261210000000_choose_handle.sql
--
-- Uses throwaway accounts (...0c4a0x).
begin;

do $$ begin
  if to_regprocedure('public.handle_needs_choosing()') is null then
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
  select ('00000000-0000-4000-8000-0000000c4a0' || case p_name when 'new' then '1' when 'other' then '2' end)::uuid;
$f$;

create function pg_temp.refused(p_sql text)
returns boolean language plpgsql as $f$
begin
  execute p_sql;
  return false;
exception when insufficient_privilege then
  return true;
end $f$;

grant execute on function pg_temp.must(boolean, text) to authenticated, anon;
grant execute on function pg_temp.be(uuid)            to authenticated, anon;
grant execute on function pg_temp.be_anon()           to authenticated, anon;
grant execute on function pg_temp.u(text)             to authenticated, anon;
grant execute on function pg_temp.refused(text)       to authenticated, anon;

-- ── 0. The backfill, on the real members ───────────────
-- Read before any throwaway account exists. Nobody whose handle they chose
-- themselves may be flagged: every flagged handle has a generated shape.
select pg_temp.must(
  not exists (
    select 1 from public.profiles p
     where not p.handle_chosen
       and p.handle is not null
       and p.handle !~ '^user-[0-9a-f]{8}$'
       and right(p.handle, 5) !~ '^-[0-9a-f]{4}$'),
  '0: only generated-looking handles are flagged');
create temp table t_asked as
  select count(*) filter (where not handle_chosen) as will_be_asked, count(*) as members
    from public.profiles;

-- ── Actors: handle_new_user() creates their profiles ───
insert into auth.users (id, email, aud, role, instance_id, created_at, email_confirmed_at) values
  (pg_temp.u('new'),   'hc.private.name@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', now(), now()),
  (pg_temp.u('other'), 'hc-other@example.test',        'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', now(), now());

-- ── 1. A new member gets nothing from their email address ──
select pg_temp.must((select handle ~ '^writer-[0-9a-f]{8}$' from public.profiles where id = pg_temp.u('new')),
  '1: the handle is a neutral placeholder');
select pg_temp.must((select display_name = 'Writer' from public.profiles where id = pg_temp.u('new')),
  '1: the display name is "Writer"');
select pg_temp.must(
  (select handle not like '%private%' and display_name not like '%private%' from public.profiles where id = pg_temp.u('new')),
  '1: no part of the email address is used');
select pg_temp.must((select not handle_chosen from public.profiles where id = pg_temp.u('new')),
  '1: a new profile starts unchosen');
select pg_temp.must(
  (select count(distinct handle) = 2 from public.profiles where id in (pg_temp.u('new'), pg_temp.u('other'))),
  '1: two new members get different placeholders');

-- ── 2. They are told to choose, and choosing settles it ──
select pg_temp.be(pg_temp.u('new'));
select pg_temp.must(public.handle_needs_choosing() = true, '2: a new member needs to choose');
update public.profiles set handle = 'hwtest-pen-name', display_name = 'hwtest-pen-name', handle_chosen = true
 where id = pg_temp.u('new');
select pg_temp.must(public.handle_needs_choosing() = false, '2: after choosing, they are not asked again');
select pg_temp.be(null);
select pg_temp.must((select handle = 'hwtest-pen-name' from public.profiles where id = pg_temp.u('new')),
  '2: the chosen handle is saved');

-- ── 3. Keeping the current handle also settles it ──
select pg_temp.be(pg_temp.u('other'));
select pg_temp.must(public.handle_needs_choosing() = true, '3: the second member needs to choose');
update public.profiles set handle_chosen = true where id = pg_temp.u('other');
select pg_temp.must(public.handle_needs_choosing() = false, '3: keeping the handle settles it');

-- ── 4. Nobody can read or change another member's state ──
update public.profiles set handle_chosen = false where id = pg_temp.u('new');
select pg_temp.must(pg_temp.refused('select handle_chosen from public.profiles limit 1'),
  '4: a member cannot read the handle_chosen column');
select pg_temp.be(null);
select pg_temp.must((select handle_chosen from public.profiles where id = pg_temp.u('new')),
  '4: a member cannot change another member''s state');
select pg_temp.be_anon();
select pg_temp.must(pg_temp.refused('select handle_chosen from public.profiles limit 1'),
  '4: a visitor cannot read the handle_chosen column');
select pg_temp.must(pg_temp.refused('select public.handle_needs_choosing()'),
  '4: a visitor cannot call handle_needs_choosing()');
select pg_temp.be(null);

-- ── 5. The public columns still read as before ──
select pg_temp.be_anon();
select pg_temp.must(
  (select count(*) = 1 from (select id, handle, display_name from public.profiles where id = pg_temp.u('new')) s),
  '5: a visitor can still read a public profile');
select pg_temp.be(null);

select will_be_asked, members from t_asked;
select 'ALL PASS' as result;
rollback;
