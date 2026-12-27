-- Behaviour test for 20261223000000_member_badges.sql. Rolls back; nothing is kept.
-- Success = final row 'ALL PASS'. Any failure raises 'FAIL: ...'.
--
--   & .\scripts\sql\rehearse.ps1 -Test scripts\sql\test-member-badges.sql -Migration supabase\migrations\20261223000000_member_badges.sql
--
-- Uses throwaway accounts (...cc0xx) and badges named 'hwtest ...'.
begin;

do $$ begin
  if to_regprocedure('public.set_member_badge(uuid,uuid,boolean)') is null then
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
  select ('00000000-0000-4000-8000-0000000cc0' || case p_name
            when 'keeper' then '01' when 'warden' then '02' when 'member' then '03' when 'other' then '04'
          end)::uuid;
$f$;

-- The SQLSTATE a statement fails with, or 'ok'.
create function pg_temp.code(p_sql text)
returns text language plpgsql as $f$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end $f$;

create function pg_temp.badge(p_label text)
returns uuid language sql as $f$
  select id from public.member_badges where label = p_label;
$f$;

grant execute on function pg_temp.must(boolean, text) to authenticated, anon;
grant execute on function pg_temp.be(uuid)            to authenticated, anon;
grant execute on function pg_temp.be_anon()           to authenticated, anon;
grant execute on function pg_temp.u(text)             to authenticated, anon;
grant execute on function pg_temp.code(text)          to authenticated, anon;
grant execute on function pg_temp.badge(text)         to authenticated, anon;

-- ── Actors ─────────────────────────────────────────────
-- handle_new_user() creates their profiles.
insert into auth.users (id, email, aud, role, instance_id, created_at, email_confirmed_at)
select pg_temp.u(n), 'memberbadges-' || n || '@example.test', 'authenticated', 'authenticated',
       '00000000-0000-0000-0000-000000000000', now() - interval '30 days', now() - interval '30 days'
from unnest(array['keeper','warden','member','other']) as n;
update public.profiles set mod_role = 'keeper', mod_scope = 'all' where id = pg_temp.u('keeper');
update public.profiles set mod_role = 'warden', mod_scope = 'all' where id = pg_temp.u('warden');

create temp table t_before as select count(*) as log from public.mod_actions;
create temp table t_staff as select * from public.mod_role_badges;

-- ── 1. A Keeper adds badges, tidied up ─────────────────
select pg_temp.be(pg_temp.u('keeper'));
select public.save_member_badge(null, ' 🩸 ', '  hwtest   Founding  Member ');
select public.save_member_badge(null, '🖋️', 'hwtest First Critic');
select pg_temp.must(exists (select 1 from public.member_badges
                             where label = 'hwtest Founding Member' and emoji = '🩸'),
  '1: the badge is saved with stray spaces removed');

-- ── 2. Bad badges are refused ──────────────────────────
select pg_temp.must(pg_temp.code($q$select public.save_member_badge(null, '', 'hwtest x')$q$) = '22023', '2: no emoji');
select pg_temp.must(pg_temp.code($q$select public.save_member_badge(null, '🩸', '   ')$q$) = '22023', '2: no name');
select pg_temp.must(pg_temp.code($q$select public.save_member_badge(null, null, null)$q$) = '22023', '2: nulls');
select pg_temp.must(pg_temp.code($q$select public.save_member_badge(null, repeat('🩸', 17), 'hwtest x')$q$) = '22023', '2: emoji too long');
select pg_temp.must(pg_temp.code($q$select public.save_member_badge(null, '🩸', repeat('x', 41))$q$) = '22023', '2: name too long');
select pg_temp.must(pg_temp.code($q$select public.save_member_badge(null, '🩸', 'HWTEST founding member')$q$) = '23505',
  '2: a name already in use, whatever the capitals');
select pg_temp.must(pg_temp.code($q$select public.save_member_badge(pg_temp.badge('hwtest First Critic'), '🩸', 'hwtest Founding Member')$q$) = '23505',
  '2: renaming onto a name already in use');

-- ── 3. No passing as staff ─────────────────────────────
select pg_temp.must(pg_temp.code(format('select public.save_member_badge(null, %L, %L)', '🩸', upper(r.role))) = '22023',
  '3: the staff role ' || r.role) from public.mod_role_badges r;
select public.set_role_badge('warden', '🕯️', 'hwtest Lampbearer');
select pg_temp.must(pg_temp.code($q$select public.save_member_badge(null, '🩸', 'HWTEST lampbearer')$q$) = '22023',
  '3: a staff badge''s own name after a rename');
select pg_temp.must(pg_temp.code($q$select public.save_member_badge(null, '🩸', 'Warden')$q$) = '22023',
  '3: the role stays reserved after its badge is renamed');
select pg_temp.must(pg_temp.code($q$select public.set_role_badge('warden', '🕯️', 'hwtest founding member')$q$) = '23505',
  '3: a staff badge cannot take a member badge''s name either');

-- ── 4. Giving a badge, and what it changes ─────────────
select public.set_member_badge(pg_temp.badge('hwtest Founding Member'), pg_temp.u('member'), true);
select public.set_member_badge(pg_temp.badge('hwtest Founding Member'), pg_temp.u('member'), true);
select public.set_member_badge(pg_temp.badge('hwtest Founding Member'), pg_temp.u('other'), true);
select public.set_member_badge(pg_temp.badge('hwtest First Critic'), pg_temp.u('member'), true);
select pg_temp.must((select count(*) from public.member_badge_grants where user_id = pg_temp.u('member')) = 2,
  '4: the member has both badges, once each');
select pg_temp.must((select mod_role is null from public.profiles where id = pg_temp.u('member')),
  '4: a badge gives no role');
select pg_temp.must(pg_temp.code($q$select public.set_member_badge(gen_random_uuid(), pg_temp.u('member'), true)$q$) = 'P0002', '4: no such badge');
select pg_temp.must(pg_temp.code($q$select public.set_member_badge(pg_temp.badge('hwtest First Critic'), gen_random_uuid(), true)$q$) = 'P0002', '4: no such member');
select pg_temp.must(pg_temp.code($q$select public.set_member_badge(pg_temp.badge('hwtest First Critic'), pg_temp.u('other'), null)$q$) = '22023', '4: neither give nor take');

-- ── 5. Renaming keeps every holder ─────────────────────
select public.save_member_badge(pg_temp.badge('hwtest Founding Member'), '🦇', 'hwtest Founder');
select public.save_member_badge(pg_temp.badge('hwtest Founder'), '🦇', 'hwtest Founder');
select pg_temp.must((select count(*) from public.member_badge_grants
                      where badge_id = pg_temp.badge('hwtest Founder')) = 2, '5: both holders keep the renamed badge');

-- ── 6. Taking one back ─────────────────────────────────
select public.set_member_badge(pg_temp.badge('hwtest First Critic'), pg_temp.u('member'), false);
select public.set_member_badge(pg_temp.badge('hwtest First Critic'), pg_temp.u('member'), false);
select pg_temp.must(not exists (select 1 from public.member_badge_grants
                                 where badge_id = pg_temp.badge('hwtest First Critic')), '6: taken back');

-- ── 7. Nobody below Keeper can change anything ─────────
select pg_temp.be(pg_temp.u(n)) , pg_temp.must(
    pg_temp.code($q$select public.save_member_badge(null, '🩸', 'hwtest sneaky')$q$) = '42501'
    and pg_temp.code($q$select public.delete_member_badge(pg_temp.badge('hwtest Founder'))$q$) = '42501'
    and pg_temp.code($q$select public.set_member_badge(pg_temp.badge('hwtest Founder'), pg_temp.u('member'), false)$q$) = '42501'
    and pg_temp.code($q$insert into public.member_badges (emoji, label) values ('🩸', 'hwtest sneaky')$q$) = '42501'
    and pg_temp.code($q$insert into public.member_badge_grants (badge_id, user_id) values (pg_temp.badge('hwtest First Critic'), pg_temp.u('member'))$q$) = '42501'
    and pg_temp.code($q$delete from public.member_badge_grants$q$) = '42501',
  '7: refused for a ' || n)
from unnest(array['warden','member']) as n;

-- ── 8. Visitors can read them, and only read ───────────
select pg_temp.be_anon();
select pg_temp.must((select count(*) from public.member_badge_grants g join public.member_badges b on b.id = g.badge_id
                      where b.label = 'hwtest Founder') = 2, '8: a visitor sees who has a badge');
-- Asked, not tried: on some Supabase Postgres builds (17.6.1.111 for one) a visitor calling a
-- function they have no grant on crashes the whole server, not just the call.
select pg_temp.must(not has_function_privilege('anon', f, 'execute'), '8: a visitor cannot call ' || f)
from unnest(array['public.save_member_badge(uuid,text,text)', 'public.delete_member_badge(uuid)',
                  'public.set_member_badge(uuid,uuid,boolean)']) as f;
select pg_temp.must(pg_temp.code($q$delete from public.member_badges$q$) = '42501', '8: a visitor cannot delete one');

-- ── 9. The four staff badges are locked in ─────────────
select pg_temp.be(pg_temp.u('keeper'));
delete from public.mod_role_badges;
update public.mod_role_badges set label = 'hwtest direct';
select pg_temp.must((select count(*) from public.mod_role_badges) = 4, '9: not even a Keeper can delete one');
select pg_temp.must(not exists (select 1 from public.mod_role_badges where label = 'hwtest direct'),
  '9: they change only through set_role_badge');
select pg_temp.must(pg_temp.code($q$insert into public.mod_role_badges (role, emoji, label) values ('keeper', '🩸', 'x')$q$) = '42501',
  '9: nor add one');

-- ── 10. Deleting takes it off everyone ─────────────────
select public.delete_member_badge(pg_temp.badge('hwtest Founder'));
select pg_temp.must(not exists (select 1 from public.member_badge_grants where user_id in (pg_temp.u('member'), pg_temp.u('other'))),
  '10: nobody has the deleted badge');
select pg_temp.must(pg_temp.code($q$select public.delete_member_badge(gen_random_uuid())$q$) = 'P0002', '10: no such badge');

-- ── 11. A deleted account takes its badges with it ─────
select public.set_member_badge(pg_temp.badge('hwtest First Critic'), pg_temp.u('other'), true);
select pg_temp.be(null);
delete from auth.users where id = pg_temp.u('other');
select pg_temp.must(not exists (select 1 from public.member_badge_grants where user_id = pg_temp.u('other')),
  '11: the grant goes with the account');
select pg_temp.must(exists (select 1 from public.member_badges where label = 'hwtest First Critic'), '11: the badge stays');

-- ── 12. Logged for staff, kept off the public page ─────
-- 2 added, 4 given (one repeat ignored), 1 renamed (one no-op ignored), 1 taken back,
-- 1 deleted, and the staff rename in 3.
select pg_temp.must((select count(*) from public.mod_actions) - (select log from t_before) = 10,
  '12: one row per change, got ' || ((select count(*) from public.mod_actions) - (select log from t_before)));
select pg_temp.must(exists (select 1 from public.mod_actions
    where action = 'badge_edited' and reason = '🩸 hwtest Founding Member → 🦇 hwtest Founder'), '12: a rename keeps the old name');
select pg_temp.must(exists (select 1 from public.mod_actions
    where action = 'badge_deleted' and reason = '🦇 hwtest Founder (held by 2)'), '12: a deletion says how many had it');
select pg_temp.must(exists (select 1 from public.mod_actions
    where action = 'badge_granted' and target_user_id = pg_temp.u('member') and actor_id = pg_temp.u('keeper')), '12: who gave it to whom');
select pg_temp.be_anon();
select pg_temp.must(not exists (select 1 from public.get_transparency_log(1000) where action like 'badge\_%'),
  '12: badge activity is not published');
select pg_temp.must(exists (select 1 from public.get_transparency_log(1000) where action = 'edit_badge'),
  '12: a staff badge rename still is');
select pg_temp.be(null);

select 'ALL PASS' as result;
rollback;
