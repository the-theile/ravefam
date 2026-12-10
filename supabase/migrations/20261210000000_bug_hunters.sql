-- Bug Hunter badge: a profile badge the super-admin hands to ravers who
-- helped find or fix a bug. Keyed by raver id (shows on claimed and
-- unclaimed profiles alike). Revoking sets revoked_at instead of deleting,
-- so this migration has no destructive SQL and can go through apply_migration.
-- RPCs only: clients never touch the table directly.

create table if not exists public.bug_hunters (
  raver_id   uuid primary key references public.ravers(id) on delete cascade,
  note       text check (note is null or length(note) <= 200),
  granted_by uuid,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz
);

alter table public.bug_hunters enable row level security;

revoke all on public.bug_hunters from anon, authenticated;
grant select, insert, update, delete on public.bug_hunters to service_role;

-- Raver ids with an active badge (for profile rendering).
create or replace function public.get_bug_hunters()
returns setof uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select raver_id from public.bug_hunters where revoked_at is null;
$$;

revoke all on function public.get_bug_hunters() from public, anon;
grant execute on function public.get_bug_hunters() to authenticated;

-- Super-admin: award (p_on = true) or revoke (p_on = false) the badge.
create or replace function public.set_bug_hunter(p_raver_id uuid, p_on boolean, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_super_admin() then
    return jsonb_build_object('ok', false, 'error', 'Forbidden');
  end if;
  if not exists (select 1 from public.ravers where id = p_raver_id and deleted_at is null) then
    return jsonb_build_object('ok', false, 'error', 'Raver not found');
  end if;
  if p_on then
    insert into public.bug_hunters (raver_id, note, granted_by)
    values (p_raver_id, nullif(left(trim(p_note), 200), ''), auth.uid())
    on conflict (raver_id) do update
      set revoked_at = null,
          granted_at = now(),
          granted_by = auth.uid(),
          note = coalesce(excluded.note, public.bug_hunters.note);
  else
    update public.bug_hunters set revoked_at = now()
    where raver_id = p_raver_id and revoked_at is null;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.set_bug_hunter(uuid, boolean, text) from public, anon;
grant execute on function public.set_bug_hunter(uuid, boolean, text) to authenticated;

-- First Bug Hunter: Konstantin (@kostya), who helped fix a bug.
insert into public.bug_hunters (raver_id, note)
values ('dace7a8d-74f6-4037-a6d0-ae96d988f443', 'Helped fix a bug (Dec 2026)')
on conflict (raver_id) do nothing;
