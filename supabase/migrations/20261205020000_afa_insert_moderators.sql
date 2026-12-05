-- Moderators can add lineup artists to any rave, not just ones they RSVPed to.
-- (afa_delete already allows is_moderator; this brings insert in line.)
alter policy afa_insert on public.artist_festival_appearances
  with check (
    exists (
      select 1
      from public.raver_festivals rf
      join public.ravers r on r.id = rf.raver_id
      where rf.festival_id = artist_festival_appearances.festival_id
        and (r.created_by = (select auth.uid()) or r.claimed_by = (select auth.uid()))
    )
    or public.is_moderator((select auth.uid()))
  );
