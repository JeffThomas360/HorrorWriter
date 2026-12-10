-- Behaviour test for 20261212000000_handle_required.sql. Rolls back; nothing is kept.
-- Success = final row 'ALL PASS'. Any failure raises 'FAIL: ...'.
-- The row before it, will_be_asked, is how many current members will be asked to
-- choose a handle at their next visit.
--
--   & .\scripts\sql\rehearse.ps1 -Test scripts\sql\test-handle-required.sql -Migration supabase\migrations\20261212000000_handle_required.sql
--
-- Uses throwaway accounts (...0c4b0x).
begin;

do $$ begin
  if to_regprocedure('public.handle_is_generated(text, text)') is null then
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

create function pg_temp.u(p_name text)
returns uuid language sql immutable as $f$
  select ('00000000-0000-4000-8000-0000000c4b0' || case p_name when 'old' then '1' when 'new' then '2' end)::uuid;
$f$;

grant execute on function pg_temp.must(boolean, text) to authenticated;
grant execute on function pg_temp.be(uuid)            to authenticated;
grant execute on function pg_temp.u(text)             to authenticated;

-- ── 0. The backfill, on the real members ───────────────
select pg_temp.must(
  not exists (
    select 1 from public.profiles p join auth.users u on u.id = p.id
     where p.handle_chosen and public.handle_is_generated(p.handle, u.email)),
  '0: nobody is marked as chosen with a generated handle');
create temp table t_asked as
  select count(*) filter (where not handle_chosen) as will_be_asked, count(*) as members
    from public.profiles;

-- ── Actors ─────────────────────────────────────────────
insert into auth.users (id, email, aud, role, instance_id, created_at, email_confirmed_at) values
  (pg_temp.u('old'), 'hr.private.name@example.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', now(), now()),
  (pg_temp.u('new'), 'hr-new@example.test',          'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', now(), now());
-- An existing member with the old email-made handle.
update public.profiles set handle = 'hr.private.name-3fa1', display_name = 'hr.private.name'
 where id = pg_temp.u('old');

-- ── 1. An email-made handle cannot be kept ─────────────
select pg_temp.be(pg_temp.u('old'));
update public.profiles set handle_chosen = true where id = pg_temp.u('old');
select pg_temp.must(public.handle_needs_choosing() = true, '1: "keeping" an email-made handle does not settle it');

-- ── 2. A placeholder cannot be kept either ─────────────
select pg_temp.be(pg_temp.u('new'));
update public.profiles set handle_chosen = true where id = pg_temp.u('new');
select pg_temp.must(public.handle_needs_choosing() = true, '2: "keeping" the placeholder does not settle it');

-- ── 3. Choosing a handle of their own settles it ───────
select pg_temp.be(pg_temp.u('old'));
update public.profiles set handle = 'hwtest-night-owl', handle_chosen = true where id = pg_temp.u('old');
select pg_temp.must(public.handle_needs_choosing() = false, '3: a handle of their own settles it');
-- Their email name without the generated suffix is their choice to make.
update public.profiles set handle = 'hr.private.name', handle_chosen = true where id = pg_temp.u('old');
select pg_temp.must(public.handle_needs_choosing() = false, '3: a plain name they typed is theirs');

-- ── 4. Going back to a generated handle asks again ─────
update public.profiles set handle = 'hr.private.name-3fa1' where id = pg_temp.u('old');
select pg_temp.must(public.handle_needs_choosing() = true, '4: changing back to the email-made handle asks again');

-- ── 5. Other profile edits are untouched ───────────────
select pg_temp.be(pg_temp.u('new'));
update public.profiles set display_name = 'hwtest Someone' where id = pg_temp.u('new');
select pg_temp.be(null);
select pg_temp.must((select display_name = 'hwtest Someone' from public.profiles where id = pg_temp.u('new')),
  '5: a display-name edit still saves');

select will_be_asked, members from t_asked;
select 'ALL PASS' as result;
rollback;
