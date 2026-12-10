-- Give before you get, without a points system.
--
-- 1. One free post. A member may publish one piece of their own (a Library
--    story or a Midnight Ritual entry) before critiquing anyone. A second needs
--    one critique of 25 words or more on someone else's story or Ritual entry.
--    It applies to every member, including those who posted before this
--    migration. Keepers and moderators are exempt.
-- 2. A critique says something. A member's first comment on someone else's
--    story or Ritual entry must be 25 words or more, and not one word repeated:
--    at least 12 different words. The same holds when they edit it, so a full
--    critique cannot be posted and then trimmed to nothing. Once they have left
--    one, shorter follow-ups in the same place are fine, authors may always
--    answer on their own work, and replies to a critique are not held to a length.
--
-- Restores are not new posts, and are recognised by a record only the server
-- can write, never by anything the browser sends:
-- - a story or entry coming back from its vault has a vault row for that id;
-- - "Unseal my writing" (a returning member re-inserting their own stories with
--   their original dates) needs an unseal grant, written by the sealed-writing
--   edge function when it hands that member their sealed bundle.
--
-- Not covered, on purpose: forum threads and replies outside the Ritual.
--
-- Error codes: HW040 = a critique is needed before posting again,
--              HW041 = this critique is under 25 words,
--              HW042 = this critique repeats itself instead of saying something.

-- ── 0. Helpers ──────────────────────────────────────────────────────────────
-- How many different words a text uses, ignoring case and punctuation.
create function public.distinct_word_count(p_text text)
returns integer
language sql immutable set search_path = '' as $$
  select count(distinct w)::integer
    from regexp_split_to_table(
           lower(regexp_replace(coalesce(p_text, ''), '[^[:alnum:]'']+', ' ', 'g')), '\s+') as w
   where w <> '';
$$;
revoke all on function public.distinct_word_count(text) from public, anon, authenticated;

-- A returning member may re-insert their sealed stories for a day. Written only
-- by the sealed-writing edge function (service role).
create table public.unseal_grants (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  granted_at timestamptz not null default now()
);
alter table public.unseal_grants enable row level security;
revoke all on table public.unseal_grants from public, anon, authenticated;
grant select, insert, update, delete on table public.unseal_grants to service_role;

-- ── 1. What a member has posted and given ───────────────────────────────────
-- Internal: no grants. Called from the definer functions below.
create function public.member_works_posted(p_user uuid)
returns integer
language sql stable security definer set search_path = '' as $$
  select (select count(*) from public.books b where b.author_id = p_user)::integer
       + (select count(*) from public.posts e
            join public.threads t on t.id = e.thread_id
           where e.author_id = p_user and e.parent_post_id is null and t.prompt_id is not null)::integer;
$$;
revoke all on function public.member_works_posted(uuid) from public, anon, authenticated;

create function public.member_has_critiqued(p_user uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
           select 1 from public.book_comments c
             join public.books b on b.id = c.book_id
            where c.author_id = p_user
              and b.author_id is distinct from p_user
              and public.ritual_word_count(c.content) >= 25)
      or exists (
           select 1 from public.posts c
             join public.posts e on e.id = c.parent_post_id
             join public.threads t on t.id = e.thread_id
            where c.author_id = p_user
              and e.author_id is distinct from p_user
              and e.parent_post_id is null
              and t.prompt_id is not null
              and public.ritual_word_count(c.content) >= 25);
$$;
revoke all on function public.member_has_critiqued(uuid) from public, anon, authenticated;

create function public.member_may_post(p_user uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = p_user and p.mod_role is not null)
      or public.member_works_posted(p_user) < 1
      or public.member_has_critiqued(p_user);
$$;
revoke all on function public.member_may_post(uuid) from public, anon, authenticated;

-- The caller's own state, for the Publish pages.
create function public.may_post_work()
returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.member_may_post((select auth.uid())), false);
$$;
revoke all on function public.may_post_work() from public, anon;
grant execute on function public.may_post_work() to authenticated;

-- ── 2. Stories ──────────────────────────────────────────────────────────────
create function public.books_first_critique()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  -- Only a member publishing their own story. Seeds and service calls pass.
  if v_uid is null or new.author_id is distinct from v_uid then return new; end if;
  -- Coming back from the story vault: the vault still holds this id for them.
  if exists (select 1 from public.story_vault v where v.book_id = new.id and v.owner_id = v_uid) then
    return new;
  end if;
  -- "Unseal my writing": an old date alone proves nothing; the grant does.
  if new.created_at < now() - interval '1 hour'
     and exists (select 1 from public.unseal_grants g
                  where g.user_id = v_uid and g.granted_at > now() - interval '1 day') then
    return new;
  end if;
  if not public.member_may_post(v_uid) then
    raise exception 'critique_first' using errcode = 'HW040';
  end if;
  return new;
end $$;
revoke all on function public.books_first_critique() from public, anon, authenticated;
create trigger books_first_critique before insert on public.books
  for each row execute function public.books_first_critique();

-- ── 3. Critiques on stories ─────────────────────────────────────────────────
create function public.book_comments_min_words()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_words integer;
begin
  if v_uid is null or new.author_id is distinct from v_uid then return new; end if;
  if tg_op = 'UPDATE' and (new.content is not distinct from old.content
                           or public.ritual_word_count(old.content) < 25) then
    -- Nothing changed, or it was a short comment already: fixing a typo in one is fine.
    return new;
  end if;
  v_words := public.ritual_word_count(new.content);
  if v_words >= 25 and public.distinct_word_count(new.content) >= 12 then return new; end if;
  -- The story's own author answering, a moderator, or someone who has another
  -- full critique here.
  if exists (select 1 from public.books b where b.id = new.book_id and b.author_id = v_uid)
     or exists (select 1 from public.profiles p where p.id = v_uid and p.mod_role is not null)
     or exists (select 1 from public.book_comments c
                 where c.book_id = new.book_id and c.author_id = v_uid and c.id <> new.id
                   and public.ritual_word_count(c.content) >= 25) then
    return new;
  end if;
  if v_words < 25 then
    raise exception 'critique_too_short' using errcode = 'HW041';
  end if;
  raise exception 'critique_placeholder' using errcode = 'HW042';
end $$;
revoke all on function public.book_comments_min_words() from public, anon, authenticated;
create trigger book_comments_min_words before insert or update of content on public.book_comments
  for each row execute function public.book_comments_min_words();

-- ── 4. Ritual entries and their critiques ───────────────────────────────────
create function public.posts_first_critique()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_parent_author uuid;
  v_parent_parent uuid;
  v_words integer;
begin
  if v_uid is null or new.author_id is distinct from v_uid then return new; end if;
  if tg_op = 'UPDATE' and (new.content is not distinct from old.content
                           or public.ritual_word_count(old.content) < 25) then
    -- Nothing changed, or it was a short comment already: fixing a typo in one is fine.
    return new;
  end if;
  -- Ritual threads only: ordinary discussion is not gated.
  if not exists (select 1 from public.threads t where t.id = new.thread_id and t.prompt_id is not null) then
    return new;
  end if;

  if new.parent_post_id is null then
    -- An entry: the member's own work. Editing one is not posting one.
    if tg_op = 'UPDATE' then return new; end if;
    -- Coming back from the Ritual vault: the vault still holds this id for them.
    if exists (select 1 from public.ritual_vault v where v.entry_id = new.id and v.owner_id = v_uid) then
      return new;
    end if;
    if not public.member_may_post(v_uid) then
      raise exception 'critique_first' using errcode = 'HW040';
    end if;
    return new;
  end if;

  -- A comment. Under an entry it is a critique; under a critique it is a reply,
  -- and replies are conversation, not held to a length.
  v_words := public.ritual_word_count(new.content);
  if v_words >= 25 and public.distinct_word_count(new.content) >= 12 then return new; end if;
  select e.author_id, e.parent_post_id into v_parent_author, v_parent_parent
    from public.posts e where e.id = new.parent_post_id;
  if v_parent_parent is not null then return new; end if;
  if v_parent_author = v_uid
     or exists (select 1 from public.profiles p where p.id = v_uid and p.mod_role is not null)
     or exists (select 1 from public.posts c
                 where c.parent_post_id = new.parent_post_id and c.author_id = v_uid and c.id <> new.id
                   and public.ritual_word_count(c.content) >= 25) then
    return new;
  end if;
  if v_words < 25 then
    raise exception 'critique_too_short' using errcode = 'HW041';
  end if;
  raise exception 'critique_placeholder' using errcode = 'HW042';
end $$;
revoke all on function public.posts_first_critique() from public, anon, authenticated;
create trigger posts_first_critique before insert or update of content on public.posts
  for each row execute function public.posts_first_critique();

NOTIFY pgrst, 'reload schema';
