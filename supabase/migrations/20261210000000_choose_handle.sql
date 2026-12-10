-- Members choose their own handle.
--
-- handle_new_user() built every new member's handle and display name from the
-- part of their email address before the @ (jane.doe@example.com became
-- @jane.doe-3fa1, shown as "jane.doe"). That puts part of a private address on
-- every story and critique they post.
--
-- 1. New members get a neutral placeholder (writer-1a2b3c4d, "Writer") and the
--    site asks them to choose a handle before anything else (HandlePrompt).
-- 2. profiles.handle_chosen records that they have. Existing members whose
--    handle is still the generated one are flagged and asked once, at their
--    next visit. They may keep it.
-- 3. handle_needs_choosing() tells a member their own state. The column itself
--    is not readable by anon or authenticated: no grant is added for it, so
--    nobody can list whose handle came from an email address.

-- ── 1. The flag ─────────────────────────────────────────────────────────────
-- Default true first, so members who already picked a handle are left alone.
alter table public.profiles add column handle_chosen boolean not null default true;

-- Flag the handles the old trigger generated: <email local part, cleaned, 25
-- chars>-<4 hex>, or user-<8 hex> when there was no email.
update public.profiles p
   set handle_chosen = false
  from auth.users u
 where u.id = p.id
   and (
        p.handle is null
     or p.handle ~ '^user-[0-9a-f]{8}$'
     or (
            right(p.handle, 5) ~ '^-[0-9a-f]{4}$'
        and left(p.handle, length(p.handle) - 5)
              = substring(regexp_replace(lower(split_part(u.email, '@', 1)), '[^a-z0-9._-]', '', 'g') from 1 for 25)
        )
   );

-- From here on, a new profile starts unchosen.
alter table public.profiles alter column handle_chosen set default false;

-- ── 2. New members: nothing from the email address ──────────────────────────
create or replace function public.handle_new_user() returns trigger
    language plpgsql security definer
    set search_path to 'public'
    as $$
declare
  v_handle text;
begin
  loop
    v_handle := 'writer-' || substr(md5(gen_random_uuid()::text), 1, 8);
    exit when not exists (select 1 from public.profiles where handle = v_handle);
  end loop;

  insert into public.profiles (id, handle, display_name, handle_chosen)
  values (new.id, v_handle, 'Writer', false);
  return new;
end;
$$;

-- ── 3. A member's own state ─────────────────────────────────────────────────
create function public.handle_needs_choosing()
returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select not p.handle_chosen from public.profiles p where p.id = (select auth.uid())),
    false);
$$;
revoke all on function public.handle_needs_choosing() from public, anon;
grant execute on function public.handle_needs_choosing() to authenticated;

NOTIFY pgrst, 'reload schema';
