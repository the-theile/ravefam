-- Crew polls notify the crew.
--
-- Until now a new poll only posted a Huddle activity line (client-side,
-- postCrewActivity), which folds into "N crew updates" — no bell row, no push.
--
--   crew_polls_notify   after insert: one bell row per crewmate (type 'crew_poll')
--                       and a call to send-poll-push for iOS / web push.
--
-- Recipients: claimed, live crew members other than the creator, minus
-- user_blocks in either direction. Crew votes (pick_many, from the Lineup
-- Explorer) only go to crewmates Going/Interested for that rave, since only
-- they can vote. send-poll-push reads its recipient list back from these bell
-- rows, so the two never disagree.
--
-- Push opt-in: email_preferences.poll_push_opt_in, defaults ON like rave checks
-- (no row also counts as on).

alter table public.email_preferences
  add column if not exists poll_push_opt_in boolean not null default true;

create table if not exists public.poll_push_log (
  id         bigint generated always as identity primary key,
  poll_id    uuid not null references public.crew_polls(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  status     text not null check (status in ('sent', 'skipped', 'failed')),
  error      text,
  created_at timestamptz not null default now(),
  unique (poll_id, user_id)
);
alter table public.poll_push_log enable row level security;
-- No policies: only send-poll-push (service role) touches it.
grant select, insert, update, delete on public.poll_push_log to service_role;
revoke all on public.poll_push_log from anon, authenticated;

create or replace function public.notify_crew_poll_created()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_crew_name text;
  v_room uuid;
  v_msg  text;
  v_q    text;
begin
  select c.name into v_crew_name from public.crews c where c.id = NEW.crew_id and c.deleted_at is null;
  if v_crew_name is null then return NEW; end if;

  select r.id into v_room from public.huddle_rooms r
  where r.crew_id = NEW.crew_id and r.room_key = 'main' limit 1;

  v_q := case when char_length(NEW.question) > 120 then left(NEW.question, 119) || '…' else NEW.question end;
  v_msg := format('🗳️ %s started a poll in %s: “%s”', public.rave_check_first_name(NEW.created_by), v_crew_name, v_q);

  insert into public.notifications (user_id, crew_id, message, type, data)
  select distinct r.claimed_by, NEW.crew_id, v_msg, 'crew_poll',
    jsonb_build_object(
      'poll_id', NEW.id, 'crew_id', NEW.crew_id, 'actor_id', NEW.created_by,
      'links', jsonb_build_array(jsonb_build_object('t', v_crew_name, 'k', 'huddle', 'id', NEW.crew_id, 'room', v_room, 'msg', null)))
  from public.crew_members cm
  join public.ravers r on r.id = cm.raver_id and r.deleted_at is null and r.merged_into is null
  where cm.crew_id = NEW.crew_id and cm.deleted_at is null
    and r.claimed_by is not null and r.claimed_by <> NEW.created_by
    and not exists (select 1 from public.user_blocks b
                    where (b.blocker_id = r.claimed_by and b.blocked_id = NEW.created_by)
                       or (b.blocker_id = NEW.created_by and b.blocked_id = r.claimed_by))
    and (NEW.poll_type <> 'pick_many' or NEW.festival_id is null
         or exists (select 1 from public.raver_festivals rf join public.ravers x on x.id = rf.raver_id
                    where rf.festival_id = NEW.festival_id and x.claimed_by = r.claimed_by)
         or exists (select 1 from public.raver_festival_interest ri join public.ravers x on x.id = ri.raver_id
                    where ri.festival_id = NEW.festival_id and x.claimed_by = r.claimed_by));

  if found then
    perform net.http_post(
      url := 'https://tvpgopciioqbqmjjjigh.supabase.co/functions/v1/send-poll-push',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
      ),
      body := jsonb_build_object('poll_id', NEW.id, 'room_id', v_room)
    );
  end if;
  return NEW;
end;
$$;
revoke execute on function public.notify_crew_poll_created() from public, anon, authenticated;

create trigger crew_polls_notify
  after insert on public.crew_polls
  for each row execute function public.notify_crew_poll_created();
