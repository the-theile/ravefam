-- RAVE WIRE: RSVP items show once per rave.
--
-- wire_on_rsvp writes one item per crew ('rsvp:<crew>:<fest>'), titled with
-- the crew ("7 in <crew> are going to X"), so 20261205000000's same-title
-- collapse didn't merge them. wire_feed now groups RSVP items by festival and
-- keeps the one with the most ravers going (then newest, then id for a
-- stable pick). Other kinds still collapse on identical title.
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
    select distinct on (w.kind, g.k, w.festival_id, w.artist_id) w.*
    from public.wire_items w
    cross join lateral (
      select w.dedupe_key like 'rsvp:%' as rsvp,
             case when w.dedupe_key like 'rsvp:%' then 'rsvp' else w.title end as k
    ) g
    where auth.uid() is not null
      and public.wire_item_visible(w.id)
    order by w.kind, g.k, w.festival_id, w.artist_id,
             case when g.rsvp then coalesce((w.meta->>'going')::int, 0) else 0 end desc,
             w.updated_at desc, w.id
  ) d
  left join public.wire_seen s on s.item_id = d.id and s.user_id = auth.uid()
  order by (d.crew_id is not null) desc, d.updated_at desc
  limit least(greatest(coalesce(p_limit, 60), 1), 200);
$function$;
