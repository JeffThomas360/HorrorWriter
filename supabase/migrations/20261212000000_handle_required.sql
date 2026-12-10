-- A handle made from an email address must be replaced, not kept.
--
-- 20261210000000 asked existing members with a generated handle to choose one,
-- but let them keep it. This removes that choice:
-- 1. Anyone whose handle is still the placeholder or was made from their email
--    address is asked again at their next visit, including those who pressed
--    "Keep" since then.
-- 2. handle_chosen cannot be set to true while the handle still has one of those
--    shapes. The flag is quietly left false, so the member is asked again; no
--    other profile edit is refused.

-- ── 1. Is this handle a generated one? ──────────────────────────────────────
create function public.handle_is_generated(p_handle text, p_email text)
returns boolean
language sql immutable set search_path = '' as $$
  select p_handle is null
      or p_handle ~ '^user-[0-9a-f]{8}$'
      or p_handle ~ '^writer-[0-9a-f]{8}$'
      or (    right(p_handle, 5) ~ '^-[0-9a-f]{4}$'
          and p_email is not null
          and left(p_handle, length(p_handle) - 5)
                = substring(regexp_replace(lower(split_part(p_email, '@', 1)), '[^a-z0-9._-]', '', 'g') from 1 for 25));
$$;
revoke all on function public.handle_is_generated(text, text) from public, anon, authenticated;

-- ── 2. Ask again ────────────────────────────────────────────────────────────
update public.profiles p
   set handle_chosen = false
  from auth.users u
 where u.id = p.id
   and p.handle_chosen
   and public.handle_is_generated(p.handle, u.email);

-- ── 3. "Chosen" means a handle of their own ─────────────────────────────────
create function public.profiles_handle_must_be_chosen()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.handle_chosen
     and public.handle_is_generated(new.handle, (select u.email from auth.users u where u.id = new.id)) then
    new.handle_chosen := false;
  end if;
  return new;
end $$;
revoke all on function public.profiles_handle_must_be_chosen() from public, anon, authenticated;
create trigger profiles_handle_must_be_chosen
  before insert or update of handle, handle_chosen on public.profiles
  for each row execute function public.profiles_handle_must_be_chosen();

NOTIFY pgrst, 'reload schema';
