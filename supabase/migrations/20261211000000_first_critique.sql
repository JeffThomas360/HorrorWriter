-- Give before you get, without a points system.
--
-- 1. One free post. A member may publish one piece of their own (a Library
--    story or a Midnight Ritual entry) before critiquing anyone. A second needs
--    one critique of 25 words or more on someone else's story or Ritual entry.
--    It applies to every member, including those who posted before this
--    migration. Keepers and moderators are exempt.
-- 2. A critique says something. A member's first comment on someone else's
--    story or Ritual entry must be 25 words or more. Once they have left one,
--    shorter follow-ups in the same place are fine, authors may always answer
--    on their own work, and replies to a critique are not held to a length.
--
-- Not covered, on purpose:
-- - Restores. The story and Ritual vaults put work back with its original
--   date, and "Unseal my writing" re-inserts a member's own stories. A post
--   dated more than an hour ago, or one marked restored, is a restore and is
--   let through. Someone calling the API by hand can use that to dodge the
--   rule; the rule is for the site's own Publish buttons.
-- - Forum threads and replies outside the Ritual: discussion is not gated.
-- - Edits. Shortening a critique after posting is not checked.
--
-- Error codes: HW040 = a critique is needed before posting again,
--              HW041 = this critique is under 25 words.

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
  -- Only a member publishing their own story, now. Seeds, service calls and
  -- restores (original date kept) pass.
  if v_uid is null or new.author_id is distinct from v_uid then return new; end if;
  if new.created_at < now() - interval '1 hour' then return new; end if;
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
begin
  if v_uid is null or new.author_id is distinct from v_uid then return new; end if;
  if public.ritual_word_count(new.content) >= 25 then return new; end if;
  -- The story's own author answering, a moderator, or someone who has already
  -- left a full critique here.
  if exists (select 1 from public.books b where b.id = new.book_id and b.author_id = v_uid)
     or exists (select 1 from public.profiles p where p.id = v_uid and p.mod_role is not null)
     or exists (select 1 from public.book_comments c
                 where c.book_id = new.book_id and c.author_id = v_uid
                   and public.ritual_word_count(c.content) >= 25) then
    return new;
  end if;
  raise exception 'critique_too_short' using errcode = 'HW041';
end $$;
revoke all on function public.book_comments_min_words() from public, anon, authenticated;
create trigger book_comments_min_words before insert on public.book_comments
  for each row execute function public.book_comments_min_words();

-- ── 4. Ritual entries and their critiques ───────────────────────────────────
create function public.posts_first_critique()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_parent_author uuid;
  v_parent_parent uuid;
begin
  if v_uid is null or new.author_id is distinct from v_uid then return new; end if;
  if new.restored_at is not null then return new; end if;
  -- Ritual threads only: ordinary discussion is not gated.
  if not exists (select 1 from public.threads t where t.id = new.thread_id and t.prompt_id is not null) then
    return new;
  end if;

  if new.parent_post_id is null then
    -- An entry: the member's own work.
    if not public.member_may_post(v_uid) then
      raise exception 'critique_first' using errcode = 'HW040';
    end if;
    return new;
  end if;

  -- A comment. Under an entry it is a critique; under a critique it is a reply,
  -- and replies are conversation, not held to a length.
  if public.ritual_word_count(new.content) >= 25 then return new; end if;
  select e.author_id, e.parent_post_id into v_parent_author, v_parent_parent
    from public.posts e where e.id = new.parent_post_id;
  if v_parent_parent is not null then return new; end if;
  if v_parent_author = v_uid
     or exists (select 1 from public.profiles p where p.id = v_uid and p.mod_role is not null)
     or exists (select 1 from public.posts c
                 where c.parent_post_id = new.parent_post_id and c.author_id = v_uid
                   and public.ritual_word_count(c.content) >= 25) then
    return new;
  end if;
  raise exception 'critique_too_short' using errcode = 'HW041';
end $$;
revoke all on function public.posts_first_critique() from public, anon, authenticated;
create trigger posts_first_critique before insert on public.posts
  for each row execute function public.posts_first_critique();

NOTIFY pgrst, 'reload schema';
