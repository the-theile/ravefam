-- Eternal NYE 2026: official set times for both stages from the in-app
-- schedule (lineup-explorer/ETERNAL_NYE_2026_SET_TIMES.md), shared Dec 4 2026.
-- Orlando wall time; festivals.timezone (America/New_York) converts. Start
-- times only: ends are inferred by build-set-times.mjs (next set on the stage,
-- capped at 90 min). b2b pairs share one slot. No new tables, nothing deleted.

-- Set times (same rows as _ops/aggregate-artists/set-times.sql).
update public.artist_festival_appearances ap set
  start_at = v.start_local::timestamp at time zone f.timezone,
  end_at = v.end_local::timestamp at time zone f.timezone,
  stage = v.stage
from (values
  ('eternal-nye-2026', 'austeria', '2026-12-30 14:30', '2026-12-30 15:20', 'Nexus Stage'),
  ('eternal-nye-2026', 'blaow!', '2026-12-31 14:50', '2026-12-31 15:40', 'Nexus Stage'),
  ('eternal-nye-2026', 'bolo', '2026-12-31 20:00', '2026-12-31 21:00', 'Limbo Stage'),
  ('eternal-nye-2026', 'brohaun', '2026-12-30 14:00', '2026-12-30 14:50', 'Limbo Stage'),
  ('eternal-nye-2026', 'caspa', '2026-12-30 18:30', '2026-12-30 19:30', 'Limbo Stage'),
  ('eternal-nye-2026', 'detox unit', '2026-12-30 19:30', '2026-12-30 21:00', 'Limbo Stage'),
  ('eternal-nye-2026', 'dr. fresch', '2026-12-31 22:00', '2026-12-31 23:59', 'Limbo Stage'),
  ('eternal-nye-2026', 'drkr', '2026-12-31 16:00', '2026-12-31 17:00', 'Limbo Stage'),
  ('eternal-nye-2026', 'elohim', '2026-12-31 17:30', '2026-12-31 18:30', 'Nexus Stage'),
  ('eternal-nye-2026', 'eprom', '2026-12-31 18:30', '2026-12-31 19:30', 'Nexus Stage'),
  ('eternal-nye-2026', 'fractal bloom', '2026-12-31 14:00', '2026-12-31 14:50', 'Nexus Stage'),
  ('eternal-nye-2026', 'g jones', '2026-12-31 18:30', '2026-12-31 19:30', 'Nexus Stage'),
  ('eternal-nye-2026', 'habstrakt', '2026-12-31 21:00', '2026-12-31 22:00', 'Limbo Stage'),
  ('eternal-nye-2026', 'hairitage', '2026-12-30 17:30', '2026-12-30 18:30', 'Limbo Stage'),
  ('eternal-nye-2026', 'hydraulix', '2026-12-30 15:40', '2026-12-30 16:30', 'Limbo Stage'),
  ('eternal-nye-2026', 'jantsen', '2026-12-30 17:30', '2026-12-30 18:30', 'Limbo Stage'),
  ('eternal-nye-2026', 'knock2', '2026-12-30 20:30', '2026-12-30 22:00', 'Nexus Stage'),
  ('eternal-nye-2026', 'kyliente', '2026-12-31 15:00', '2026-12-31 16:00', 'Limbo Stage'),
  ('eternal-nye-2026', 'lizrd', '2026-12-30 13:00', '2026-12-30 14:00', 'Limbo Stage'),
  ('eternal-nye-2026', 'lotus tape', '2026-12-30 14:00', '2026-12-30 14:50', 'Limbo Stage'),
  ('eternal-nye-2026', 'lsdream', '2026-12-31 21:45', '2026-12-31 23:00', 'Nexus Stage'),
  ('eternal-nye-2026', 'lyny', '2026-12-30 17:10', '2026-12-30 18:10', 'Nexus Stage'),
  ('eternal-nye-2026', 'medicine place', '2026-12-30 14:50', '2026-12-30 15:40', 'Limbo Stage'),
  ('eternal-nye-2026', 'neotek', '2026-12-31 15:40', '2026-12-31 16:30', 'Nexus Stage'),
  ('eternal-nye-2026', 'nghtmre', '2026-12-31 20:30', '2026-12-31 21:45', 'Nexus Stage'),
  ('eternal-nye-2026', 'no signal', '2026-12-30 15:20', '2026-12-30 16:10', 'Nexus Stage'),
  ('eternal-nye-2026', 'novembr', '2026-12-30 13:40', '2026-12-30 14:30', 'Nexus Stage'),
  ('eternal-nye-2026', 'opiuo', '2026-12-30 19:30', '2026-12-30 21:00', 'Limbo Stage'),
  ('eternal-nye-2026', 'rl grime', '2026-12-30 19:15', '2026-12-30 20:30', 'Nexus Stage'),
  ('eternal-nye-2026', 'salty', '2026-12-30 14:50', '2026-12-30 15:40', 'Limbo Stage'),
  ('eternal-nye-2026', 'scum wubz', '2026-12-30 13:00', '2026-12-30 14:00', 'Limbo Stage'),
  ('eternal-nye-2026', 'shanghai doom', '2026-12-30 15:40', '2026-12-30 16:30', 'Limbo Stage'),
  ('eternal-nye-2026', 'shima', '2026-12-31 18:00', '2026-12-31 19:00', 'Limbo Stage'),
  ('eternal-nye-2026', 'shlump', '2026-12-30 16:30', '2026-12-30 17:30', 'Limbo Stage'),
  ('eternal-nye-2026', 'shöckface', '2026-12-31 17:00', '2026-12-31 18:00', 'Limbo Stage'),
  ('eternal-nye-2026', 'side trakd', '2026-12-31 14:00', '2026-12-31 15:00', 'Limbo Stage'),
  ('eternal-nye-2026', 'space laces', '2026-12-31 19:30', '2026-12-31 20:30', 'Nexus Stage'),
  ('eternal-nye-2026', 'subdocta', '2026-12-30 16:30', '2026-12-30 17:30', 'Limbo Stage'),
  ('eternal-nye-2026', 'super future', '2026-12-30 16:10', '2026-12-30 17:10', 'Nexus Stage'),
  ('eternal-nye-2026', 'the widdler', '2026-12-30 18:30', '2026-12-30 19:30', 'Limbo Stage'),
  ('eternal-nye-2026', 'treble tina', '2026-12-30 13:00', '2026-12-30 13:40', 'Nexus Stage'),
  ('eternal-nye-2026', 'valleria', '2026-12-31 14:00', '2026-12-31 14:50', 'Nexus Stage'),
  ('eternal-nye-2026', 'vincent antone', '2026-12-31 16:30', '2026-12-31 17:30', 'Nexus Stage'),
  ('eternal-nye-2026', 'whipped cream', '2026-12-31 19:00', '2026-12-31 20:00', 'Limbo Stage'),
  ('eternal-nye-2026', 'zeds dead', '2026-12-31 23:00', '2026-12-31 23:59', 'Nexus Stage'),
  ('eternal-nye-2026', 'zomboy', '2026-12-30 18:10', '2026-12-30 19:15', 'Nexus Stage')
) as v(slug, name_lower, start_local, end_local, stage)
join public.festivals f on f.slug = v.slug and f.deleted_at is null
join public.artists a on a.name_lower = v.name_lower
where ap.festival_id = f.id and ap.artist_id = a.id;
