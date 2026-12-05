-- RAVE WIRE: stop the same item showing more than once in the ticker.
--
-- 1. wire_on_rsvp writes one item per crew ('rsvp:<crew>:<fest>'), so a raver
--    who shares several crews with you showed up once per crew with the same
--    title. wire_feed now collapses items with the same kind, title, festival
--    and artist into one (newest first, then id so the pick is stable and
--    reactions stay on the same row).
-- 2. wire_refresh_pulse keys pulse items by day but keeps them for 36 hours,
--    so yesterday's and today's pulse overlapped for 12 hours. Writing today's
--    pulse now ends the older one of the same stat.
--
-- create or replace keeps the existing grants (anon revoked in 20261124000000).

create or replace function public.wire_feed(p_limit integer default 60)
returns table(id uuid, kind text, crew_id uuid, festival_id uuid, artist_id bigint, title text, body text,
              link_url text, link_preview jsonb, deep_link jsonb, cta_label text, meta jsonb, app_version text,
              pinned_until timestamptz, created_at timestamptz, updated_at timestamptz, reactions jsonb,
              my_reactions text[], seen boolean, dismissed boolean)
language sql
stable security definer
set search_path to 'public', 'pg_temp'
as $function$
  select d.id, d.kind, d.crew_id, d.festival_id, d.artist_id,
         d.title, d.body, d.link_url, d.link_preview, d.deep_link,
         d.cta_label, d.meta, d.app_version,
         case when d.pinned_until > now() then d.pinned_until end,
         d.created_at, d.updated_at,
         coalesce((select jsonb_object_agg(r.emoji, r.n)
                   from (select emoji, count(*) n from public.wire_reactions
                         where item_id = d.id group by emoji) r), '{}'::jsonb),
         coalesce((select array_agg(emoji order by emoji) from public.wire_reactions
                   where item_id = d.id and user_id = auth.uid()), '{}'::text[]),
         s.item_id is not null,
         s.dismissed_at is not null
  from (
    select distinct on (w.kind, w.title, w.festival_id, w.artist_id) w.*
    from public.wire_items w
    where auth.uid() is not null
      and public.wire_item_visible(w.id)
    order by w.kind, w.title, w.festival_id, w.artist_id, w.updated_at desc, w.id
  ) d
  left join public.wire_seen s on s.item_id = d.id and s.user_id = auth.uid()
  order by (d.crew_id is not null) desc, d.updated_at desc
  limit least(greatest(coalesce(p_limit, 60), 1), 200);
$function$;

create or replace function public.wire_refresh_pulse()
returns integer
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_made integer := 0;
  v_rows integer;
begin
  -- Most-eyed upcoming rave: distinct ravers going or interested.
  insert into public.wire_items (kind, festival_id, title, body, deep_link, cta_label, meta,
                                 dedupe_key, expires_at)
  select 'pulse', t.id,
         public.wire_clip(t.n || ' ravers are eyeing ' || t.name, 90),
         'Going or interested on RaveFAM right now.',
         jsonb_build_object('festival_id', t.id), 'Open rave',
         jsonb_build_object('stat', 'eyeing', 'n', t.n),
         'pulse:eyeing:' || current_date, now() + interval '36 hours'
  from (
    select f.id, f.name, count(distinct x.raver_id)::int as n
    from public.festivals f
    join (select raver_id, festival_id from public.raver_festivals
          union select raver_id, festival_id from public.raver_festival_interest) x on x.festival_id = f.id
    join public.ravers r on r.id = x.raver_id and r.deleted_at is null
    where f.deleted_at is null and f.cancelled_at is null
      and f.date between current_date and current_date + 120
    group by f.id, f.name
    order by n desc, f.date
    limit 1
  ) t
  where t.n >= 5
  on conflict (dedupe_key) do update set
    festival_id = excluded.festival_id, title = excluded.title, meta = excluded.meta,
    deep_link = excluded.deep_link, updated_at = now();
  get diagnostics v_rows = row_count; v_made := v_made + v_rows;
  if v_rows > 0 then
    update public.wire_items set expires_at = now(), updated_at = now()
    where kind = 'pulse' and dedupe_key like 'pulse:eyeing:%'
      and dedupe_key <> 'pulse:eyeing:' || current_date and expires_at > now();
  end if;

  -- Most-favorited artist over the last 7 days.
  insert into public.wire_items (kind, artist_id, title, body, meta, dedupe_key, expires_at)
  select 'pulse', t.artist_id,
         public.wire_clip('Most-favorited this week: ' || t.name, 90),
         t.n || ' ravers added them to their favorites this week.',
         jsonb_build_object('stat', 'favorited', 'n', t.n),
         'pulse:fav:' || current_date, now() + interval '36 hours'
  from (
    select fa.artist_id, a.name, count(distinct fa.raver_id)::int as n
    from public.raver_favorite_artists fa
    join public.artists a on a.id = fa.artist_id
    where fa.created_at > now() - interval '7 days'
    group by fa.artist_id, a.name
    order by n desc, a.name
    limit 1
  ) t
  where t.n >= 5
  on conflict (dedupe_key) do update set
    artist_id = excluded.artist_id, title = excluded.title, body = excluded.body,
    meta = excluded.meta, updated_at = now();
  get diagnostics v_rows = row_count; v_made := v_made + v_rows;
  if v_rows > 0 then
    update public.wire_items set expires_at = now(), updated_at = now()
    where kind = 'pulse' and dedupe_key like 'pulse:fav:%'
      and dedupe_key <> 'pulse:fav:' || current_date and expires_at > now();
  end if;

  return v_made;
end;
$function$;

-- End the overlapping pulse items that are live right now (keep each stat's newest).
update public.wire_items w set expires_at = now(), updated_at = now()
where w.kind = 'pulse' and w.expires_at > now()
  and exists (select 1 from public.wire_items n
              where n.kind = 'pulse' and n.expires_at > now()
                and split_part(n.dedupe_key, ':', 2) = split_part(w.dedupe_key, ':', 2)
                and n.created_at > w.created_at);
