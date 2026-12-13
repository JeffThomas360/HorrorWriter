-- Edit counts for every kind on the case file's Submissions tab.
--
-- 20261109000000 counted edits only where members could edit: stories (books.version) and
-- Ritual entries (posts.edit_count). Since #163 members can also rename their threads and
-- edit their replies and critiques. Posts were already counted by posts_count_edit; this adds
-- the same counter to the other two tables a member can now change.
--
-- Nothing is lost by starting now: when this was written, no thread title or story critique in
-- production had been changed since #163 shipped, and every post edit since then was counted.

-- ── 1. Count thread renames ─────────────────────────────
-- Same shape as count_post_edit: a trigger so no client write can skip it, and BEFORE INSERT
-- OR UPDATE because a member writes their own threads directly.
alter table public.threads add column edit_count integer not null default 0;

create function public.count_thread_edit()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.edit_count := 0;
  else
    new.edit_count := old.edit_count
      + case when new.title is distinct from old.title then 1 else 0 end;
  end if;
  return new;
end $$;
revoke all on function public.count_thread_edit() from public, anon, authenticated;

create trigger threads_count_edit before insert or update on public.threads
  for each row execute function public.count_thread_edit();

-- ── 2. Count edits to story critiques ───────────────────
alter table public.book_comments add column edit_count integer not null default 0;

create function public.count_critique_edit()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.edit_count := 0;
  else
    new.edit_count := old.edit_count
      + case when new.content is distinct from old.content then 1 else 0 end;
  end if;
  return new;
end $$;
revoke all on function public.count_critique_edit() from public, anon, authenticated;

create trigger book_comments_count_edit before insert or update on public.book_comments
  for each row execute function public.count_critique_edit();

-- ── 3. The case file reports edits for every kind ───────
-- Same signature and return type, so a replace keeps the function's grants; they are
-- restated anyway. Only the edits column changes:
--   story     books.version - 1, as before
--   ritual    as before, with edits_is_minimum for entries edited before counting began
--   thread    renames, plus edits to the opening post (where the thread's body lives). The
--             opening post is the thread's earliest post, as in member_submissions_index(),
--             and only counts if the thread's author wrote it.
--   reply     posts.edit_count
--   critique  book_comments.edit_count on a story, posts.edit_count on a Ritual entry
create or replace function public.mod_user_submissions(p_user uuid)
returns table (
  kind text, id uuid, title text, excerpt text, context_title text, context_kind text,
  story_id uuid, thread_id uuid, created_at timestamptz, mod_status text,
  critiques integer, replies integer, edits integer, edits_is_minimum boolean, reports integer
)
language sql stable security definer set search_path = ''
as $$
  select s.kind, s.id,
         coalesce(b.title, t.title, p.title),
         case when s.kind in ('reply', 'critique') or (s.kind = 'ritual' and p.title is null)
              then public.submission_excerpt(coalesce(p.content, c.content)) end,
         case s.kind
           when 'ritual' then parent_thread.title
           when 'reply' then parent_thread.title
           when 'critique' then coalesce(critiqued_story.title, entry.title, parent_thread.title)
         end,
         case when s.kind = 'critique' then case when c.id is not null then 'story' else 'ritual' end end,
         coalesce(b.id, c.book_id),
         coalesce(t.id, p.thread_id),
         s.created_at, s.mod_status,
         case s.kind
           when 'story' then coalesce(b.comments_count, 0)
           when 'ritual' then (select count(*)::integer from public.posts answer
                                where answer.parent_post_id = p.id and answer.mod_status = 'live')
         end,
         case when s.kind = 'thread' then coalesce(t.replies_count, 0) end,
         case s.kind
           when 'story' then greatest(b.version - 1, 0)
           when 'ritual' then greatest(p.edit_count, case when p.edited_at is not null then 1 else 0 end)
           when 'thread' then t.edit_count
             + coalesce((select case when op.author_id = t.author_id then op.edit_count else 0 end
                           from public.posts op
                          where op.thread_id = t.id
                          order by op.created_at, op.id
                          limit 1), 0)
           else coalesce(c.edit_count, p.edit_count)
         end,
         coalesce(s.kind = 'ritual' and p.edited_at is not null
                  and (p.edit_count = 0 or p.created_at < timestamptz '2026-11-10 00:00:00+00'), false),
         (select count(*)::integer from public.reports r
           where r.target_type = s.target_type and r.target_id = s.id)
    from public.member_submissions_index() s
    left join public.books b on s.target_type = 'story' and b.id = s.id
    left join public.threads t on s.target_type = 'thread' and t.id = s.id
    left join public.book_comments c on s.target_type = 'critique' and c.id = s.id
    left join public.books critiqued_story on critiqued_story.id = c.book_id
    left join public.posts p on s.target_type = 'post' and p.id = s.id
    left join public.threads parent_thread on parent_thread.id = p.thread_id
    left join public.posts entry on entry.id = p.parent_post_id
   where s.author_id = p_user
     and public.mod_can('handle_report', 'all')
     and (s.mod_status = 'live' or public.mod_can('view_hidden', public.mod_area(s.target_type)))
   order by s.created_at desc;
$$;
revoke all on function public.mod_user_submissions(uuid) from public, anon;
grant execute on function public.mod_user_submissions(uuid) to authenticated;

NOTIFY pgrst, 'reload schema';
