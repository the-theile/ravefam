-- Points notifications said "+5 Unity points" with no hint of what it was
-- for or where. The bell resolves a reason from data.event_type, but it
-- couldn't say *which* rave or crew, because the row only kept track, amount
-- and event_type. Now the trigger also copies the point event's source_id
-- (festival / crew id for most types) and metadata (date, realm, milestone
-- counts) into data, and existing rows are backfilled from point_events.
-- Non-destructive: safe for apply_migration.

create or replace function public.notify_point_event_earned()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_emoji text;
  v_name  text;
begin
  if NEW.user_id is null or coalesce(NEW.amount, 0) <= 0 or NEW.reversed_event_id is not null then
    return null;
  end if;
  -- Keep in sync with PLUR_TRACK_META in app.html.
  select t.emoji, t.label into v_emoji, v_name
    from (values ('peace', '☮️', 'Peace'), ('love', '💗', 'Love'),
                 ('unity', '✊', 'Unity'), ('respect', '🙏', 'Respect')) as t(track, emoji, label)
   where t.track = NEW.track;
  if v_emoji is null then
    return null;
  end if;
  insert into public.notifications (user_id, crew_id, message, type, data, point_event_id)
  values (
    NEW.user_id, null,
    format('%s +%s %s points', v_emoji, NEW.amount, v_name),
    'points_earned',
    jsonb_strip_nulls(jsonb_build_object(
      'track', NEW.track, 'amount', NEW.amount, 'event_type', NEW.event_type,
      'source_id', NEW.source_id, 'meta', nullif(NEW.metadata, '{}'::jsonb))),
    NEW.id
  )
  on conflict (point_event_id) where point_event_id is not null do nothing;
  return null;
end;
$function$;

revoke execute on function public.notify_point_event_earned() from public, anon, authenticated;

update public.notifications n
   set data = n.data || jsonb_strip_nulls(jsonb_build_object(
         'source_id', e.source_id, 'meta', nullif(e.metadata, '{}'::jsonb)))
  from public.point_events e
 where n.point_event_id = e.id
   and n.type = 'points_earned'
   and not (n.data ? 'source_id' or n.data ? 'meta');
