-- Midnight Ritual "Keep it" vault: keep the replies to critiques.
--
-- Posts nest entry -> critique -> reply (20261018020000), but the vault (20261024000000) only
-- collected and sealed the critiques. Replies were left out of the bundle, then deleted for good by
-- the parent_post_id cascade when the entry was removed, and nobody was told.
--
--   collect  gathers and seals every visible post under the entry, each with its real parent.
--            Hidden posts, and everything under them, stay out (as in src/lib/ritualVault.js).
--   commit   also locks the critiques and replies, so a reply landing mid-keep makes it refuse
--            (HW033, retried by the browser) instead of being lost.
--   restore  checks each seal against the item's own parent, requires that parent to be in the
--            payload, and inserts parents first. A reply under a critique that cannot come back
--            (its author's account is gone) is skipped and counted with it.
--            The 1000-item caps are gone: keeping never had one, so a busy entry could be kept
--            and then never restored. Every item has to carry a valid server seal and appear only
--            once, so a payload cannot be padded with more than was really kept.
--   notify   a restored reply does not tell the critic "New reply to your critique" again.
--
-- The seal format is unchanged. Bundles kept before this migration hold critiques sealed with the
-- entry as parent, and that is what their parent_key says, so they restore as before. Replies
-- already lost from those bundles are not in them and cannot come back from the vault.
--
-- Same signatures throughout, so every existing grant holds; they are restated at the end.

-- ── 1. Collect ────────────────────────────────────────────────────────────────
create or replace function public.ritual_vault_collect(p_post_id uuid, p_nonce uuid, p_version integer)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_entry public.posts;
  v_thread public.threads;
  v_rev public.ritual_revisions;
  v_critiques jsonb;
  v_critique_seals jsonb;
  v_feedback jsonb;
  v_seals jsonb;
  v_rev_json jsonb := null;
begin
  select * into v_entry from public.posts where id = p_post_id;
  select * into v_thread from public.threads where id = v_entry.thread_id;
  select * into v_rev from public.ritual_revisions where post_id = p_post_id;

  -- Every visible post under the entry, at any depth. Nothing under a hidden post is reached,
  -- which is the same rule buildVaultPayload() applies.
  with recursive kept as (
    select c.* from public.posts c
    where c.parent_post_id = p_post_id and c.mod_status <> 'hidden'
    union all
    select r.* from public.posts r join kept k on r.parent_post_id = k.id
    where r.mod_status <> 'hidden'
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'author_id', c.author_id, 'parent_post_id', c.parent_post_id,
      'content', c.content, 'created_at', c.created_at, 'updated_at', c.updated_at,
      'edited_at', c.edited_at, 'mod_status', c.mod_status,
      'profiles', jsonb_build_object('handle', pr.handle)
    ) order by c.created_at, c.id), '[]'::jsonb),
    coalesce(jsonb_object_agg(c.id::text, public.ritual_vault_seal_post(
      p_version, 'critique', p_nonce, c.id, c.author_id, v_thread.prompt_id, c.parent_post_id,
      null, c.content, c.created_at, c.updated_at, c.edited_at, c.mod_status)), '{}'::jsonb)
  into v_critiques, v_critique_seals
  from kept c left join public.profiles pr on pr.id = c.author_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', f.id, 'post_id', f.post_id, 'sender_id', f.sender_id, 'body', f.body,
      'created_at', f.created_at, 'profiles', jsonb_build_object('handle', pr.handle)
    ) order by f.created_at, f.id), '[]'::jsonb)
  into v_feedback
  from public.ritual_feedback f left join public.profiles pr on pr.id = f.sender_id
  where f.post_id = p_post_id;

  v_seals := jsonb_build_object(p_post_id::text, public.ritual_vault_seal_post(
    p_version, 'entry', p_nonce, v_entry.id, v_entry.author_id, v_thread.prompt_id, null,
    v_entry.title, v_entry.content, v_entry.created_at, v_entry.updated_at, v_entry.edited_at,
    v_entry.mod_status));

  v_seals := v_seals || v_critique_seals;

  v_seals := v_seals || coalesce((
    select jsonb_object_agg(f.id::text, public.ritual_vault_seal_feedback(
      p_version, p_nonce, f.id, f.post_id, f.sender_id, f.body, f.created_at))
    from public.ritual_feedback f where f.post_id = p_post_id
  ), '{}'::jsonb);

  if v_rev.post_id is not null then
    v_rev_json := jsonb_build_object('post_id', v_rev.post_id, 'started_by', v_rev.started_by,
      'started_at', v_rev.started_at, 'ready_at', v_rev.ready_at, 'resolved_at', v_rev.resolved_at);
    v_seals := v_seals || jsonb_build_object('revision', public.ritual_vault_seal_revision(
      p_version, p_nonce, v_rev.post_id, v_rev.started_by, v_rev.started_at, v_rev.ready_at, v_rev.resolved_at));
  end if;

  return jsonb_build_object(
    'nonce', p_nonce,
    'key_version', p_version,
    -- Commit recomputes this under a row lock; any change since prepare makes it differ.
    'snapshot', public.ritual_vault_hmac(p_version, jsonb_build_array('snapshot', p_nonce, v_seals)),
    'thread', jsonb_build_object('prompt_id', v_thread.prompt_id, 'title', v_thread.title,
                                 'created_at', v_thread.created_at),
    'entry', jsonb_build_object(
      'id', v_entry.id, 'author_id', v_entry.author_id, 'title', v_entry.title,
      'content', v_entry.content, 'created_at', v_entry.created_at, 'updated_at', v_entry.updated_at,
      'edited_at', v_entry.edited_at, 'mod_status', v_entry.mod_status,
      'profiles', jsonb_build_object('handle', (select handle from public.profiles where id = v_entry.author_id))),
    'posts', v_critiques,
    'feedback', v_feedback,
    'revision', v_rev_json,
    'seals', v_seals);
end $$;

-- ── 2. Commit ─────────────────────────────────────────────────────────────────
create or replace function public.ritual_vault_commit(
  p_post_id uuid, p_nonce uuid, p_key_version integer, p_snapshot text, p_bundle text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_post public.posts;
  v_thread public.threads;
  v_bundle bytea;
  v_id uuid;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  -- Lock the entry first: a critique being added right now holds a key-share lock on it, so we
  -- either wait for that insert to land (and then see it) or it waits for us (and then fails).
  select p.* into v_post
  from public.posts p join public.threads t on t.id = p.thread_id
  where p.id = p_post_id and p.author_id = v_uid and p.parent_post_id is null
    and t.category_id = 'rituals' and t.prompt_id is not null
  for update of p;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  -- The same for everything under it. A reply holds its key-share lock on the critique, not on the
  -- entry, so without this one landing right now would miss the bundle and die in the cascade.
  -- Two statements: once the critiques are locked, no reply can appear behind our back.
  perform 1 from public.posts c where c.parent_post_id = p_post_id order by c.id for update;
  perform 1 from public.posts r
  where r.parent_post_id in (select c.id from public.posts c where c.parent_post_id = p_post_id)
  order by r.id for update;
  select * into v_thread from public.threads where id = v_post.thread_id;

  if (select count(*) from public.ritual_vault where owner_id = v_uid) >= 50 then
    raise exception 'vault_full' using errcode = 'HW031';
  end if;
  begin
    v_bundle := decode(coalesce(p_bundle, ''), 'base64');
  exception when others then
    raise exception 'bad_bundle' using errcode = 'HW032';
  end;
  if octet_length(v_bundle) not between 45 and 2097152 then
    raise exception 'bad_bundle' using errcode = 'HW032';
  end if;
  if public.ritual_vault_collect(p_post_id, p_nonce, p_key_version)->>'snapshot' is distinct from p_snapshot then
    raise exception 'changed_since_prepare' using errcode = 'HW033';
  end if;

  insert into public.ritual_vault (owner_id, prompt_id, entry_id, nonce, key_version, bundle)
  values (v_uid, v_thread.prompt_id, p_post_id, p_nonce, p_key_version, v_bundle)
  returning id into v_id;

  -- Same as "Delete forever" from here: cascades take the critiques, feedback and revision;
  -- on_ritual_entry_deleted removes the thread if this was its last entry.
  delete from public.posts where id = p_post_id;
  update public.threads
  set replies_count = greatest((select count(*) from public.posts
                                where thread_id = v_post.thread_id and mod_status = 'live') - 1, 0)
  where id = v_post.thread_id;
  return v_id;
end $$;

-- ── 3. Restore ────────────────────────────────────────────────────────────────
create or replace function public.ritual_vault_restore(p_vault_id uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_vault public.ritual_vault;
  v_prompt public.ritual_prompts;
  v_e jsonb;
  v_rev jsonb;
  v_item jsonb;
  v_thread uuid;
  v_created timestamptz;
  v_opening timestamptz;
  v_author uuid;
  v_parent uuid;
  v_keys uuid[];
  v_restored integer := 0;
  v_skipped integer := 0;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into v_vault from public.ritual_vault where id = p_vault_id and owner_id = v_uid for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  -- A sanctioned author waits; the vault stays intact.
  if public.is_banned(v_uid) then raise exception 'sanctioned' using errcode = 'HW034'; end if;

  begin
    v_e := p_payload->'entry';
    v_rev := p_payload->'revision';
    if jsonb_typeof(p_payload) is distinct from 'object'
       or (p_payload->>'v') is distinct from '1'
       or (p_payload->>'kind') is distinct from 'ritual-entry'
       or jsonb_typeof(v_e) is distinct from 'object'
       or jsonb_typeof(coalesce(p_payload->'critiques', '[]'::jsonb)) is distinct from 'array'
       or jsonb_typeof(coalesce(p_payload->'feedback', '[]'::jsonb)) is distinct from 'array'
       or (p_payload#>>'{thread,prompt_id}')::uuid is distinct from v_vault.prompt_id
       or (v_e->>'key')::uuid is distinct from v_vault.entry_id
       or (v_e->>'author_id')::uuid is distinct from v_uid then
      raise exception 'bad_payload' using errcode = 'HW035';
    end if;

    -- 1. Verify every seal before touching anything.
    v_created := (v_e->>'created_at')::timestamptz;
    if (v_e->>'seal') is distinct from public.ritual_vault_seal_post(
         v_vault.key_version, 'entry', v_vault.nonce, v_vault.entry_id, v_uid, v_vault.prompt_id, null,
         v_e->>'title', v_e->>'content', v_created, (v_e->>'updated_at')::timestamptz,
         (v_e->>'edited_at')::timestamptz, v_e->>'mod_status') then
      raise exception 'seal_invalid' using errcode = 'HW036';
    end if;

    for v_item in select value from jsonb_array_elements(coalesce(p_payload->'critiques', '[]'::jsonb)) loop
      if (v_item->>'seal') is distinct from public.ritual_vault_seal_post(
              v_vault.key_version, 'critique', v_vault.nonce, (v_item->>'key')::uuid,
              (v_item->>'author_id')::uuid, v_vault.prompt_id,
              (v_item->>'parent_key')::uuid, null,
              v_item->>'content', (v_item->>'created_at')::timestamptz,
              (v_item->>'updated_at')::timestamptz, (v_item->>'edited_at')::timestamptz,
              v_item->>'mod_status') then
        raise exception 'seal_invalid' using errcode = 'HW036';
      end if;
    end loop;

    -- Each one must hang from the entry or from another critique in the payload, and appear once.
    select array_agg((value->>'key')::uuid) into v_keys
    from jsonb_array_elements(coalesce(p_payload->'critiques', '[]'::jsonb));
    if (select count(*) <> count(distinct k) from unnest(v_keys) k) then
      raise exception 'bad_payload' using errcode = 'HW035';
    end if;
    if exists (
      select 1
      from (select (value->>'parent_key')::uuid as parent
            from jsonb_array_elements(coalesce(p_payload->'critiques', '[]'::jsonb))) i
      where i.parent is null
         or (i.parent <> v_vault.entry_id
             and not exists (select 1 from unnest(v_keys) k where k = i.parent))
    ) then
      raise exception 'seal_invalid' using errcode = 'HW036';
    end if;

    for v_item in select value from jsonb_array_elements(coalesce(p_payload->'feedback', '[]'::jsonb)) loop
      if (v_item->>'seal') is distinct from public.ritual_vault_seal_feedback(
           v_vault.key_version, v_vault.nonce, (v_item->>'key')::uuid, v_vault.entry_id,
           (v_item->>'sender_id')::uuid, v_item->>'body', (v_item->>'created_at')::timestamptz) then
        raise exception 'seal_invalid' using errcode = 'HW036';
      end if;
    end loop;

    if jsonb_typeof(v_rev) = 'object' and (v_rev->>'seal') is distinct from public.ritual_vault_seal_revision(
         v_vault.key_version, v_vault.nonce, v_vault.entry_id, (v_rev->>'started_by')::uuid,
         (v_rev->>'started_at')::timestamptz, (v_rev->>'ready_at')::timestamptz,
         (v_rev->>'resolved_at')::timestamptz) then
      raise exception 'seal_invalid' using errcode = 'HW036';
    end if;

    -- 2. Re-check the world.
    select * into v_prompt from public.ritual_prompts where id = v_vault.prompt_id;
    if not found then raise exception 'prompt_gone' using errcode = 'HW038'; end if;
    if exists (select 1 from public.posts where id = v_vault.entry_id) then
      raise exception 'already_exists' using errcode = 'HW037';
    end if;

    -- 3. Put it back. The thread is keyed to the prompt: recreate it if it went with the last entry.
    v_opening := v_created - interval '1 second';
    insert into public.threads (title, category_id, author_id, prompt_id, created_at)
    values (left(v_prompt.body, 200), 'rituals', null, v_vault.prompt_id, v_opening)
    on conflict (prompt_id) where prompt_id is not null do nothing
    returning id into v_thread;
    if v_thread is null then
      select id into v_thread from public.threads where prompt_id = v_vault.prompt_id;
    else
      insert into public.posts (thread_id, author_id, content, created_at)
      values (v_thread, null, v_prompt.body, v_opening);
    end if;

    -- mod_status goes back exactly as sealed: a hidden entry returns hidden, never public.
    insert into public.posts (id, thread_id, author_id, title, content, created_at, updated_at,
                              edited_at, mod_status, restored_at)
    values (v_vault.entry_id, v_thread, v_uid, v_e->>'title', v_e->>'content', v_created,
            (v_e->>'updated_at')::timestamptz, (v_e->>'edited_at')::timestamptz,
            v_e->>'mod_status', now());

    -- Parents before their replies, whatever order the payload is in.
    for v_item, v_parent in
      with recursive items as materialized (
        select value as item, (value->>'key')::uuid as item_key, (value->>'parent_key')::uuid as item_parent
        from jsonb_array_elements(coalesce(p_payload->'critiques', '[]'::jsonb))
      ), tree as (
        select i.item, i.item_key, i.item_parent, 1 as depth
        from items i where i.item_parent = v_vault.entry_id
        union all
        select i.item, i.item_key, i.item_parent, t.depth + 1
        from items i join tree t on i.item_parent = t.item_key
      )
      select t.item, t.item_parent from tree t
      order by t.depth, (t.item->>'created_at')::timestamptz, t.item_key
    loop
      v_author := (v_item->>'author_id')::uuid;
      -- A critic whose account is gone cannot be re-attached; their critique is not restored,
      -- and the replies under it have nothing to hang from, so they are skipped with it.
      if v_author is null
         or not exists (select 1 from public.profiles where id = v_author)
         or not exists (select 1 from public.posts where id = v_parent and thread_id = v_thread) then
        v_skipped := v_skipped + 1;
        continue;
      end if;
      insert into public.posts (id, thread_id, author_id, parent_post_id, content, created_at,
                                updated_at, edited_at, mod_status)
      values ((v_item->>'key')::uuid, v_thread, v_author, v_parent, v_item->>'content',
              (v_item->>'created_at')::timestamptz, (v_item->>'updated_at')::timestamptz,
              (v_item->>'edited_at')::timestamptz, v_item->>'mod_status');
      v_restored := v_restored + 1;
    end loop;

    if jsonb_typeof(v_rev) = 'object' then
      insert into public.ritual_revisions (post_id, started_by, started_at, ready_at, resolved_at)
      values (v_vault.entry_id,
              (select id from public.profiles where id = (v_rev->>'started_by')::uuid),
              (v_rev->>'started_at')::timestamptz, (v_rev->>'ready_at')::timestamptz,
              (v_rev->>'resolved_at')::timestamptz);
    end if;

    for v_item in select value from jsonb_array_elements(coalesce(p_payload->'feedback', '[]'::jsonb)) loop
      insert into public.ritual_feedback (id, post_id, sender_id, body, created_at)
      values ((v_item->>'key')::uuid, v_vault.entry_id,
              (select id from public.profiles where id = (v_item->>'sender_id')::uuid),
              v_item->>'body', (v_item->>'created_at')::timestamptz);
    end loop;
  exception when invalid_text_representation or invalid_datetime_format
         or datetime_field_overflow or numeric_value_out_of_range or null_value_not_allowed then
    raise exception 'bad_payload' using errcode = 'HW035';
  end;

  update public.threads
  set replies_count = greatest((select count(*) from public.posts
                                where thread_id = v_thread and mod_status = 'live') - 1, 0)
  where id = v_thread;
  delete from public.ritual_vault where id = v_vault.id;

  return jsonb_build_object('thread_id', v_thread, 'entry_id', v_vault.entry_id,
                            'mod_status', v_e->>'mod_status',
                            'critiques_restored', v_restored, 'critiques_skipped', v_skipped);
end $$;

-- ── 4. No repeat notification for a restored reply ────────────────────────────
create or replace function public.notify_on_post_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recipient_id uuid;
  v_parent_title text;
  v_entry_id uuid;
  v_thread_title text;
  v_actor_handle text;
  v_kind text;
  v_title text;
begin
  if new.mod_status <> 'live' or new.author_id is null then
    return new;
  end if;

  if new.parent_post_id is not null then
    select author_id, title, parent_post_id
      into v_recipient_id, v_parent_title, v_entry_id
    from public.posts
    where id = new.parent_post_id;

    -- A reply coming back from the Ritual vault is not news to the critic. The vault row for the
    -- entry only coexists with the entry while its owner's restore is running.
    if v_entry_id is not null and exists (
      select 1 from public.ritual_vault v where v.entry_id = v_entry_id and v.owner_id = auth.uid()
    ) then
      return new;
    end if;

    v_kind := 'ritual_comment';
    if v_parent_title is not null then
      v_title := 'New critique on "' || left(v_parent_title, 80) || '"';
    else
      v_title := 'New reply to your critique';
    end if;
  else
    select author_id, title
      into v_recipient_id, v_thread_title
    from public.threads
    where id = new.thread_id;

    v_kind := 'thread_reply';
    v_title := 'New reply in "' || left(coalesce(v_thread_title, 'your thread'), 80) || '"';
  end if;

  if v_recipient_id is not null
     and v_recipient_id <> new.author_id
     and coalesce(auth.uid(), new.author_id) <> v_recipient_id
     and not exists (
       select 1 from public.user_blocks
       where blocker_id = v_recipient_id and blocked_id = new.author_id
     )
  then
    select handle into v_actor_handle
    from public.profiles
    where id = new.author_id;

    insert into public.notifications (user_id, kind, title, body, href)
    values (
      v_recipient_id,
      v_kind,
      v_title,
      coalesce('@' || v_actor_handle, 'A member') || ': ' || left(btrim(coalesce(new.content, '')), 140),
      '/forum/thread/' || new.thread_id::text || '/'
    );
  end if;

  return new;
end;
$$;

revoke all on function public.ritual_vault_collect(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.ritual_vault_commit(uuid, uuid, integer, text, text) from public, anon;
revoke all on function public.ritual_vault_restore(uuid, jsonb) from public, anon;
revoke all on function public.notify_on_post_created() from public, anon, authenticated;
grant execute on function public.ritual_vault_commit(uuid, uuid, integer, text, text) to authenticated;
grant execute on function public.ritual_vault_restore(uuid, jsonb) to authenticated;
grant execute on function public.notify_on_post_created() to service_role;

NOTIFY pgrst, 'reload schema';
