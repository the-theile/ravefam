-- Offline set alerts (iOS app), part 1 of 2.
--
-- The iOS app keeps its own copy of each "On deck" set reminder as a local
-- notification (@capacitor/local-notifications, native-set-alerts.js), so it
-- fires 15 min before the set with no signal. The phone tells the server which
-- reminders it holds (ack_local_set_reminders, part 2), and send-set-reminders
-- skips APNs to that phone for those sets so nobody gets the alert twice.
--
--   set_reminder_device_acks   reminder × device token the phone has scheduled
--   get_my_set_reminders()     members: their own upcoming pending reminders
--
-- Part 2 (20261212000100_ack_local_set_reminders.sql) deletes inside a
-- function body, so per CLAUDE.md it's pasted into the dashboard SQL editor.
-- This file is non-destructive and can go through apply_migration.
--
-- Safe before the new App Store build: with no acks, send-set-reminders sends
-- exactly as before.

create table if not exists public.set_reminder_device_acks (
  reminder_id bigint      not null references public.set_reminders(id) on delete cascade,
  token       text        not null references public.device_push_tokens(token) on delete cascade,
  acked_at    timestamptz not null default now(),
  primary key (reminder_id, token)
);

create index if not exists set_reminder_device_acks_token_idx on public.set_reminder_device_acks (token);

alter table public.set_reminder_device_acks enable row level security;
-- No policies: written by ack_local_set_reminders() and read by
-- send-set-reminders (service role) only.
revoke all on public.set_reminder_device_acks from anon, authenticated;
grant select, insert, update, delete on public.set_reminder_device_acks to service_role;

-- The phone's list to mirror: pending reminders for sets that haven't started,
-- for festivals the member still has 🔔 on for. Same columns the push uses
-- (claim_set_reminders), so the local alert reads the same.
create or replace function public.get_my_set_reminders()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id, 'name', x.name, 'stage', x.stage, 'start_at', x.start_at, 'kind', x.kind,
    'slug', x.slug, 'festival', x.festival, 'tz', x.tz
  ) order by x.start_at, x.id), '[]'::jsonb)
  from (
    select r.id, r.name, r.stage, r.start_at, r.kind, f.slug, f.name as festival, f.timezone as tz
    from public.set_reminders r
    join public.festivals f on f.id = r.festival_id
    where r.user_id = auth.uid()
      and r.status = 'pending'
      and r.start_at > now()
      and exists (select 1 from public.set_reminder_optins o where o.user_id = r.user_id and o.festival_id = r.festival_id)
    order by r.start_at, r.id
    limit 150
  ) x;
$$;

revoke all on function public.get_my_set_reminders() from public, anon;
grant execute on function public.get_my_set_reminders() to authenticated;
