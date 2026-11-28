-- My Spot: one shareable meetup spot per raver during Rave mode.
--
--   raver_spots          one row per spot; one live spot per user (ended_at is null)
--   raver_spot_shares    which crews see a spot; removed_at set when a crew is unticked
--   raver_spot_heading   "Heading to you" / "I made it" from crewmates, plus guests on the live link
--   raver_spot_links     secret token behind myravefam.com/s/<token> (owner only, via RPC)
--   spot_push_log        one push per heading row per kind (heading | arrived)
--
--   upsert_my_spot()       drop or move your spot and choose crews; posts one card per new crew
--   extend_my_spot()       +N minutes, never past Rave mode's end
--   set_my_spot_status()   on_way | here ring on your own pin
--   end_my_spot()          cleared | rave_mode_off
--   set_spot_heading()     crewmate: heading | arrived | cancelled
--   my_spot_link()         owner: token for the live link
--   get_shared_spot()      anyone with the token: the live spot, or "ended"
--   guest_set_heading()    anyone with the token: "Sam (guest) is heading to you"
--   expire_raver_spots()   cron, every 5 minutes: marks expired spots ended
--
-- Rules (all server-side):
--   * spots exist only while the festival is on: from noon the day before day 1
--     until 11:00 the morning after the last day (festival timezone, UTC if unset).
--     That end matches Rave mode's, so a spot never outlives it.
--   * meet: expires 1h after the meet time. here: 15 to 240 minutes. Both capped at the end above.
--   * you can only share to live crews you are a member of, up to 25.
--   * crewmates see a spot only through an active share in a crew they and the owner
--     are both still in, and never across a user_blocks block.
--   * unticking a crew sets removed_at, so that crew can no longer read the spot
--     (its card shows "Spot ended" from the message body alone).
--   * spots are never removed, only ended, so huddle cards keep resolving.
--
-- Huddle cards reuse kind = 'meetup' with spot_id set (no change to the kind
-- check). Older app builds render them as a plain meetup pin with the note.
--
-- Push: inserting or changing a heading row to heading/arrived calls
-- send-spot-push, gated by email_preferences.spot_push_opt_in (defaults on).
--
-- Non-destructive: safe for apply_migration.

alter table public.email_preferences
  add column if not exists spot_push_opt_in boolean not null default true;

-- ── Tables ─────────────────────────────────────────────────────────────

create table public.raver_spots (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users(id) on delete cascade,
  festival_id        uuid not null references public.festivals(id) on delete cascade,
  mode               text not null check (mode in ('meet', 'here')),
  map_kind           text not null check (map_kind in ('festival', 'street', 'none')),
  pin_x              numeric check (pin_x is null or (pin_x >= 0 and pin_x <= 1)),
  pin_y              numeric check (pin_y is null or (pin_y >= 0 and pin_y <= 1)),
  lat                double precision check (lat is null or (lat >= -90 and lat <= 90)),
  lng                double precision check (lng is null or (lng >= -180 and lng <= 180)),
  accuracy_m         integer check (accuracy_m is null or (accuracy_m >= 0 and accuracy_m <= 5000)),
  prev_pin_x         numeric,
  prev_pin_y         numeric,
  prev_lat           double precision,
  prev_lng           double precision,
  moved_at           timestamptz,
  note               text check (note is null or char_length(note) <= 120),
  landmark           text check (landmark is null or char_length(landmark) <= 80),
  landmark_photo_url text check (landmark_photo_url is null or starts_with(landmark_photo_url,
                       'https://tvpgopciioqbqmjjjigh.supabase.co/storage/v1/object/public/photos/spots/')),
  meet_at            timestamptz,
  status             text not null default 'on_way' check (status in ('on_way', 'here')),
  expires_at         timestamptz not null,
  ended_at           timestamptz,
  end_reason         text check (end_reason in ('cleared', 'expired', 'replaced', 'rave_mode_off')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint raver_spots_location_check check (
       (map_kind = 'festival' and pin_x is not null and pin_y is not null and lat is null and lng is null)
    or (map_kind = 'street' and lat is not null and lng is not null and pin_x is null and pin_y is null)
    or (map_kind = 'none' and pin_x is null and pin_y is null and lat is null and lng is null and note is not null)),
  constraint raver_spots_meet_check check (mode <> 'meet' or meet_at is not null),
  constraint raver_spots_end_check check ((ended_at is null) = (end_reason is null))
);
create unique index raver_spots_one_live_idx on public.raver_spots (user_id) where ended_at is null;
create index raver_spots_festival_idx on public.raver_spots (festival_id);
create index raver_spots_expiry_idx on public.raver_spots (expires_at) where ended_at is null;

create trigger raver_spots_content_filter
  before insert or update on public.raver_spots
  for each row execute function public.reject_blocked_terms('note', 'landmark');

create table public.raver_spot_shares (
  spot_id    uuid not null references public.raver_spots(id) on delete cascade,
  crew_id    uuid not null references public.crews(id) on delete cascade,
  message_id uuid references public.huddle_messages(id) on delete set null,
  shared_at  timestamptz not null default now(),
  removed_at timestamptz,
  primary key (spot_id, crew_id)
);
create index raver_spot_shares_crew_idx on public.raver_spot_shares (crew_id) where removed_at is null;

create table public.raver_spot_heading (
  id             uuid primary key default gen_random_uuid(),
  spot_id        uuid not null references public.raver_spots(id) on delete cascade,
  user_id        uuid references auth.users(id) on delete cascade,
  guest_name     text check (guest_name is null or char_length(guest_name) between 1 and 24),
  guest_key_hash text,
  state          text not null check (state in ('heading', 'arrived', 'cancelled')),
  arrived_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint raver_spot_heading_who_check check ((user_id is null) <> (guest_name is null)),
  constraint raver_spot_heading_guest_check check ((guest_name is null) = (guest_key_hash is null))
);
create unique index raver_spot_heading_user_idx on public.raver_spot_heading (spot_id, user_id) where user_id is not null;
create unique index raver_spot_heading_guest_idx on public.raver_spot_heading (spot_id, guest_key_hash) where guest_key_hash is not null;

create trigger raver_spot_heading_content_filter
  before insert or update on public.raver_spot_heading
  for each row execute function public.reject_blocked_terms('guest_name');

create table public.raver_spot_links (
  spot_id    uuid primary key references public.raver_spots(id) on delete cascade,
  token      text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 16),
  created_at timestamptz not null default now()
);

create table public.spot_push_log (
  id         bigint generated always as identity primary key,
  heading_id uuid not null references public.raver_spot_heading(id) on delete cascade,
  kind       text not null check (kind in ('heading', 'arrived')),
  status     text not null check (status in ('sent', 'skipped', 'failed')),
  error      text,
  created_at timestamptz not null default now(),
  unique (heading_id, kind)
);

alter table public.huddle_messages
  add column if not exists spot_id uuid references public.raver_spots(id) on delete set null;
create index if not exists huddle_messages_spot_idx on public.huddle_messages (spot_id) where spot_id is not null;

-- ── Helpers ────────────────────────────────────────────────────────────

-- When a festival's spots must be over: 11:00 local the morning after the last day.
create or replace function public.raver_spot_cap(p_festival_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select ((f.date + greatest(coalesce(f.days, 1), 1))::timestamp + time '11:00')
         at time zone (case when exists (select 1 from pg_timezone_names where name = f.timezone) then f.timezone else 'UTC' end)
  from public.festivals f where f.id = p_festival_id;
$$;
revoke execute on function public.raver_spot_cap(uuid) from public, anon, authenticated;

-- Earliest a spot can be dropped: noon the day before day 1, festival time.
create or replace function public.raver_spot_opens(p_festival_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select ((f.date - 1)::timestamp + time '12:00')
         at time zone (case when exists (select 1 from pg_timezone_names where name = f.timezone) then f.timezone else 'UTC' end)
  from public.festivals f where f.id = p_festival_id;
$$;
revoke execute on function public.raver_spot_opens(uuid) from public, anon, authenticated;

-- Is p_user a current member of p_crew (through a claimed raver)?
create or replace function public.raver_spot_user_in_crew(p_user uuid, p_crew uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.crew_members cm
    join public.ravers r on r.id = cm.raver_id
    join public.crews c on c.id = cm.crew_id and c.deleted_at is null
    where cm.crew_id = p_crew and cm.deleted_at is null
      and r.claimed_by = p_user and r.deleted_at is null and r.merged_into is null);
$$;
revoke execute on function public.raver_spot_user_in_crew(uuid, uuid) from public, anon, authenticated;

-- Can the signed-in user read this spot? Owner always; otherwise an active
-- share in a crew both people are still in, and no block either way.
create or replace function public.can_view_raver_spot(p_spot_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_owner uuid;
begin
  if v_uid is null then return false; end if;
  select s.user_id into v_owner from public.raver_spots s where s.id = p_spot_id;
  if v_owner is null then return false; end if;
  if v_owner = v_uid then return true; end if;
  if exists (select 1 from public.user_blocks b
             where (b.blocker_id = v_owner and b.blocked_id = v_uid) or (b.blocker_id = v_uid and b.blocked_id = v_owner)) then
    return false;
  end if;
  return exists (
    select 1 from public.raver_spot_shares sh
    where sh.spot_id = p_spot_id and sh.removed_at is null
      and public.raver_spot_user_in_crew(v_uid, sh.crew_id)
      and public.raver_spot_user_in_crew(v_owner, sh.crew_id));
end;
$$;
revoke execute on function public.can_view_raver_spot(uuid) from public, anon;
grant execute on function public.can_view_raver_spot(uuid) to authenticated;

-- ── RLS + grants ───────────────────────────────────────────────────────
-- Reads only; every write goes through the RPCs below.

alter table public.raver_spots enable row level security;
create policy raver_spots_select on public.raver_spots
  for select to authenticated using (user_id = auth.uid() or public.can_view_raver_spot(id));

alter table public.raver_spot_shares enable row level security;
create policy raver_spot_shares_select on public.raver_spot_shares
  for select to authenticated using (
    exists (select 1 from public.raver_spots s where s.id = spot_id and s.user_id = auth.uid())
    or public.user_is_claimed_member_of_crew(crew_id));

alter table public.raver_spot_heading enable row level security;
create policy raver_spot_heading_select on public.raver_spot_heading
  for select to authenticated using (public.can_view_raver_spot(spot_id));

alter table public.raver_spot_links enable row level security;
alter table public.spot_push_log enable row level security;
-- No policies on links / push log: owner reads the token via my_spot_link(),
-- send-spot-push (service role) writes the log.

grant select on public.raver_spots, public.raver_spot_shares, public.raver_spot_heading to authenticated;
grant select, insert, update, delete on public.raver_spots, public.raver_spot_shares, public.raver_spot_heading,
  public.raver_spot_links, public.spot_push_log to service_role;
revoke all on public.raver_spots, public.raver_spot_shares, public.raver_spot_heading,
  public.raver_spot_links, public.spot_push_log from anon;
revoke insert, update, delete, truncate, references, trigger on public.raver_spots, public.raver_spot_shares,
  public.raver_spot_heading from authenticated;
revoke all on public.raver_spot_links, public.spot_push_log from authenticated;

-- ── Owner RPCs ─────────────────────────────────────────────────────────

-- Drop a new spot or move the live one, and set which crews see it.
-- Same festival: updates in place (remembers the previous position when it moves).
-- Different festival: ends the old spot ('replaced') and starts a new one.
-- Each newly ticked crew gets one card in its festival Huddle room.
create or replace function public.upsert_my_spot(
  p_festival_id        uuid,
  p_mode               text,
  p_map_kind           text,
  p_pin_x              numeric default null,
  p_pin_y              numeric default null,
  p_lat                double precision default null,
  p_lng                double precision default null,
  p_accuracy_m         integer default null,
  p_note               text default null,
  p_landmark           text default null,
  p_landmark_photo_url text default null,
  p_meet_at            timestamptz default null,
  p_here_minutes       integer default 60,
  p_crew_ids           uuid[] default '{}'
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid      uuid := auth.uid();
  v_fest     public.festivals%rowtype;
  v_cap      timestamptz;
  v_note     text := nullif(btrim(coalesce(p_note, '')), '');
  v_landmark text := nullif(btrim(coalesce(p_landmark, '')), '');
  v_photo    text := nullif(btrim(coalesce(p_landmark_photo_url, '')), '');
  v_crews    uuid[];
  v_expires  timestamptz;
  v_old      public.raver_spots%rowtype;
  v_spot     uuid;
  v_moved    boolean;
  v_crew     uuid;
  v_room     uuid;
  v_msg      uuid;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  if public.user_is_restricted(v_uid, 'restrict_huddle') then raise exception 'restricted'; end if;
  if p_mode not in ('meet', 'here') then raise exception 'bad_mode'; end if;
  if p_map_kind not in ('festival', 'street', 'none') then raise exception 'bad_map_kind'; end if;
  if v_note is not null and char_length(v_note) > 120 then raise exception 'note_too_long'; end if;
  if v_landmark is not null and char_length(v_landmark) > 80 then raise exception 'landmark_too_long'; end if;
  if v_photo is not null and not starts_with(v_photo,
       'https://tvpgopciioqbqmjjjigh.supabase.co/storage/v1/object/public/photos/spots/' || v_uid::text || '_') then
    raise exception 'bad_photo';
  end if;
  if p_map_kind = 'none' and v_note is null then raise exception 'need_pin_or_note'; end if;

  select * into v_fest from public.festivals f
  where f.id = p_festival_id and f.deleted_at is null and f.cancelled_at is null;
  if not found then raise exception 'rave_not_found'; end if;
  v_cap := public.raver_spot_cap(p_festival_id);
  if now() < public.raver_spot_opens(p_festival_id) or now() >= v_cap then raise exception 'rave_not_live'; end if;

  if p_mode = 'meet' then
    if p_meet_at is null then raise exception 'need_meet_time'; end if;
    if p_meet_at < now() - interval '30 minutes' or p_meet_at >= v_cap then raise exception 'bad_meet_time'; end if;
    v_expires := least(p_meet_at + interval '1 hour', v_cap);
  else
    if p_here_minutes is null or p_here_minutes < 15 or p_here_minutes > 240 then raise exception 'bad_duration'; end if;
    v_expires := least(now() + make_interval(mins => p_here_minutes), v_cap);
  end if;

  v_crews := coalesce((select array_agg(distinct x) from unnest(coalesce(p_crew_ids, '{}')) x where x is not null), '{}');
  if cardinality(v_crews) > 25 then raise exception 'too_many_crews'; end if;
  foreach v_crew in array v_crews loop
    if not public.raver_spot_user_in_crew(v_uid, v_crew) then raise exception 'not_crew_member'; end if;
  end loop;

  select * into v_old from public.raver_spots s where s.user_id = v_uid and s.ended_at is null for update;
  if found and v_old.festival_id <> p_festival_id then
    update public.raver_spots set ended_at = now(), end_reason = 'replaced', updated_at = now() where id = v_old.id;
    v_old := null;
  end if;

  if v_old.id is not null then
    v_moved := (p_map_kind = 'festival' and (v_old.pin_x is distinct from p_pin_x or v_old.pin_y is distinct from p_pin_y))
            or (p_map_kind = 'street' and (v_old.lat is distinct from p_lat or v_old.lng is distinct from p_lng));
    update public.raver_spots set
      mode = p_mode, map_kind = p_map_kind,
      pin_x = case when p_map_kind = 'festival' then p_pin_x end,
      pin_y = case when p_map_kind = 'festival' then p_pin_y end,
      lat = case when p_map_kind = 'street' then p_lat end,
      lng = case when p_map_kind = 'street' then p_lng end,
      accuracy_m = case when p_map_kind = 'street' then p_accuracy_m end,
      prev_pin_x = case when v_moved then v_old.pin_x else prev_pin_x end,
      prev_pin_y = case when v_moved then v_old.pin_y else prev_pin_y end,
      prev_lat = case when v_moved then v_old.lat else prev_lat end,
      prev_lng = case when v_moved then v_old.lng else prev_lng end,
      moved_at = case when v_moved then now() else moved_at end,
      note = v_note, landmark = v_landmark, landmark_photo_url = v_photo,
      meet_at = case when p_mode = 'meet' then p_meet_at end,
      status = case when p_mode <> v_old.mode then (case when p_mode = 'here' then 'here' else 'on_way' end) else status end,
      expires_at = v_expires, updated_at = now()
    where id = v_old.id;
    v_spot := v_old.id;
  else
    insert into public.raver_spots (user_id, festival_id, mode, map_kind, pin_x, pin_y, lat, lng, accuracy_m,
                                    note, landmark, landmark_photo_url, meet_at, status, expires_at)
    values (v_uid, p_festival_id, p_mode, p_map_kind,
            case when p_map_kind = 'festival' then p_pin_x end,
            case when p_map_kind = 'festival' then p_pin_y end,
            case when p_map_kind = 'street' then p_lat end,
            case when p_map_kind = 'street' then p_lng end,
            case when p_map_kind = 'street' then p_accuracy_m end,
            v_note, v_landmark, v_photo,
            case when p_mode = 'meet' then p_meet_at end,
            case when p_mode = 'here' then 'here' else 'on_way' end,
            v_expires)
    returning id into v_spot;
    insert into public.raver_spot_links (spot_id) values (v_spot);
  end if;

  -- Unticked crews lose access; their card shows "Spot ended".
  update public.raver_spot_shares set removed_at = now()
  where spot_id = v_spot and removed_at is null and not (crew_id = any (v_crews));

  -- Newly ticked crews (or re-ticked ones) get a fresh card.
  foreach v_crew in array v_crews loop
    continue when exists (select 1 from public.raver_spot_shares sh
                          where sh.spot_id = v_spot and sh.crew_id = v_crew and sh.removed_at is null);

    insert into public.huddle_rooms (crew_id, room_key, kind, name, festival_id, created_by)
    values (v_crew, 'festival:' || p_festival_id::text, 'festival', v_fest.name || ' Huddle', p_festival_id, v_uid)
    on conflict (crew_id, room_key) do nothing;
    select hr.id into v_room from public.huddle_rooms hr
    where hr.crew_id = v_crew and hr.room_key = 'festival:' || p_festival_id::text;

    insert into public.huddle_messages (room_id, crew_id, sender_id, kind, body, meetup_at, spot_id)
    values (v_room, v_crew, v_uid, 'meetup', coalesce(v_note, 'Shared a spot'),
            case when p_mode = 'meet' then p_meet_at end, v_spot)
    returning id into v_msg;

    insert into public.raver_spot_shares (spot_id, crew_id, message_id)
    values (v_spot, v_crew, v_msg)
    on conflict (spot_id, crew_id) do update set removed_at = null, shared_at = now(), message_id = excluded.message_id;
  end loop;

  return v_spot;
end;
$$;
revoke execute on function public.upsert_my_spot(uuid, text, text, numeric, numeric, double precision, double precision,
  integer, text, text, text, timestamptz, integer, uuid[]) from public, anon;
grant execute on function public.upsert_my_spot(uuid, text, text, numeric, numeric, double precision, double precision,
  integer, text, text, text, timestamptz, integer, uuid[]) to authenticated;

-- "+1 hour": keeps the live spot up longer, never past the festival's end.
create or replace function public.extend_my_spot(p_minutes integer default 60)
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_new timestamptz;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  if p_minutes is null or p_minutes < 15 or p_minutes > 240 then raise exception 'bad_duration'; end if;
  update public.raver_spots s
  set expires_at = least(s.expires_at + make_interval(mins => p_minutes), public.raver_spot_cap(s.festival_id)),
      updated_at = now()
  where s.user_id = v_uid and s.ended_at is null and s.expires_at > now()
  returning s.expires_at into v_new;
  if v_new is null then raise exception 'no_live_spot'; end if;
  return v_new;
end;
$$;
revoke execute on function public.extend_my_spot(integer) from public, anon;
grant execute on function public.extend_my_spot(integer) to authenticated;

create or replace function public.set_my_spot_status(p_status text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if p_status not in ('on_way', 'here') then raise exception 'bad_status'; end if;
  update public.raver_spots set status = p_status, updated_at = now()
  where user_id = auth.uid() and ended_at is null and expires_at > now();
  if not found then raise exception 'no_live_spot'; end if;
end;
$$;
revoke execute on function public.set_my_spot_status(text) from public, anon;
grant execute on function public.set_my_spot_status(text) to authenticated;

-- Clear (or Rave mode turned off). No-op when there is no live spot.
create or replace function public.end_my_spot(p_reason text default 'cleared')
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if p_reason not in ('cleared', 'rave_mode_off') then raise exception 'bad_reason'; end if;
  update public.raver_spots set ended_at = now(), end_reason = p_reason, updated_at = now()
  where user_id = auth.uid() and ended_at is null;
end;
$$;
revoke execute on function public.end_my_spot(text) from public, anon;
grant execute on function public.end_my_spot(text) to authenticated;

-- Token for myravefam.com/s/<token>, for the owner's live spot only.
create or replace function public.my_spot_link()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object('token', l.token, 'spot_id', s.id, 'expires_at', s.expires_at)
  from public.raver_spots s
  join public.raver_spot_links l on l.spot_id = s.id
  where s.user_id = auth.uid() and s.ended_at is null and s.expires_at > now();
$$;
revoke execute on function public.my_spot_link() from public, anon;
grant execute on function public.my_spot_link() to authenticated;

-- ── Crewmate RPC ───────────────────────────────────────────────────────

-- "Heading to you" / "I made it" / cancel, on a live spot you can see.
create or replace function public.set_spot_heading(p_spot_id uuid, p_state text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  if p_state not in ('heading', 'arrived', 'cancelled') then raise exception 'bad_state'; end if;
  if not public.can_view_raver_spot(p_spot_id) then raise exception 'spot_not_found'; end if;
  if exists (select 1 from public.raver_spots s where s.id = p_spot_id and s.user_id = v_uid) then
    raise exception 'own_spot';
  end if;
  if not exists (select 1 from public.raver_spots s where s.id = p_spot_id and s.ended_at is null and s.expires_at > now()) then
    raise exception 'spot_ended';
  end if;

  insert into public.raver_spot_heading (spot_id, user_id, state, arrived_at)
  values (p_spot_id, v_uid, p_state, case when p_state = 'arrived' then now() end)
  on conflict (spot_id, user_id) where user_id is not null do update
    set state = excluded.state,
        arrived_at = case when excluded.state = 'arrived' then now() else raver_spot_heading.arrived_at end,
        updated_at = now();
end;
$$;
revoke execute on function public.set_spot_heading(uuid, text) from public, anon;
grant execute on function public.set_spot_heading(uuid, text) to authenticated;

-- ── Public (live link) RPCs ────────────────────────────────────────────

-- What myravefam.com/s/<token> shows. No account needed.
-- status: live | ended | not_found. Ended spots return names only, never a location.
create or replace function public.get_shared_spot(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  s      public.raver_spots%rowtype;
  f      public.festivals%rowtype;
  v_name text;
  v_av   text;
  v_grad text;
begin
  if p_token is null or char_length(p_token) > 32 then return jsonb_build_object('status', 'not_found'); end if;
  select sp.* into s from public.raver_spot_links l join public.raver_spots sp on sp.id = l.spot_id where l.token = p_token;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  select * into f from public.festivals where id = s.festival_id;
  v_name := public.rave_check_first_name(s.user_id);
  if s.ended_at is not null or s.expires_at <= now() then
    return jsonb_build_object('status', 'ended', 'owner_name', v_name, 'festival_name', f.name);
  end if;
  select r.avatar_url, r.gradient into v_av, v_grad from public.ravers r
  where r.claimed_by = s.user_id and r.merged_into is null and r.deleted_at is null
  order by r.is_you desc nulls last limit 1;
  return jsonb_build_object(
    'status', 'live',
    'owner_name', v_name, 'owner_avatar_url', v_av, 'owner_gradient', v_grad,
    'festival_name', f.name, 'festival_location', f.location, 'festival_map_url', f.map_url,
    'festival_lat', f.lat, 'festival_lng', f.lng,
    'mode', s.mode, 'map_kind', s.map_kind, 'status_ring', s.status,
    'pin_x', s.pin_x, 'pin_y', s.pin_y, 'lat', s.lat, 'lng', s.lng, 'accuracy_m', s.accuracy_m,
    'prev_pin_x', s.prev_pin_x, 'prev_pin_y', s.prev_pin_y, 'prev_lat', s.prev_lat, 'prev_lng', s.prev_lng,
    'moved_at', s.moved_at, 'updated_at', s.updated_at,
    'note', s.note, 'landmark', s.landmark, 'landmark_photo_url', s.landmark_photo_url,
    'meet_at', s.meet_at, 'expires_at', s.expires_at);
end;
$$;
revoke execute on function public.get_shared_spot(text) from public;
grant execute on function public.get_shared_spot(text) to anon, authenticated;

-- Guest "Heading there" from the live link. The guest keeps the returned key
-- (in their browser) to cancel or re-send. Up to 20 guests per spot.
create or replace function public.guest_set_heading(p_token text, p_name text, p_guest_key uuid default null, p_state text default 'heading')
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_spot uuid;
  v_key  uuid := coalesce(p_guest_key, gen_random_uuid());
  v_hash text;
  v_name text := btrim(regexp_replace(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]<>]', '', 'g'), '\s+', ' ', 'g'));
begin
  if p_state not in ('heading', 'cancelled') then raise exception 'bad_state'; end if;
  if p_token is null or char_length(p_token) > 32 then raise exception 'spot_not_found'; end if;
  select s.id into v_spot from public.raver_spot_links l join public.raver_spots s on s.id = l.spot_id
  where l.token = p_token and s.ended_at is null and s.expires_at > now();
  if v_spot is null then raise exception 'spot_ended'; end if;
  v_hash := encode(sha256(convert_to(v_key::text, 'UTF8')), 'hex');

  if p_state = 'cancelled' then
    update public.raver_spot_heading set state = 'cancelled', updated_at = now()
    where spot_id = v_spot and guest_key_hash = v_hash;
    return v_key;
  end if;

  if char_length(v_name) < 1 or char_length(v_name) > 24 then raise exception 'bad_name'; end if;
  update public.raver_spot_heading set state = 'heading', guest_name = v_name, updated_at = now()
  where spot_id = v_spot and guest_key_hash = v_hash;
  if not found then
    if (select count(*) from public.raver_spot_heading h where h.spot_id = v_spot and h.guest_key_hash is not null) >= 20 then
      raise exception 'too_many_guests';
    end if;
    insert into public.raver_spot_heading (spot_id, guest_name, guest_key_hash, state)
    values (v_spot, v_name, v_hash, 'heading');
  end if;
  return v_key;
end;
$$;
revoke execute on function public.guest_set_heading(text, text, uuid, text) from public;
grant execute on function public.guest_set_heading(text, text, uuid, text) to anon, authenticated;

-- ── Push ───────────────────────────────────────────────────────────────

create or replace function public.notify_spot_heading_push()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if NEW.state not in ('heading', 'arrived') then return NEW; end if;
  if TG_OP = 'UPDATE' and OLD.state = NEW.state then return NEW; end if;
  perform net.http_post(
    url := 'https://tvpgopciioqbqmjjjigh.supabase.co/functions/v1/send-spot-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
    ),
    body := jsonb_build_object('heading_id', NEW.id, 'kind', NEW.state)
  );
  return NEW;
end;
$$;
revoke execute on function public.notify_spot_heading_push() from public, anon, authenticated;

create trigger raver_spot_heading_notify_push
  after insert or update of state on public.raver_spot_heading
  for each row execute function public.notify_spot_heading_push();

-- ── Expiry ─────────────────────────────────────────────────────────────

create or replace function public.expire_raver_spots()
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  n integer;
begin
  update public.raver_spots set ended_at = now(), end_reason = 'expired', updated_at = now()
  where ended_at is null and expires_at <= now();
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.expire_raver_spots() from public, anon, authenticated;

select cron.schedule('expire-raver-spots', '*/5 * * * *', 'select public.expire_raver_spots();');

-- ── Landmark photos: photos/spots/<uid>_<uuid>.jpg ─────────────────────
-- Same function as before, plus the 'spots' branch.
create or replace function public.storage_can_write_photo(p_name text)
returns boolean
language plpgsql
stable security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_uid  uuid := auth.uid();
  v_seg  text := split_part(p_name, '/', 1);
  v_file text := split_part(p_name, '/', 2);
  v_id   uuid;
  m      text[];
begin
  if v_uid is null then
    return false;
  end if;
  if public.is_moderator(v_uid) then
    return true;
  end if;

  if v_seg = 'profiles' then
    v_id := public.storage_path_uuid(regexp_replace(v_file, '\.jpg$', ''));
    return v_id is not null and p_name = 'profiles/' || v_file and public.storage_owns_raver(v_id);

  elsif v_seg = 'crews' then
    v_id := public.storage_path_uuid(regexp_replace(v_file, '\.jpg$', ''));
    return v_id is not null and p_name = 'crews/' || v_file
       and exists (select 1 from crews where id = v_id and leader_id = v_uid);

  elsif v_seg = 'our-photos' then
    m := regexp_match(v_file, '^([0-9a-f-]{36})_([0-9a-f-]{36})_([0-9a-f-]{36})\.jpg$');
    return m is not null and p_name = 'our-photos/' || v_file
       and public.storage_path_uuid(m[3]) = v_uid
       and (public.storage_owns_raver(public.storage_path_uuid(m[1]))
            or public.storage_owns_raver(public.storage_path_uuid(m[2])));

  elsif v_seg = 'vendors' then
    v_id := public.storage_path_uuid(v_file);
    return v_id is not null
       and exists (select 1 from vendors where id = v_id and created_by = v_uid);

  elsif v_seg = 'spots' then
    m := regexp_match(v_file, '^([0-9a-f-]{36})_([0-9a-f-]{36})\.jpg$');
    return m is not null and p_name = 'spots/' || v_file
       and public.storage_path_uuid(m[1]) = v_uid;
  end if;

  return false;
end;
$function$;

-- ── Realtime ───────────────────────────────────────────────────────────

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'raver_spots') then
    alter publication supabase_realtime add table public.raver_spots;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'raver_spot_shares') then
    alter publication supabase_realtime add table public.raver_spot_shares;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'raver_spot_heading') then
    alter publication supabase_realtime add table public.raver_spot_heading;
  end if;
end $$;
