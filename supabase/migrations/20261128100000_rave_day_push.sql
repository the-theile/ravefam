-- Rave day push: "It's <festival> day. Turn on Rave mode so your FAM can find you."
--
--   rave_day_push_log        one row per (user, festival): the push goes out once per festival
--   queue_rave_day_pushes()  pg_cron, every 5 minutes: finds who is due, logs them as queued,
--                            and wakes send-spot-push with the batch
--
-- Who: signed-in ravers RSVPd Going (raver_festivals) to a festival happening today.
-- Interested RSVPs get the rave card prompt only, no push.
-- Skipped when Rave mode is already on (auth user metadata guidance.rave_mode.until),
-- or email_preferences.spot_push_opt_in is false (one switch for all Rave day pushes:
-- this one plus Heading to you / I made it).
--
-- When ("gates-open"): festivals have no doors time, so per user and per festival day:
--   1 hour before their first lineup pick that day (set_reminders, kind 'pick'),
--   or noon festival time when they have no picks synced for that day.
-- A festival "day" runs 06:00 to 06:00 local, so a 1 AM set counts as the night before.
-- Due from that moment until 11:00 the morning after the last day (raver_spot_cap),
-- so someone who RSVPs mid-festival still gets it once.
--
-- Non-destructive: safe for apply_migration.

create table public.rave_day_push_log (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  festival_id uuid not null references public.festivals(id) on delete cascade,
  due_at      timestamptz not null,
  status      text not null default 'queued' check (status in ('queued', 'sent', 'skipped', 'failed')),
  error       text,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz,
  unique (user_id, festival_id)
);
alter table public.rave_day_push_log enable row level security;
-- No policies: only queue_rave_day_pushes() and send-spot-push (service role) touch it.
grant select, insert, update, delete on public.rave_day_push_log to service_role;
revoke all on public.rave_day_push_log from anon, authenticated;

create or replace function public.queue_rave_day_pushes()
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_ids   bigint[];
  v_chunk bigint[];
  v_n     integer := 0;
  i       integer;
begin
  with live as (
    select f.id, f.date, greatest(coalesce(f.days, 1), 1) as days,
           (case when exists (select 1 from pg_timezone_names where name = f.timezone) then f.timezone else 'UTC' end) as tz
    from public.festivals f
    where f.deleted_at is null and f.cancelled_at is null
      and f.date <= current_date + 1
      and f.date + greatest(coalesce(f.days, 1), 1) >= current_date - 1
  ),
  today as (
    -- The festival day it is right now, 06:00 to 06:00 local.
    select l.*, ((now() at time zone l.tz) - interval '6 hours')::date as d
    from live l
  ),
  going as (
    select distinct r.claimed_by as user_id, t.id as festival_id, t.d, t.tz
    from today t
    join public.raver_festivals rf on rf.festival_id = t.id
    join public.ravers r on r.id = rf.raver_id
    where t.d between t.date and t.date + t.days - 1
      and r.claimed_by is not null and r.deleted_at is null and r.merged_into is null
  ),
  due as (
    select g.user_id, g.festival_id,
           coalesce(
             (select min(sr.start_at) from public.set_reminders sr
              where sr.user_id = g.user_id and sr.festival_id = g.festival_id and sr.kind = 'pick'
                and sr.start_at >= ((g.d::timestamp + time '06:00') at time zone g.tz)
                and sr.start_at <  (((g.d + 1)::timestamp + time '06:00') at time zone g.tz)) - interval '1 hour',
             (g.d::timestamp + time '12:00') at time zone g.tz
           ) as due_at
    from going g
  ),
  ins as (
    insert into public.rave_day_push_log (user_id, festival_id, due_at)
    select du.user_id, du.festival_id, du.due_at
    from due du
    join auth.users u on u.id = du.user_id
    where du.due_at <= now()
      and now() < public.raver_spot_cap(du.festival_id)
      and not exists (select 1 from public.rave_day_push_log pl where pl.user_id = du.user_id and pl.festival_id = du.festival_id)
      and not exists (select 1 from public.email_preferences ep where ep.user_id = du.user_id and ep.spot_push_opt_in = false)
      and coalesce((u.raw_user_meta_data #>> '{guidance,rave_mode,until}')::numeric, 0) <= extract(epoch from now()) * 1000
    on conflict (user_id, festival_id) do nothing
    returning id
  )
  select array_agg(id) into v_ids from ins;

  if v_ids is null then return 0; end if;
  v_n := cardinality(v_ids);

  -- Batches of 200 per call.
  i := 1;
  while i <= v_n loop
    v_chunk := v_ids[i : least(i + 199, v_n)];
    perform net.http_post(
      url := 'https://tvpgopciioqbqmjjjigh.supabase.co/functions/v1/send-spot-push',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
      ),
      body := jsonb_build_object('kind', 'rave_day', 'log_ids', to_jsonb(v_chunk))
    );
    i := i + 200;
  end loop;
  return v_n;
end;
$$;
revoke execute on function public.queue_rave_day_pushes() from public, anon, authenticated;

select cron.schedule('queue-rave-day-pushes', '*/5 * * * *', 'select public.queue_rave_day_pushes();');

-- Paused until the app ships the Rave mode screen (the push opens it). Turn on with:
--   select cron.alter_job(jobid, active := true) from cron.job where jobname = 'queue-rave-day-pushes';
-- (Applied Nov 28 2026 via execute_sql, right after this migration.)
select cron.alter_job(jobid, active := false) from cron.job where jobname = 'queue-rave-day-pushes';
