-- Festival maps as Lineup Scout findings.
--
-- The scout files a map it found on an organizer's page with
-- scout_submit_map(). Maps never auto-apply: a moderator sees the image on
-- the Scout tab, and Approve uploads it to festival-maps with their own
-- session and then calls approve_map_candidate(), which sets festivals.map_url
-- as that moderator. The moderator-only map trigger and the festival-maps
-- storage policies are unchanged.
--
-- Contains a DROP CONSTRAINT (to add 'map' to the change_type check), so
-- paste this file into the dashboard SQL editor rather than apply_migration
-- (see CLAUDE.md, "Applying them from a cloud session").

-- ===== 'map' as a change type =====
alter table public.lineup_candidates drop constraint lineup_candidates_change_type_check;
alter table public.lineup_candidates add constraint lineup_candidates_change_type_check
  check (change_type = any (array['new_festival','new_phase','artist_added','artist_removed',
    'date_change','venue_change','set_times','cancellation','rebrand','festival_update',
    'lineup_update','map']));

-- ===== scout files a map =====
create or replace function public.scout_submit_map(
  p_run_id       uuid,
  p_festival_id  uuid,
  p_image_url    text,
  p_source_urls  text[],
  p_source_trust text,
  p_confidence   text default 'high',
  p_notes        text default null,
  p_dry_run      boolean default true)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_f       public.festivals%rowtype;
  v_flags   text[] := '{}';
  v_payload jsonb;
  v_id      uuid;
begin
  if auth.uid() is not null and not public.is_moderator(auth.uid()) then
    raise exception 'scout_submit_map is for the scout (service role) and moderators';
  end if;
  if p_source_trust not in ('official','ticketing','press','manual','member') then
    raise exception 'Unknown source_trust %', p_source_trust;
  end if;
  if p_confidence not in ('high','medium','low') then
    raise exception 'confidence must be high, medium or low';
  end if;
  if coalesce(array_length(p_source_urls, 1), 0) = 0 then
    raise exception 'Every finding needs at least one source URL';
  end if;
  if p_image_url is null or p_image_url !~ '^https://[^\s/]+\.[^\s/]+/\S*$' or length(p_image_url) > 2000 then
    raise exception 'p_image_url must be a direct https image URL';
  end if;

  select * into v_f from public.festivals where id = p_festival_id and deleted_at is null;
  if not found then raise exception 'Festival % not found', p_festival_id; end if;

  if exists (select 1 from public.lineup_candidates
             where festival_id = p_festival_id and change_type = 'map' and status = 'pending') then
    return jsonb_build_object('already_pending', true, 'festival_id', p_festival_id, 'change_type', 'map');
  end if;

  if v_f.map_url is not null then v_flags := array_append(v_flags, 'replaces_map'); end if;
  if p_source_trust not in ('official','ticketing') then v_flags := array_append(v_flags, 'low_trust'); end if;
  if p_confidence <> 'high' then v_flags := array_append(v_flags, 'low_confidence'); end if;

  v_payload := jsonb_build_object('image_url', p_image_url, 'current_map_url', v_f.map_url);

  if p_dry_run then
    return jsonb_build_object('dry_run', true, 'festival_id', p_festival_id, 'change_type', 'map',
                              'flags', to_jsonb(v_flags), 'payload', v_payload);
  end if;

  insert into public.lineup_candidates (
    festival_id, festival_name, festival_year, change_type, payload, source_urls,
    confidence, source_trust, notes, flags, run_id, fetched_at)
  values (
    p_festival_id, v_f.name, extract(year from v_f.date)::int, 'map', v_payload, p_source_urls,
    p_confidence, p_source_trust, p_notes, v_flags, p_run_id, now())
  on conflict do nothing
  returning id into v_id;

  if v_id is null then
    return jsonb_build_object('already_pending', true, 'festival_id', p_festival_id, 'change_type', 'map');
  end if;

  return jsonb_build_object('candidate_id', v_id, 'festival_id', p_festival_id,
                            'change_type', 'map', 'flags', to_jsonb(v_flags));
end;
$function$;

revoke all on function public.scout_submit_map(uuid, uuid, text, text[], text, text, text, boolean) from public, anon;
grant execute on function public.scout_submit_map(uuid, uuid, text, text[], text, text, text, boolean) to authenticated, service_role;

-- ===== moderator approves a map =====
-- Called by the Scout tab after it has uploaded the image to
-- festival-maps/festivals/<festival_id>-<timestamp>.jpg with the
-- moderator's session. Runs as that moderator, so the map trigger passes.
create or replace function public.approve_map_candidate(
  p_id          uuid,
  p_map_url     text,
  p_review_note text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  c       public.lineup_candidates%rowtype;
  v_old   text;
  v_obj   text;
  v_sum   jsonb;
begin
  if auth.uid() is null or not public.is_moderator(auth.uid()) then
    raise exception 'Only moderators can approve map findings';
  end if;

  select * into c from public.lineup_candidates where id = p_id for update;
  if not found then raise exception 'Candidate % not found', p_id; end if;
  if c.change_type <> 'map' then raise exception 'Candidate % is not a map finding', p_id; end if;
  if c.status <> 'pending' then raise exception 'Candidate % is already %', p_id, c.status; end if;

  v_obj := substring(p_map_url from
    '^https://tvpgopciioqbqmjjjigh\.supabase\.co/storage/v1/object/public/festival-maps/(festivals/'
    || c.festival_id::text || '-[0-9]+\.jpg)$');
  if v_obj is null then
    raise exception 'Map URL must be this festival''s file in festival-maps';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'festival-maps' and name = v_obj) then
    raise exception 'Map file % has not been uploaded', v_obj;
  end if;

  select map_url into v_old from public.festivals
   where id = c.festival_id and deleted_at is null for update;
  if not found then raise exception 'Festival % not found', c.festival_id; end if;
  if v_old is distinct from (c.payload ->> 'current_map_url') then
    raise exception 'MAP_CHANGED: this festival''s map changed after the finding was filed';
  end if;

  update public.festivals
     set map_url = p_map_url, map_uploaded_by = auth.uid(), map_uploaded_at = now()
   where id = c.festival_id;

  v_sum := jsonb_build_object('kind', 'map', 'festival_id', c.festival_id,
                              'map_url', p_map_url, 'replaced', v_old is not null);

  update public.lineup_candidates set
    status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(),
    review_note = p_review_note, applied_summary = v_sum, auto_applied = false
  where id = p_id;

  insert into public.lineup_change_log
    (festival_id, candidate_id, run_id, entity, field, old_value, new_value,
     source_url, source_trust, confidence, fetched_at, applied_by, auto_applied)
  values (c.festival_id, c.id, c.run_id, 'festival', 'map_url', to_jsonb(v_old), to_jsonb(p_map_url),
          c.source_urls[1], c.source_trust, c.confidence, coalesce(c.fetched_at, c.created_at),
          auth.uid(), false);

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, reason, metadata)
  values (auth.uid(), 'festival_map_approved', 'festival', c.festival_id, p_review_note,
          v_sum || jsonb_build_object('candidate_id', p_id,
                                      'image_url', c.payload ->> 'image_url'));

  return v_sum;
end;
$function$;

revoke all on function public.approve_map_candidate(uuid, text, text) from public, anon;
grant execute on function public.approve_map_candidate(uuid, text, text) to authenticated;

-- ===== keep maps out of approve_lineup_candidate =====
-- That path (Scout tab's generic Approve, or "approve it in chat") would mark
-- a map finding approved without setting any map. Only approve_map_candidate
-- writes kind = 'map' into applied_summary.
create or replace function public.lineup_candidates_map_approve_guard()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  if new.change_type = 'map' and new.status = 'approved' and old.status is distinct from 'approved'
     and coalesce(new.applied_summary ->> 'kind', '') <> 'map' then
    raise exception 'Map findings are approved from the Scout tab in the app';
  end if;
  return new;
end;
$function$;

revoke all on function public.lineup_candidates_map_approve_guard() from public, anon, authenticated;

create or replace trigger lineup_candidates_map_approve_guard
  before update on public.lineup_candidates
  for each row execute function public.lineup_candidates_map_approve_guard();
