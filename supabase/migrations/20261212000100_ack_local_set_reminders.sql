-- Offline set alerts (iOS app), part 2 of 2: ack_local_set_reminders.
--
-- PASTE THIS INTO THE SUPABASE DASHBOARD SQL EDITOR (after part 1,
-- 20261212000000_offline_set_alerts.sql). It deletes inside the function body,
-- which makes the connector's apply_migration time out (see CLAUDE.md).
--
-- The phone calls this after each sync with the ids it has scheduled as local
-- notifications (p_ids), replacing this token's earlier acks. An empty list
-- (log out, permission off) clears them, so the server push takes over again.
-- Only the caller's own pending reminders are kept, and the token must be one
-- the caller registered (register_device_push_token).

create or replace function public.ack_local_set_reminders(p_token text, p_ids bigint[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_token text := lower(coalesce(p_token, ''));
  n int;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  if not exists (select 1 from public.device_push_tokens t where t.token = v_token and t.user_id = v_uid) then
    return jsonb_build_object('ok', false, 'error', 'unknown_token');
  end if;
  if coalesce(array_length(p_ids, 1), 0) > 64 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;

  delete from public.set_reminder_device_acks where token = v_token;

  insert into public.set_reminder_device_acks (reminder_id, token)
  select r.id, v_token
  from public.set_reminders r
  where r.id = any(coalesce(p_ids, '{}'::bigint[]))
    and r.user_id = v_uid
    and r.status = 'pending'
  on conflict do nothing;
  get diagnostics n = row_count;

  return jsonb_build_object('ok', true, 'n', n);
end;
$$;

revoke all on function public.ack_local_set_reminders(text, bigint[]) from public, anon;
grant execute on function public.ack_local_set_reminders(text, bigint[]) to authenticated;
