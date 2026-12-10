-- ===== Daily cleanup: never-verified signups =====
-- Dec 2 2026, approved by the owner: once a day, delete auth accounts that
--   - were created more than 7 days ago,
--   - never confirmed an email or a phone (both *_confirmed_at null), and
--   - never signed in (last_sign_in_at null).
-- Prompted by an SMS-pumping burst of fake phone signups (see
-- 20261202000000_metrics_verified_users_only.sql).
--
-- Safety: an account is skipped if any public table references it, except
-- the two rows the signup trigger (handle_new_user_email_setup) creates for
-- every new user: email_preferences and email_drip_queue. Those cascade.
-- Anything else (a raver, crew, message, template...) means a real person
-- touched the app, so the account is left alone and counted as skipped.
--
-- purge_unverified_signups(true) is a dry run: it counts, deletes nothing.
--
-- Contains DELETE, so per CLAUDE.md this is pasted into the dashboard SQL
-- editor rather than applied through the connector.

create or replace function public.purge_unverified_signups(p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_fk record;
  v_user record;
  v_refs text[] := '{}';
  v_hit boolean;
  v_deleted int := 0;
  v_skipped int := 0;
  v_eligible int := 0;
begin
  -- Every public FK column pointing at auth.users, minus signup bookkeeping.
  for v_fk in
    select c.conrelid::regclass::text as tbl, a.attname as col
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
    where c.contype = 'f'
      and c.confrelid = 'auth.users'::regclass
      and c.connamespace <> 'auth'::regnamespace
      and c.conrelid not in ('public.email_preferences'::regclass, 'public.email_drip_queue'::regclass)
  loop
    v_refs := v_refs || format('select 1 from %s where %I = $1', v_fk.tbl, v_fk.col);
  end loop;

  for v_user in
    select u.id
    from auth.users u
    where u.created_at < now() - interval '7 days'
      and u.email_confirmed_at is null
      and u.phone_confirmed_at is null
      and u.last_sign_in_at is null
  loop
    v_eligible := v_eligible + 1;
    v_hit := false;
    if array_length(v_refs, 1) > 0 then
      execute 'select exists (' || array_to_string(v_refs, ' union all ') || ')' into v_hit using v_user.id;
    end if;

    if v_hit then
      v_skipped := v_skipped + 1;
    elsif not p_dry_run then
      begin
        delete from auth.users where id = v_user.id;
        v_deleted := v_deleted + 1;
      exception when others then
        v_skipped := v_skipped + 1;
      end;
    end if;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'dry_run', p_dry_run,
    'eligible', v_eligible,
    'would_delete', v_eligible - v_skipped,
    'deleted', v_deleted,
    'skipped_has_app_data', v_skipped
  );
end;
$function$;

revoke all on function public.purge_unverified_signups(boolean) from public, anon, authenticated;
grant execute on function public.purge_unverified_signups(boolean) to service_role;

-- 08:30 UTC = 3:30 AM Eastern (4:30 AM during daylight time).
select cron.schedule(
  'purge-unverified-signups',
  '30 8 * * *',
  $cron$select public.purge_unverified_signups();$cron$
);
