-- Member badges: recognition a Keeper gives out by hand. They grant no powers.
--
-- Staff badges stay in mod_role_badges, one per role. A member's powers come from
-- profiles.mod_role and nothing here touches it. Keeping the two apart means a badge
-- can be added, renamed or deleted without going near who is staff.
--
-- member_badges is the list of badges; member_badge_grants is who has which. Profiles
-- point at the badge, so a rename shows everywhere at once and deleting a badge takes
-- it off everyone. Both are public to read (they show on public profiles) and written
-- only through the Keeper functions below.
--
-- Every change is logged to mod_actions for staff. get_transparency_log() leaves them
-- out: it publishes the last 50 actions, and handing a badge to a dozen members would
-- push real moderation off the page. `reason` carries the badge's name as it was at the
-- time, because that is the column the staff log shows.
--
-- Additive, except that it drops the badges_write policy (section 4).

-- ── 1. Tables ───────────────────────────────────────────
create table public.member_badges (
  id         uuid primary key default gen_random_uuid(),
  emoji      text not null check (char_length(emoji) between 1 and 16),
  label      text not null check (char_length(label) between 1 and 40),
  created_at timestamptz not null default now()
);
create unique index member_badges_label_key on public.member_badges (lower(label));

create table public.member_badge_grants (
  badge_id   uuid not null references public.member_badges(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  granted_at timestamptz not null default now(),
  primary key (badge_id, user_id)
);
create index idx_member_badge_grants_user on public.member_badge_grants(user_id);

alter table public.member_badges       enable row level security;
alter table public.member_badge_grants enable row level security;
revoke all on public.member_badges       from public, anon, authenticated;
revoke all on public.member_badge_grants from public, anon, authenticated;
grant select on public.member_badges       to anon, authenticated;
grant select on public.member_badge_grants to anon, authenticated;
create policy "member_badges_select"       on public.member_badges       for select using (true);
create policy "member_badge_grants_select" on public.member_badge_grants for select using (true);

-- ── 2. Keeper functions ─────────────────────────────────
-- Add a badge (p_id null) or change one. Returns its id.
create function public.save_member_badge(p_id uuid, p_emoji text, p_label text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_emoji text := btrim(coalesce(p_emoji, ''));
  v_label text := btrim(regexp_replace(coalesce(p_label, ''), '\s+', ' ', 'g'));
  v_old   public.member_badges;
  v_id    uuid;
begin
  if not public.mod_can('configure', 'all') then
    raise exception 'Only a Keeper may manage badges' using errcode = '42501';
  end if;
  if v_emoji = '' or v_label = '' then
    raise exception 'A badge needs an emoji and a name' using errcode = '22023';
  end if;
  if char_length(v_emoji) > 16 then
    raise exception 'Use a single emoji' using errcode = '22023';
  end if;
  if char_length(v_label) > 40 then
    raise exception 'A badge name can be at most 40 characters' using errcode = '22023';
  end if;
  -- Nobody should be able to look like staff.
  if exists (select 1 from public.mod_role_badges r
              where lower(v_label) in (r.role, lower(btrim(r.label)))) then
    raise exception '"%" is a staff badge. Choose another name.', v_label using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.member_badges (emoji, label) values (v_emoji, v_label) returning id into v_id;
    insert into public.mod_actions (actor_id, action, target_type, target_id, reason)
    values ((select auth.uid()), 'badge_created', 'badge', v_id, v_emoji || ' ' || v_label);
    return v_id;
  end if;

  select * into v_old from public.member_badges b where b.id = p_id for update;
  if not found then
    raise exception 'That badge no longer exists' using errcode = 'P0002';
  end if;
  if v_old.emoji = v_emoji and v_old.label = v_label then
    return p_id;  -- nothing changed, nothing to record
  end if;
  update public.member_badges set emoji = v_emoji, label = v_label where id = p_id;
  insert into public.mod_actions (actor_id, action, target_type, target_id, reason)
  values ((select auth.uid()), 'badge_edited', 'badge', p_id,
          v_old.emoji || ' ' || v_old.label || ' → ' || v_emoji || ' ' || v_label);
  return p_id;
exception when unique_violation then
  raise exception 'There is already a badge called "%"', v_label using errcode = '23505';
end;
$$;

-- Delete a badge for good. It comes off everyone who has it.
create function public.delete_member_badge(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old     public.member_badges;
  v_holders bigint;
begin
  if not public.mod_can('configure', 'all') then
    raise exception 'Only a Keeper may manage badges' using errcode = '42501';
  end if;
  select * into v_old from public.member_badges b where b.id = p_id for update;
  if not found then
    raise exception 'That badge no longer exists' using errcode = 'P0002';
  end if;
  select count(*) into v_holders from public.member_badge_grants g where g.badge_id = p_id;

  delete from public.member_badges where id = p_id;
  insert into public.mod_actions (actor_id, action, target_type, target_id, reason)
  values ((select auth.uid()), 'badge_deleted', 'badge', p_id,
          v_old.emoji || ' ' || v_old.label || ' (held by ' || v_holders || ')');
end;
$$;

-- Give a member a badge, or take it back.
create function public.set_member_badge(p_badge uuid, p_user uuid, p_held boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_badge public.member_badges;
begin
  if not public.mod_can('configure', 'all') then
    raise exception 'Only a Keeper may manage badges' using errcode = '42501';
  end if;
  if p_held is null then
    raise exception 'Say whether the member has the badge' using errcode = '22023';
  end if;
  select * into v_badge from public.member_badges b where b.id = p_badge for share;
  if not found then
    raise exception 'That badge no longer exists' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'No such member' using errcode = 'P0002';
  end if;

  if p_held then
    insert into public.member_badge_grants (badge_id, user_id) values (p_badge, p_user)
    on conflict do nothing;
  else
    delete from public.member_badge_grants g where g.badge_id = p_badge and g.user_id = p_user;
  end if;
  if not found then
    return;  -- already that way: nothing changed, nothing to record
  end if;
  insert into public.mod_actions (actor_id, action, target_type, target_id, target_user_id, reason)
  values ((select auth.uid()), case when p_held then 'badge_granted' else 'badge_revoked' end,
          'badge', p_badge, p_user, v_badge.emoji || ' ' || v_badge.label);
end;
$$;

revoke all on function public.save_member_badge(uuid, text, text)     from public, anon;
revoke all on function public.delete_member_badge(uuid)               from public, anon;
revoke all on function public.set_member_badge(uuid, uuid, boolean)   from public, anon;
grant execute on function public.save_member_badge(uuid, text, text)   to authenticated;
grant execute on function public.delete_member_badge(uuid)             to authenticated;
grant execute on function public.set_member_badge(uuid, uuid, boolean) to authenticated;

-- ── 3. Staff badge names stay unique too ────────────────
-- The same rule from the other side: a staff badge can't be renamed to a member badge.
create function public.staff_badge_name_is_free()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from public.member_badges b where lower(b.label) = lower(btrim(new.label))) then
    raise exception 'There is already a member badge called "%"', btrim(new.label) using errcode = '23505';
  end if;
  return new;
end;
$$;
revoke all on function public.staff_badge_name_is_free() from public, anon, authenticated;
create trigger staff_badge_name_is_free
  before insert or update of label on public.mod_role_badges
  for each row execute function public.staff_badge_name_is_free();

-- ── 4. The four staff badges are locked in ──────────────
-- badges_write let a Keeper's browser insert and delete these rows directly. The site
-- never did; it renames them through set_role_badge(), which still works.
drop policy "badges_write" on public.mod_role_badges;

-- ── 5. Keep badge activity off the public log ───────────
-- Unchanged from 20261215000000 but for the last condition.
create or replace function public.get_transparency_log(limit_count int default 50)
returns table (
  id uuid,
  action text,
  target_type text,
  target_id uuid,
  reason text,
  created_at timestamptz,
  actor_role text
)
language sql
security definer
set search_path = public
stable
as $$
  select
    m.id,
    m.action,
    m.target_type,
    case when m.target_type = 'user' then null else m.target_id end,
    case when m.target_type = 'user' then null else m.reason end,
    m.created_at,
    p.mod_role as actor_role
  from public.mod_actions m
  join public.profiles p on m.actor_id = p.id
  where m.target_type is distinct from 'ticket'
    and m.action <> 'content_warning_set'
    and m.action not in ('badge_created', 'badge_edited', 'badge_deleted', 'badge_granted', 'badge_revoked')
  order by m.created_at desc
  limit limit_count;
$$;

notify pgrst, 'reload schema';
