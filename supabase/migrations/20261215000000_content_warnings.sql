-- Content warnings (PR 2 of 3). Part A: tables, the trigger that queues a
-- check, and the functions the check worker calls.
-- Spec: docs/superpowers/specs/2026-10-05-content-warnings-design.md
--
-- How it works
--   Publishing or editing a story's text queues a check. The Edge Function
--   claims it, asks the model for a score per tag, and saves the result with
--   save_content_warnings(). A high score adds the tag and tells the author; a
--   middling one adds a "possible" row and a review task for the keeper. Tags
--   the system added are never taken away by a later, lower score: only the
--   keeper removes them.
--
--   Every result carries the queued_at it was claimed with. If the story was
--   edited since, the result belongs to old text and is thrown away.

-- The foreign keys and the trigger lock public.books. If that lock isn't free
-- within 5 s, fail (and retry the migration) rather than queue every publish and
-- edit behind the wait. `set local` lasts to the end of this migration's transaction.
set local lock_timeout = '5s';

-- ── 1. Tables ──────────────────────────────────────────────────────────────
create table public.book_content_warnings (
  book_id    uuid not null references public.books(id) on delete cascade,
  tag        text not null check (tag in ('gore', 'sexual_violence', 'self_harm', 'harm_to_children', 'animal_cruelty')),
  source     text not null check (source in ('author', 'system', 'keeper')),
  status     text not null check (status in ('applied', 'possible', 'dismissed')),
  score      numeric check (score between 0 and 1),     -- system rows only
  level      smallint check (level between 0 and 3),    -- system rows only
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (book_id, tag, source)
);

create table public.book_warning_checks (
  book_id         uuid primary key references public.books(id) on delete cascade,
  queued_at       timestamptz not null default now(),
  checked_at      timestamptz,
  last_attempt_at timestamptz,
  attempts        smallint not null default 0,
  last_error      text,
  gave_up_at      timestamptz,
  -- Last result for all five tags, [{tag, score, level}]. Keeper-only: a
  -- below-threshold score is still a judgment about a member's story.
  scores          jsonb
);

-- Fixed labels, used in the author's notification.
create function public.content_warning_label(p_tag text)
returns text
language sql immutable
set search_path = ''
as $$
  select case p_tag
    when 'gore'             then 'Extreme gore or torture'
    when 'sexual_violence'  then 'Sexual violence'
    when 'self_harm'        then 'Self-harm or suicide'
    when 'harm_to_children' then 'Harm to children'
    when 'animal_cruelty'   then 'Animal cruelty'
  end;
$$;

revoke all on function public.content_warning_label(text) from public, anon, authenticated;

-- ── 2. Access ──────────────────────────────────────────────────────────────
-- Everyone sees applied tags, the author included; possible and dismissed
-- rows are the keeper's. Scores and levels are never granted to clients.
-- The books subquery runs under the caller's own books RLS, so a tag shows
-- exactly when its story does: a hidden story's tags are not public.
alter table public.book_content_warnings enable row level security;

create policy book_content_warnings_read on public.book_content_warnings
  for select to anon, authenticated
  using (
    (status = 'applied' and exists (select 1 from public.books b where b.id = book_id))
    or public.mod_can('configure', 'all')
  );

-- A writer may add or remove only their own tags on their own story. The
-- system's and the keeper's rows are out of reach.
create policy book_content_warnings_author_insert on public.book_content_warnings
  for insert to authenticated
  with check (
    source = 'author' and status = 'applied' and score is null
    and exists (select 1 from public.books b where b.id = book_id and b.author_id = (select auth.uid()))
  );

create policy book_content_warnings_author_delete on public.book_content_warnings
  for delete to authenticated
  using (
    source = 'author' and status = 'applied' and score is null
    and exists (select 1 from public.books b where b.id = book_id and b.author_id = (select auth.uid()))
  );

revoke all on public.book_content_warnings from anon, authenticated;
grant select (book_id, tag, source, status, created_at) on public.book_content_warnings to anon, authenticated;
grant insert (book_id, tag, source, status) on public.book_content_warnings to authenticated;
grant delete on public.book_content_warnings to authenticated;

-- The queue is the worker's alone.
alter table public.book_warning_checks enable row level security;
revoke all on public.book_warning_checks from anon, authenticated;

-- ── 3. Trigger: new or changed text queues a check ─────────────────────────
-- clock_timestamp(), not now(): two edits in one transaction must still give
-- different queued_at values, or a result for the first text would be saved
-- against the second. The update takes a fresh clock_timestamp() too: the insert's
-- value is read before the row lock, and a save holding that lock may write a
-- later checked_at, which would make the new text look checked.
create function public.queue_warning_check()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.content is not distinct from old.content then
    return null;
  end if;

  insert into public.book_warning_checks (book_id, queued_at)
  values (new.id, clock_timestamp())
  on conflict (book_id) do update
    set queued_at = clock_timestamp(),
        attempts = 0, last_attempt_at = null, last_error = null, gave_up_at = null;

  -- New text deserves a fresh try, so an old failure is no longer the keeper's problem.
  perform public.close_keeper_tasks_for(p_type => 'tag_check_failed', p_target_id => new.id);
  return null;
end $$;

revoke all on function public.queue_warning_check() from public, anon, authenticated;

create trigger books_queue_warning_check
  after insert or update of content on public.books
  for each row execute function public.queue_warning_check();

-- ── 4. Queue functions (service_role only) ─────────────────────────────────
-- Hands out stories that need a check. The attempt is counted here, not on
-- failure, so a run that crashes before reporting still counts towards the
-- limit of ten. A story tried in the last six hours waits.
create function public.claim_warning_checks(p_limit integer default 1, p_book_id uuid default null)
returns table (book_id uuid, content text, queued_at timestamptz)
language sql security definer
set search_path = ''
as $$
  with picked as (
    select c.book_id
    from public.book_warning_checks c
    join public.books b on b.id = c.book_id
    where (c.checked_at is null or c.checked_at < c.queued_at)
      and c.gave_up_at is null
      and c.attempts < 10
      and (c.last_attempt_at is null or c.last_attempt_at < now() - interval '6 hours')
      and b.mod_status <> 'hidden'
      and b.removed_by_author = false
      and b.content ~ '\S'   -- has text: btrim strips only spaces, not newlines or tabs
      and (p_book_id is null or c.book_id = p_book_id)
    order by c.queued_at
    limit greatest(coalesce(p_limit, 1), 0)
    for update of c skip locked
  ),
  bumped as (
    update public.book_warning_checks c
       set last_attempt_at = now(), attempts = c.attempts + 1
      from picked
     where c.book_id = picked.book_id
    returning c.book_id, c.queued_at
  )
  select bu.book_id, b.content, bu.queued_at
  from bumped bu
  join public.books b on b.id = bu.book_id
  order by bu.queued_at;
$$;

revoke all on function public.claim_warning_checks(integer, uuid) from public, anon, authenticated;
grant execute on function public.claim_warning_checks(integer, uuid) to service_role;

-- Saves one result. Returns false, changing nothing, when the story was edited
-- after the claim (the result is for old text). With p_live false only the
-- scores are kept, so thresholds can be judged before anything is shown.
--
-- p_results must hold each of the five tags exactly once, with a score in 0..1
-- and a whole-number level in 0..3. Anything else raises bad_results before a
-- single write, so a garbled answer leaves the story pending for a retry
-- instead of marking it checked. Only {tag, score, level} is stored: any other
-- field the worker passes along (model prose, say) is dropped.
create function public.save_content_warnings(
  p_book_id   uuid,
  p_queued_at timestamptz,
  p_results   jsonb,
  p_live      boolean
)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_check  public.book_warning_checks;
  v_author uuid;
  v_item   jsonb;
  v_tag    text;
  v_score  numeric;
  v_level  smallint;
  v_row    public.book_content_warnings;
  v_found  boolean;
  v_clean  jsonb := '[]'::jsonb;
  v_seen   text[] := '{}';
begin
  select * into v_check from public.book_warning_checks where book_id = p_book_id for update;
  if not found or v_check.queued_at is distinct from p_queued_at then
    return false;
  end if;

  if jsonb_typeof(p_results) is distinct from 'array' or jsonb_array_length(p_results) <> 5 then
    raise exception 'bad_results' using errcode = '22023';
  end if;
  for v_item in select value from jsonb_array_elements(p_results) loop
    v_tag := v_item->>'tag';
    -- Two steps: the casts below are only safe once the types are known.
    if jsonb_typeof(v_item) <> 'object'
       or public.content_warning_label(v_tag) is null
       or v_tag = any(v_seen)
       or jsonb_typeof(v_item->'score') is distinct from 'number'
       or jsonb_typeof(v_item->'level') is distinct from 'number' then
      raise exception 'bad_results' using errcode = '22023';
    end if;
    if (v_item->>'score')::numeric not between 0 and 1
       or (v_item->>'level')::numeric not in (0, 1, 2, 3) then
      raise exception 'bad_results' using errcode = '22023';
    end if;
    v_seen := v_seen || v_tag;
    -- Through numeric: a level written as 2.0 is not a valid smallint literal.
    v_clean := v_clean || jsonb_build_array(jsonb_build_object(
      'tag', v_tag,
      'score', (v_item->>'score')::numeric,
      'level', (v_item->>'level')::numeric::smallint));
  end loop;

  update public.book_warning_checks
     set scores = v_clean, checked_at = clock_timestamp(), last_error = null
   where book_id = p_book_id;
  perform public.close_keeper_tasks_for(p_type => 'tag_check_failed', p_target_id => p_book_id);

  if not coalesce(p_live, false) then
    return true;
  end if;

  select author_id into v_author from public.books where id = p_book_id;

  for v_item in select value from jsonb_array_elements(v_clean) loop
    v_tag   := v_item->>'tag';
    v_score := (v_item->>'score')::numeric;
    v_level := (v_item->>'level')::smallint;

    -- The keeper removed this tag. With no system row (the keeper had added the
    -- tag by hand) nothing below would see that, so check the keeper's row too.
    if exists (select 1 from public.book_content_warnings
                where book_id = p_book_id and tag = v_tag and source = 'keeper' and status = 'dismissed') then
      continue;
    end if;

    select * into v_row from public.book_content_warnings
     where book_id = p_book_id and tag = v_tag and source = 'system'
     for update;
    v_found := found;

    if v_score >= 0.85 then
      -- Add-only: applied and dismissed rows keep their status.
      if not v_found or v_row.status = 'possible' then
        if v_found then
          update public.book_content_warnings
             set status = 'applied', updated_at = now()
           where book_id = p_book_id and tag = v_tag and source = 'system';
        else
          insert into public.book_content_warnings (book_id, tag, source, status, score, level)
          values (p_book_id, v_tag, 'system', 'applied', v_score, v_level);
        end if;

        if v_author is not null then
          insert into public.notifications (user_id, kind, title, body, href)
          values (v_author, 'content_warning_added', 'A content warning was added to your story',
                  public.content_warning_label(v_tag), '/library/read/' || p_book_id || '/');
        end if;

        -- Only this tag's review is settled. close_keeper_tasks_for would
        -- close the story's reviews for other tags as well.
        update public.keeper_tasks
           set status = 'resolved', resolved_at = now(), resolved_by = null,
               resolution = 'auto: applied by re-check'
         where dedupe_key = 'tag_review:' || p_book_id || ':' || v_tag
           and status = 'open';
      end if;
    elsif v_score >= 0.50 then
      if not v_found then
        insert into public.book_content_warnings (book_id, tag, source, status, score, level)
        values (p_book_id, v_tag, 'system', 'possible', v_score, v_level);
        perform public.create_keeper_task(
          p_type        => 'tag_review',
          p_dedupe_key  => 'tag_review:' || p_book_id || ':' || v_tag,
          p_target_type => 'story',
          p_target_id   => p_book_id,
          p_payload     => jsonb_build_object('tag', v_tag, 'score', v_score, 'level', v_level));
      end if;
    end if;

    -- Keep the strongest reading seen. A dismissed row stays as the keeper left it.
    if v_found and v_row.status <> 'dismissed' then
      update public.book_content_warnings
         set score = greatest(score, v_score),
             level = greatest(level, v_level),
             updated_at = now()
       where book_id = p_book_id and tag = v_tag and source = 'system'
         and (score is distinct from greatest(score, v_score)
              or level is distinct from greatest(level, v_level));
    end if;
  end loop;

  return true;
end $$;

revoke all on function public.save_content_warnings(uuid, timestamptz, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.save_content_warnings(uuid, timestamptz, jsonb, boolean) to service_role;

-- Takes a story out of the queue for good and tells the keeper. Internal: called
-- by fail_warning_check, and by the sweep (Task 5) for a row whose tenth
-- attempt crashed before it could report. Calling it twice changes nothing.
create function public.warning_check_give_up(p_book_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare v_check public.book_warning_checks;
begin
  update public.book_warning_checks
     set gave_up_at = clock_timestamp()
   where book_id = p_book_id and gave_up_at is null
  returning * into v_check;
  if not found then
    return;
  end if;

  -- Keyed on this give-up, not on queued_at: after a keeper's retry the text
  -- (and queued_at) is the same, and a key reused from the resolved task would
  -- open nothing. The gave_up_at is null guard above prevents duplicates.
  perform public.create_keeper_task(
    p_type        => 'tag_check_failed',
    p_dedupe_key  => 'tag_check_failed:' || p_book_id || ':' || extract(epoch from v_check.gave_up_at),
    p_target_type => 'story',
    p_target_id   => p_book_id,
    p_payload     => jsonb_build_object('attempts', v_check.attempts, 'last_error', v_check.last_error));
end $$;

revoke all on function public.warning_check_give_up(uuid) from public, anon, authenticated;

-- Records a failed attempt. p_final is for failures a retry cannot fix (the
-- story is too long, say). After ten attempts the story leaves the queue and
-- the keeper gets a task; an edit to the story puts it back.
create function public.fail_warning_check(
  p_book_id   uuid,
  p_queued_at timestamptz,
  p_error     text,
  p_final     boolean default false
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare v_check public.book_warning_checks;
begin
  select * into v_check from public.book_warning_checks where book_id = p_book_id for update;
  if not found or v_check.queued_at is distinct from p_queued_at then
    return;
  end if;

  update public.book_warning_checks
     set last_error = left(p_error, 500),
         attempts = case when coalesce(p_final, false) then 10 else attempts end
   where book_id = p_book_id
  returning * into v_check;

  if v_check.attempts >= 10 then
    perform public.warning_check_give_up(p_book_id);
  end if;
end $$;

revoke all on function public.fail_warning_check(uuid, timestamptz, text, boolean) from public, anon, authenticated;
grant execute on function public.fail_warning_check(uuid, timestamptz, text, boolean) to service_role;

-- Part B: what the keeper and the author can do, and the schedule.
--
-- A system row is never deleted, only dismissed: save_content_warnings leaves
-- a dismissed row alone, which is what keeps a removed tag removed through
-- every later re-check.

-- ── 5. The keeper's decision on one tag ────────────────────────────────────
-- Internal. Shared by set_content_warning and the appeal's `remove` action, so
-- the two cannot drift. No keeper check here: both callers have passed it.
-- The writer's own `author` row is never touched.
create function public.content_warning_apply(p_book_id uuid, p_tag text, p_applied boolean, p_note text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_author  uuid;
  v_n       integer;
  v_changed boolean := false;
  v_before  boolean;
  v_after   boolean;
begin
  select author_id into v_author from public.books where id = p_book_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  -- What readers see: an applied system or keeper row. The author's own row
  -- does not count: a keeper tag on top of it is news, as the author can no
  -- longer remove it.
  v_before := exists (select 1 from public.book_content_warnings
                       where book_id = p_book_id and tag = p_tag
                         and source in ('system', 'keeper') and status = 'applied');

  if not p_applied then
    update public.book_content_warnings
       set status = 'dismissed', updated_at = now()
     where book_id = p_book_id and tag = p_tag and source = 'system' and status <> 'dismissed';
    get diagnostics v_n = row_count;
    v_changed := v_n > 0;
  end if;

  insert into public.book_content_warnings (book_id, tag, source, status)
  values (p_book_id, p_tag, 'keeper', case when p_applied then 'applied' else 'dismissed' end)
  on conflict (book_id, tag, source) do update
    set status = excluded.status, updated_at = now()
    where public.book_content_warnings.status is distinct from excluded.status;
  get diagnostics v_n = row_count;
  v_changed := v_changed or v_n > 0;

  v_after := exists (select 1 from public.book_content_warnings
                      where book_id = p_book_id and tag = p_tag
                        and source in ('system', 'keeper') and status = 'applied');

  -- The keeper has decided this tag, so a pending review or appeal of it is
  -- moot. Left open, a later "uphold" would tell the author the opposite.
  update public.keeper_tasks
     set status = 'resolved', resolved_at = now(), resolved_by = auth.uid(),
         resolution = 'auto: keeper set the tag'
   where dedupe_key in ('tag_review:' || p_book_id || ':' || p_tag, 'tag_appeal:' || p_book_id || ':' || p_tag)
     and status = 'open';

  -- Logged whenever a row changed; a repeat of the same decision is a no-op.
  if v_changed then
    insert into public.mod_actions (actor_id, action, target_type, target_id, target_user_id, reason, metadata)
    values (auth.uid(), 'content_warning_set', 'story', p_book_id, v_author, p_note,
            jsonb_build_object('tag', p_tag, 'applied', p_applied));
  end if;

  -- The author hears only of a change they could see: a possible tag was
  -- never shown to them, and a repeat call changes nothing.
  if v_author is not null and v_before is distinct from v_after then
    insert into public.notifications (user_id, kind, title, body, href)
    values (v_author, 'content_warning_changed',
            case when p_applied then 'A content warning on your story was added'
                 else 'A content warning on your story was removed' end,
            public.content_warning_label(p_tag), '/library/read/' || p_book_id || '/');
  end if;
end $$;

revoke all on function public.content_warning_apply(uuid, text, boolean, text) from public, anon, authenticated;

create function public.set_content_warning(p_book_id uuid, p_tag text, p_applied boolean, p_note text default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.keeper_task_require_keeper();
  if public.content_warning_label(p_tag) is null or p_applied is null then
    raise exception 'bad_tag' using errcode = '22023';
  end if;
  perform public.content_warning_apply(p_book_id, p_tag, p_applied, p_note);
end $$;

revoke all on function public.set_content_warning(uuid, text, boolean, text) from public, anon, authenticated;
grant execute on function public.set_content_warning(uuid, text, boolean, text) to authenticated;

-- ── 6. The author appeals a system tag ─────────────────────────────────────
-- Someone else's story and a tag the system has not applied give the same
-- not_found, so the call reveals nothing about stories the caller does not own.
-- The dedupe key allows one appeal per story and tag, ever. A repeat while the
-- first is open returns that task; a repeat after it was decided raises
-- already_appealed, so the author is not told an appeal went in when none did.
create function public.appeal_content_warning(p_book_id uuid, p_tag text, p_message text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.book_content_warnings;
  v_msg text := btrim(coalesce(p_message, ''));
  v_id  uuid;
begin
  select w.* into v_row
    from public.book_content_warnings w
    join public.books b on b.id = w.book_id
   where w.book_id = p_book_id and w.tag = p_tag and w.source = 'system' and w.status = 'applied'
     and b.author_id = auth.uid();
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  if char_length(v_msg) not between 25 and 1000 then
    raise exception 'bad_message' using errcode = '22023';
  end if;

  v_id := public.create_keeper_task(
    p_type        => 'tag_appeal',
    p_dedupe_key  => 'tag_appeal:' || p_book_id || ':' || p_tag,
    p_target_type => 'story',
    p_target_id   => p_book_id,
    p_payload     => jsonb_build_object('tag', p_tag, 'message', v_msg, 'score', v_row.score, 'level', v_row.level));

  -- A task this call made is open, so a closed one is the earlier, decided appeal.
  if (select status from public.keeper_tasks where id = v_id) is distinct from 'open' then
    raise exception 'already_appealed' using errcode = '23505';
  end if;
  return v_id;
end $$;

revoke all on function public.appeal_content_warning(uuid, text, text) from public, anon, authenticated;
grant execute on function public.appeal_content_warning(uuid, text, text) to authenticated;

-- ── 7. Work-queue actions for the three warning task types ─────────────────
-- Same as 20261028010000 (nothing since redefines it) plus the tag_* branches.
-- CREATE OR REPLACE keeps the ACL; the revoke below restates it.
-- A known action on a story that no longer exists dismisses the task, so the
-- queue can clear tasks that point at nothing.
create or replace function public.keeper_task_apply_action(p_task public.keeper_tasks, p_action text, p_note text)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_tag    text := p_task.payload->>'tag';
  v_author uuid;
begin
  case p_task.type
    when 'manual' then
      if p_action = 'done' then return 'resolved'; end if;
      if p_action = 'dismiss' then return 'dismissed'; end if;
    when 'ticket' then
      if p_action = 'dismiss' and not exists (select 1 from public.tickets where id = p_task.target_id) then
        return 'dismissed';
      end if;
      raise exception 'use_ticket_actions' using errcode = 'HW012';

    when 'tag_review' then
      if p_action in ('promote', 'dismiss') then
        select author_id into v_author from public.books where id = p_task.target_id;
        if not found then return 'dismissed'; end if;
        if p_action = 'promote' then
          -- Stays a system row, so the author can still appeal it.
          update public.book_content_warnings
             set status = 'applied', updated_at = now()
           where book_id = p_task.target_id and tag = v_tag and source = 'system' and status <> 'applied';
          if found and v_author is not null then
            insert into public.notifications (user_id, kind, title, body, href)
            values (v_author, 'content_warning_added', 'A content warning was added to your story',
                    public.content_warning_label(v_tag), '/library/read/' || p_task.target_id || '/');
          end if;
          return 'resolved';
        end if;
        -- Only a possible row: an applied tag is never taken down without notice.
        update public.book_content_warnings
           set status = 'dismissed', updated_at = now()
         where book_id = p_task.target_id and tag = v_tag and source = 'system' and status = 'possible';
        return 'dismissed';
      end if;

    when 'tag_appeal' then
      if p_action in ('uphold', 'remove') then
        select author_id into v_author from public.books where id = p_task.target_id;
        if not found then return 'dismissed'; end if;
        if p_action = 'uphold' then
          if v_author is not null then
            insert into public.notifications (user_id, kind, title, body, href)
            values (v_author, 'content_warning_appeal',
                    'Your content warning appeal was reviewed: the warning stays',
                    nullif(btrim(p_note), ''), '/library/read/' || p_task.target_id || '/');
          end if;
          return 'resolved';
        end if;
        perform public.content_warning_apply(p_task.target_id, v_tag, false, p_note);
        return 'resolved';
      end if;

    when 'tag_check_failed' then
      if p_action in ('retry', 'accept') then
        if not exists (select 1 from public.books where id = p_task.target_id) then return 'dismissed'; end if;
        if p_action = 'retry' then
          -- queued_at stays: the text has not changed, and a result already in
          -- flight for it is still good.
          update public.book_warning_checks
             set attempts = 0, last_attempt_at = null, gave_up_at = null, last_error = null
           where book_id = p_task.target_id;
          return 'resolved';
        end if;
        -- The keeper accepts the story goes unchecked until its next edit.
        update public.book_warning_checks
           set checked_at = clock_timestamp()
         where book_id = p_task.target_id;
        return 'dismissed';
      end if;
    else
      null;
  end case;
  raise exception 'unknown_action' using errcode = 'HW012';
end $$;

revoke all on function public.keeper_task_apply_action(public.keeper_tasks, text, text) from public, anon, authenticated;

-- ── 8. Waking the worker, and the nightly sweep ────────────────────────────
-- Cron and Jeff's SQL only: no client or service_role grant.

-- Wakes the tag-content Edge Function only when there is work, with the same
-- test claim_warning_checks uses, so an empty queue costs no invocation.
create function public.dispatch_tag_checks()
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.book_warning_checks c
    join public.books b on b.id = c.book_id
    where (c.checked_at is null or c.checked_at < c.queued_at)
      and c.gave_up_at is null
      and c.attempts < 10
      and (c.last_attempt_at is null or c.last_attempt_at < now() - interval '6 hours')
      and b.mod_status <> 'hidden'
      and b.removed_by_author = false
      and b.content ~ '\S'
  ) then
    perform public.keeper_dispatch('tag-content', '{"mode":"worker"}'::jsonb);
  end if;
end $$;

revoke all on function public.dispatch_tag_checks() from public, anon, authenticated;

-- Queues every story that has no check row (on its first run: every story
-- written before this migration). Also gives up rows whose tenth attempt
-- crashed before it could report, which would otherwise sit unseen forever.
-- Returns how many check rows it added.
create function public.sweep_tag_checks()
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_n  integer;
  v_id uuid;
begin
  insert into public.book_warning_checks (book_id, queued_at)
  select b.id, clock_timestamp()
    from public.books b
   where b.mod_status <> 'hidden'
     and b.removed_by_author = false
     and b.content ~ '\S'
     and not exists (select 1 from public.book_warning_checks c where c.book_id = b.id)
  on conflict (book_id) do nothing;
  get diagnostics v_n = row_count;

  for v_id in
    -- Same stories as above: no task for one nobody can see.
    select c.book_id from public.book_warning_checks c
      join public.books b on b.id = c.book_id
     where b.mod_status <> 'hidden'
       and b.removed_by_author = false
       and b.content ~ '\S'
       and c.attempts >= 10
       and c.gave_up_at is null
       and c.last_attempt_at < now() - interval '6 hours'
       and (c.checked_at is null or c.checked_at < c.queued_at)
  loop
    perform public.warning_check_give_up(v_id);
  end loop;

  return v_n;
end $$;

revoke all on function public.sweep_tag_checks() from public, anon, authenticated;

-- Puts every story back in the queue. Run once by hand when the checks go
-- live (PR 3), so stories checked in dark mode get their tags applied.
create function public.requeue_all_warning_checks()
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare v_n integer;
begin
  update public.book_warning_checks
     set queued_at = clock_timestamp(), attempts = 0, last_attempt_at = null, gave_up_at = null;
  get diagnostics v_n = row_count;

  -- Every story is back in the queue, so no failure task is current. Left
  -- open, a later give-up would add a second open task for the same story.
  update public.keeper_tasks
     set status = 'resolved', resolved_at = now(), resolved_by = null, resolution = 'auto: requeued'
   where type = 'tag_check_failed' and status = 'open';
  return v_n;
end $$;

revoke all on function public.requeue_all_warning_checks() from public, anon, authenticated;

-- pg_cron is enabled by 20260927000000; repeated here so this file stands alone.
create extension if not exists pg_cron;
select cron.schedule('tag-content-worker', '*/5 * * * *', 'select public.dispatch_tag_checks()');
select cron.schedule('tag-check-sweep',    '23 4 * * *',  'select public.sweep_tag_checks()');

-- ── 9. Keep warning decisions off the public transparency log ──────────────
-- A tag decision is about one member's story; the author is told directly.
-- Copied from 20261108000000 (nothing since redefines it) plus the action
-- filter. CREATE OR REPLACE keeps the signature, the grants and the comment.
CREATE OR REPLACE FUNCTION public.get_transparency_log(limit_count int DEFAULT 50)
RETURNS TABLE (
  id uuid,
  action text,
  target_type text,
  target_id uuid,
  reason text,
  created_at timestamptz,
  actor_role text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT
    m.id,
    m.action,
    m.target_type,
    CASE WHEN m.target_type = 'user' THEN NULL ELSE m.target_id END,
    CASE WHEN m.target_type = 'user' THEN NULL ELSE m.reason END,
    m.created_at,
    p.mod_role AS actor_role
  FROM public.mod_actions m
  JOIN public.profiles p ON m.actor_id = p.id
  WHERE m.target_type IS DISTINCT FROM 'ticket'
    AND m.action <> 'content_warning_set'
  ORDER BY m.created_at DESC
  LIMIT limit_count;
$$;

notify pgrst, 'reload schema';
