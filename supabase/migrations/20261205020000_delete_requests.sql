-- Delete policy v2: free deletes unless they impact another real user.
--
-- A delete "impacts" someone when (see delete_impact_for):
--   interacted  — another claimed user voted / reacted / hyped / RSVPed /
--                 was assigned / marked it done
--   others_data — the delete takes another user's content with it
--                 (jam vibe notes, rave vibes, riders/guests, a member spot
--                 in someone else's crew)
--   aged        — older than 24h and visible to other real users
-- Unclaimed placeholder profiles never count as real users.
--
-- Impacting deletes by regular users are refused by enforce_delete_impact()
-- and go through request_delete() instead: the item stays live until a
-- moderator approves (decide_delete_request soft-deletes it) or denies.
-- Moderators always bypass; crew leads bypass inside their own crew.
--
-- Everything here is create/alter/update only (nothing destructive), so it can go
-- through apply_migration.

-- ── helpers ───────────────────────────────────────────────────────────────

create or replace function public.jsonb_reactions_have_other(p jsonb, p_uid uuid)
returns boolean language sql immutable
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_typeof(p) = 'object' and exists (
    select 1
    from jsonb_each(p) e,
         jsonb_array_elements_text(case when jsonb_typeof(e.value) = 'array' then e.value else '[]'::jsonb end) as u(uid)
    where u.uid is distinct from p_uid::text
  ), false);
$$;

create or replace function public.raver_is_other_real_user(p_raver_id uuid, p_uid uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$
  select p_raver_id is not null and exists (
    select 1 from public.ravers r
    where r.id = p_raver_id and r.claimed_by is not null and r.claimed_by <> p_uid
  );
$$;

-- Another real user can see this crew's content: the lead (if not you) or
-- any other claimed, active member.
create or replace function public.crew_has_other_real_members(p_crew_id uuid, p_uid uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.crews c
    where c.id = p_crew_id and c.deleted_at is null
      and c.leader_id is not null and c.leader_id <> p_uid
  ) or exists (
    select 1 from public.crew_members cm
    join public.ravers r on r.id = cm.raver_id
    where cm.crew_id = p_crew_id and cm.deleted_at is null and r.deleted_at is null
      and r.claimed_by is not null and r.claimed_by <> p_uid
  );
$$;

-- Active crews an unclaimed raver belongs to. Memberships the same actor
-- removed in the last 10 minutes still count: deleteUnclaimedProfile soft-
-- deletes crew_members before the raver row, and the impact check on the
-- raver row must still see them.
create or replace function public.raver_delete_scope_crews(p_raver_id uuid, p_uid uuid)
returns setof uuid language sql stable security definer
set search_path = public, pg_temp
as $$
  select distinct cm.crew_id
  from public.crew_members cm
  join public.crews c on c.id = cm.crew_id and c.deleted_at is null
  where cm.raver_id = p_raver_id
    and (cm.deleted_at is null
         or (cm.deleted_by = p_uid and cm.deleted_at > now() - interval '10 minutes'));
$$;

revoke execute on function public.raver_delete_scope_crews(uuid, uuid) from public, anon, authenticated;

-- ── impact check ──────────────────────────────────────────────────────────

-- Returns null (free delete) or 'interacted' | 'others_data' | 'aged'.
create or replace function public.delete_impact_for(p_table text, p_id uuid, p_uid uuid)
returns text language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_crew uuid;
  v_created timestamptz;
  v_reactions jsonb;
  g public.game_plan_items%rowtype;
  f public.festivals%rowtype;
  rv public.ravers%rowtype;
begin
  if p_table = 'crew_polls' then
    select crew_id, created_at, reactions into v_crew, v_created, v_reactions
      from public.crew_polls where id = p_id and deleted_at is null;
    if not found then return null; end if;
    if exists (select 1 from public.crew_poll_votes v where v.poll_id = p_id and v.voter_user_id <> p_uid)
       or public.jsonb_reactions_have_other(v_reactions, p_uid) then
      return 'interacted';
    end if;

  elsif p_table = 'dream_board_pins' then
    select crew_id, created_at into v_crew, v_created
      from public.dream_board_pins where id = p_id and deleted_at is null;
    if not found then return null; end if;
    if exists (select 1 from public.dream_board_pins p, unnest(coalesce(p.hyped_by, '{}'::uuid[])) h(uid)
               where p.id = p_id and h.uid <> p_uid) then
      return 'interacted';
    end if;

  elsif p_table = 'crew_jams' then
    select crew_id, created_at, reactions into v_crew, v_created, v_reactions
      from public.crew_jams where id = p_id and deleted_at is null;
    if not found then return null; end if;
    if public.jsonb_reactions_have_other(v_reactions, p_uid) then return 'interacted'; end if;
    if exists (select 1 from public.crew_jam_vibes v
               where v.jam_id = p_id and public.raver_is_other_real_user(v.raver_id, p_uid)) then
      return 'others_data';
    end if;

  elsif p_table = 'crew_archive_links' then
    select crew_id, created_at, reactions into v_crew, v_created, v_reactions
      from public.crew_archive_links where id = p_id and deleted_at is null;
    if not found then return null; end if;
    if public.jsonb_reactions_have_other(v_reactions, p_uid) then return 'interacted'; end if;

  elsif p_table = 'game_plan_items' then
    select * into g from public.game_plan_items where id = p_id and deleted_at is null;
    if not found then return null; end if;
    -- Personal items are only ever visible to their owner.
    if g.scope = 'personal' then return null; end if;
    if public.jsonb_reactions_have_other(g.reactions, p_uid)
       or (g.done_by is not null and g.done_by <> p_uid)
       or public.raver_is_other_real_user(g.assignee_raver_id, p_uid)
       or public.raver_is_other_real_user(g.to_raver_id, p_uid)
       or exists (select 1 from unnest(coalesce(g.split_raver_ids, '{}'::uuid[])) s(rid)
                  where public.raver_is_other_real_user(s.rid, p_uid)) then
      return 'interacted';
    end if;
    -- Riders / guests hanging off a driver or host item go with it.
    if exists (select 1 from public.game_plan_items c
               where c.driver_item_id = p_id and c.deleted_at is null and c.added_by <> p_uid) then
      return 'others_data';
    end if;
    v_crew := g.crew_id; v_created := g.created_at;

  elsif p_table = 'festivals' then
    select * into f from public.festivals where id = p_id and deleted_at is null;
    if not found then return null; end if;
    if public.festival_has_other_goers(p_id, p_uid) then return 'interacted'; end if;
    if exists (select 1 from public.festival_vibes v
               where v.festival_id = p_id and public.raver_is_other_real_user(v.raver_id, p_uid)) then
      return 'others_data';
    end if;
    -- Raves are visible to every signed-in user.
    if f.created_at < now() - interval '24 hours' then return 'aged'; end if;
    return null;

  elsif p_table = 'ravers' then
    select * into rv from public.ravers where id = p_id and deleted_at is null;
    if not found then return null; end if;
    -- Claimed profiles can't be deleted by anyone else at all.
    if rv.claimed_by is not null then return null; end if;
    -- Deleting the spot pulls it out of someone else's crew.
    if exists (select 1 from public.raver_delete_scope_crews(p_id, p_uid) s(cid)
               join public.crews c on c.id = s.cid
               where c.leader_id is distinct from p_uid) then
      return 'others_data';
    end if;
    if rv.created_at < now() - interval '24 hours'
       and exists (select 1 from public.raver_delete_scope_crews(p_id, p_uid) s(cid)
                   where public.crew_has_other_real_members(s.cid, p_uid)) then
      return 'aged';
    end if;
    return null;

  else
    raise exception 'UNSUPPORTED_TABLE: %', p_table;
  end if;

  -- Shared tail for crew content.
  if v_created < now() - interval '24 hours' and public.crew_has_other_real_members(v_crew, p_uid) then
    return 'aged';
  end if;
  return null;
end;
$$;

revoke execute on function public.delete_impact_for(text, uuid, uuid) from public, anon, authenticated;

-- Client-facing: impact for the signed-in user.
create or replace function public.delete_impact(p_table text, p_id uuid)
returns text language sql stable security definer
set search_path = public, pg_temp
as $$
  select public.delete_impact_for(p_table, p_id, auth.uid());
$$;

revoke execute on function public.delete_impact(text, uuid) from public, anon;
grant execute on function public.delete_impact(text, uuid) to authenticated;

-- ── enforcement ───────────────────────────────────────────────────────────

create or replace function public.enforce_delete_impact()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_old jsonb := to_jsonb(OLD);
  v_id uuid := (v_old ->> 'id')::uuid;
  v_crew uuid;
  v_impact text;
begin
  -- Only the soft-delete transition.
  if OLD.deleted_at is not null or NEW.deleted_at is null then return NEW; end if;
  -- Service role / cron, and moderators, always pass.
  if v_uid is null or public.is_moderator(v_uid) then return NEW; end if;

  if TG_TABLE_NAME in ('crew_polls', 'dream_board_pins', 'crew_jams', 'crew_archive_links', 'game_plan_items') then
    v_crew := (v_old ->> 'crew_id')::uuid;
    -- Crew leads bypass inside their own crew.
    if exists (select 1 from public.crews where id = v_crew and leader_id = v_uid) then return NEW; end if;
    -- Cascade from an already-deleted driver/host item.
    if TG_TABLE_NAME = 'game_plan_items' and (v_old ->> 'driver_item_id') is not null
       and exists (select 1 from public.game_plan_items p
                   where p.id = (v_old ->> 'driver_item_id')::uuid and p.deleted_at is not null) then
      return NEW;
    end if;
  elsif TG_TABLE_NAME = 'ravers' then
    -- Lead bypass only when the actor leads every crew the spot is in.
    if exists (select 1 from public.raver_delete_scope_crews(v_id, v_uid))
       and not exists (select 1 from public.raver_delete_scope_crews(v_id, v_uid) s(cid)
                       join public.crews c on c.id = s.cid
                       where c.leader_id is distinct from v_uid) then
      return NEW;
    end if;
  end if;

  v_impact := public.delete_impact_for(TG_TABLE_NAME, v_id, v_uid);
  if v_impact is not null then
    raise exception 'DELETE_NEEDS_REVIEW: %', v_impact;
  end if;
  return NEW;
end;
$$;

create or replace trigger crew_polls_delete_impact before update on public.crew_polls
  for each row execute function public.enforce_delete_impact();
create or replace trigger dream_board_pins_delete_impact before update on public.dream_board_pins
  for each row execute function public.enforce_delete_impact();
create or replace trigger crew_jams_delete_impact before update on public.crew_jams
  for each row execute function public.enforce_delete_impact();
create or replace trigger crew_archive_links_delete_impact before update on public.crew_archive_links
  for each row execute function public.enforce_delete_impact();
create or replace trigger game_plan_items_delete_impact before update on public.game_plan_items
  for each row execute function public.enforce_delete_impact();
create or replace trigger festivals_delete_impact before update on public.festivals
  for each row execute function public.enforce_delete_impact();
create or replace trigger ravers_delete_impact before update on public.ravers
  for each row execute function public.enforce_delete_impact();

-- Moderators skip review, so the old "no other goers" policy check must
-- not block them either. Creators are still held to it (and to the
-- impact trigger above).
alter policy festivals_update on public.festivals
  with check (
    ((( select auth.uid()) = created_by) or public.is_moderator(( select auth.uid())))
    and ((deleted_at is null)
         or public.is_moderator(( select auth.uid()))
         or (not public.festival_has_other_goers(id, created_by)))
  );

-- ── requests ──────────────────────────────────────────────────────────────

create table if not exists public.delete_requests (
  id             uuid primary key default gen_random_uuid(),
  entity_table   text not null check (entity_table in
                   ('crew_polls','dream_board_pins','crew_jams','crew_archive_links','game_plan_items','festivals','ravers')),
  entity_id      uuid not null,
  crew_id        uuid references public.crews(id) on delete set null,
  entity_label   text,
  impact         text not null check (impact in ('interacted','others_data','aged')),
  reason         text not null check (char_length(btrim(reason)) between 1 and 500),
  requested_by   uuid not null references auth.users(id) on delete cascade,
  requester_name text,
  status         text not null default 'pending' check (status in ('pending','approved','denied','cancelled')),
  decided_by     uuid references auth.users(id) on delete set null,
  decided_at     timestamptz,
  created_at     timestamptz not null default now()
);

create unique index if not exists delete_requests_one_pending
  on public.delete_requests (entity_table, entity_id) where status = 'pending';
create index if not exists delete_requests_requester_idx
  on public.delete_requests (requested_by, status);

alter table public.delete_requests enable row level security;

create policy delete_requests_read on public.delete_requests for select to authenticated
  using (requested_by = ( select auth.uid()) or public.is_moderator(( select auth.uid())));

-- Writes only through the RPCs below.
revoke all on public.delete_requests from anon, authenticated;
grant select on public.delete_requests to authenticated;
grant select, insert, update, delete on public.delete_requests to service_role;

create or replace function public.request_delete(p_table text, p_id uuid, p_reason text)
returns uuid language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_owner boolean := false;
  v_crew uuid;
  v_label text;
  v_impact text;
  v_id uuid;
begin
  if v_uid is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if char_length(v_reason) = 0 then raise exception 'REASON_REQUIRED'; end if;
  v_reason := left(v_reason, 500);

  if p_table = 'crew_polls' then
    select created_by = v_uid, crew_id, question into v_owner, v_crew, v_label
      from public.crew_polls where id = p_id and deleted_at is null;
  elsif p_table = 'dream_board_pins' then
    select added_by = v_uid, crew_id, label into v_owner, v_crew, v_label
      from public.dream_board_pins where id = p_id and deleted_at is null;
  elsif p_table = 'crew_jams' then
    select added_by = v_uid, crew_id, coalesce(nullif(title, ''), url) into v_owner, v_crew, v_label
      from public.crew_jams where id = p_id and deleted_at is null;
  elsif p_table = 'crew_archive_links' then
    select added_by = v_uid, crew_id, coalesce(nullif(label, ''), url) into v_owner, v_crew, v_label
      from public.crew_archive_links where id = p_id and deleted_at is null;
  elsif p_table = 'game_plan_items' then
    -- Same people enforce_game_plan_item_soft_delete lets delete: the owner,
    -- or a participant of an expense/payment.
    select g.added_by = v_uid
             or (g.kind in ('expense','payment') and exists (
                   select 1 from public.ravers r where r.claimed_by = v_uid
                   and r.id in (g.assignee_raver_id, case when g.kind = 'payment' then g.to_raver_id end))),
           g.crew_id, coalesce(nullif(g.text, ''), nullif(g.role_name, ''), g.kind)
      into v_owner, v_crew, v_label
      from public.game_plan_items g where id = p_id and deleted_at is null;
  elsif p_table = 'festivals' then
    select created_by = v_uid, name into v_owner, v_label
      from public.festivals where id = p_id and deleted_at is null;
  elsif p_table = 'ravers' then
    select created_by = v_uid and claimed_by is null, name into v_owner, v_label
      from public.ravers where id = p_id and deleted_at is null;
  else
    raise exception 'UNSUPPORTED_TABLE: %', p_table;
  end if;

  if not found then raise exception 'NOT_FOUND'; end if;
  if not coalesce(v_owner, false) then raise exception 'FORBIDDEN: you can only request removal of your own content.'; end if;

  v_impact := public.delete_impact_for(p_table, p_id, v_uid);
  if v_impact is null then raise exception 'NO_IMPACT'; end if;

  select id into v_id from public.delete_requests
    where entity_table = p_table and entity_id = p_id and status = 'pending';
  if v_id is not null then return v_id; end if;

  insert into public.delete_requests
    (entity_table, entity_id, crew_id, entity_label, impact, reason, requested_by, requester_name)
  values
    (p_table, p_id, v_crew, left(v_label, 200), v_impact, v_reason, v_uid,
     (select name from public.ravers where claimed_by = v_uid and deleted_at is null order by is_you desc nulls last limit 1))
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.cancel_delete_request(p_request_id uuid)
returns boolean language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  update public.delete_requests
     set status = 'cancelled', decided_at = now()
   where id = p_request_id and requested_by = auth.uid() and status = 'pending';
  return found;
end;
$$;

-- Moderator decision. Approval soft-deletes the item (plus the same
-- cascades the client does), writes the audit row and tells the requester.
create or replace function public.decide_delete_request(p_request_id uuid, p_approve boolean)
returns boolean language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  q public.delete_requests%rowtype;
  v_action text;
  v_entity_type text;
  v_kind text;
  v_crew_ids uuid[];
  v_label text;
begin
  if not public.is_moderator(v_uid) then raise exception 'FORBIDDEN: moderators only.'; end if;

  select * into q from public.delete_requests where id = p_request_id for update;
  if not found or q.status <> 'pending' then return false; end if;
  v_label := coalesce(q.entity_label, 'that item');

  if p_approve then
    execute format(
      'update public.%I set deleted_at = now(), deleted_by = $1, delete_reason = $2 where id = $3 and deleted_at is null',
      q.entity_table) using v_uid, q.reason, q.entity_id;

    if q.entity_table = 'game_plan_items' then
      select kind into v_kind from public.game_plan_items where id = q.entity_id;
      if v_kind in ('carpool_driver', 'lodging_host') then
        update public.game_plan_items
           set deleted_at = now(), deleted_by = v_uid,
               delete_reason = case when v_kind = 'carpool_driver' then 'driver removed' else 'host removed' end
         where driver_item_id = q.entity_id and deleted_at is null;
      end if;
    elsif q.entity_table = 'ravers' then
      select array_agg(crew_id) into v_crew_ids
        from public.crew_members where raver_id = q.entity_id and deleted_at is null;
      update public.crew_members
         set deleted_at = now(), deleted_by = v_uid, delete_reason = q.reason
       where raver_id = q.entity_id and deleted_at is null;
      if v_crew_ids is not null then
        insert into public.audit_logs (actor_id, action, entity_type, entity_id, reason, metadata)
        values (v_uid, 'crew_member.remove', 'crew_member', q.entity_id, q.reason,
                jsonb_build_object('crew_ids', to_jsonb(v_crew_ids), 'via', 'raver_delete', 'request_id', q.id));
      end if;
    end if;

    v_action := case q.entity_table
      when 'crew_polls' then 'poll.remove'
      when 'dream_board_pins' then 'dream_pin.remove'
      when 'crew_jams' then 'jam.remove'
      when 'crew_archive_links' then 'archive_link.remove'
      when 'game_plan_items' then 'game_plan_item.remove'
      when 'festivals' then 'festival.soft_delete'
      when 'ravers' then 'raver.delete' end;
    v_entity_type := case q.entity_table
      when 'crew_polls' then 'poll'
      when 'dream_board_pins' then 'dream_pin'
      when 'crew_jams' then 'jam'
      when 'crew_archive_links' then 'archive_link'
      when 'game_plan_items' then 'game_plan_item'
      when 'festivals' then 'festival'
      when 'ravers' then 'raver' end;
    insert into public.audit_logs (actor_id, action, entity_type, entity_id, reason, metadata)
    values (v_uid, v_action, v_entity_type, q.entity_id, q.reason,
            jsonb_build_object('via', 'delete_request', 'request_id', q.id,
                               'requested_by', q.requested_by, 'crew_id', q.crew_id));
  end if;

  update public.delete_requests
     set status = case when p_approve then 'approved' else 'denied' end,
         decided_by = v_uid, decided_at = now()
   where id = q.id;

  insert into public.notifications (user_id, crew_id, message, type, data, entity_type, entity_id)
  values (q.requested_by, q.crew_id,
          case when p_approve
            then '🗑️ Your request to remove "' || v_label || '" was approved. It''s gone.'
            else '🛡️ Your request to remove "' || v_label || '" was denied. It stays up for the fam.' end,
          'delete_request',
          jsonb_build_object('request_id', q.id, 'status', case when p_approve then 'approved' else 'denied' end,
                             'entity_table', q.entity_table),
          q.entity_table, q.entity_id);
  return true;
end;
$$;

revoke execute on function public.request_delete(text, uuid, text) from public, anon;
revoke execute on function public.cancel_delete_request(uuid) from public, anon;
revoke execute on function public.decide_delete_request(uuid, boolean) from public, anon;
grant execute on function public.request_delete(text, uuid, text) to authenticated;
grant execute on function public.cancel_delete_request(uuid) to authenticated;
grant execute on function public.decide_delete_request(uuid, boolean) to authenticated;
