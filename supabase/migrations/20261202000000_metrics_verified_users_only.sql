-- ===== Metrics: count only verified accounts =====
-- Dec 2 2026: an SMS-pumping burst created 44 phone signups (mostly +265)
-- that never confirmed a code or signed in, inflating "new users" on the
-- Product Metrics dashboard (45 in 7 days, real number 1). Every user count
-- that reads auth.users now only counts accounts with a confirmed email or
-- phone. No unverified account has ever signed in, so this matches "has
-- used the app". Bodies are otherwise unchanged from
-- 20260812000000 (get_pm_dashboard_metrics) and 20260909000002
-- (get_admin_stats, get_growth_stats). Grants carry over on replace.
-- get_admin_users() is a list, not a count, and is left as is.

create or replace function public.get_pm_dashboard_metrics()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_window_start timestamptz := date_trunc('week', now()) - interval '7 weeks';
  v_users_baseline bigint;
  v_crews_baseline bigint;
  v_active_crews bigint;
  v_result jsonb;
begin
  if not public.is_super_admin() then
    return jsonb_build_object('ok', false, 'error', 'Forbidden');
  end if;

  select count(*) into v_users_baseline from auth.users where created_at < v_window_start and (email_confirmed_at is not null or phone_confirmed_at is not null);
  select count(*) into v_crews_baseline from public.crews where created_at < v_window_start and deleted_at is null;
  select count(*) into v_active_crews from public.crews where deleted_at is null;

  with weeks as (
    select gs::date as week_start
    from generate_series(v_window_start, date_trunc('week', now()), interval '1 week') gs
  ),
  users_wk as (
    select date_trunc('week', created_at)::date as wk, count(*) as cnt
    from auth.users where created_at >= v_window_start and (email_confirmed_at is not null or phone_confirmed_at is not null) group by 1
  ),
  crews_wk as (
    select date_trunc('week', created_at)::date as wk, count(*) as cnt
    from public.crews where created_at >= v_window_start and deleted_at is null group by 1
  ),
  pageviews_wk as (
    select date_trunc('week', created_at)::date as wk, count(*) as cnt, count(distinct visitor_id) as uniq
    from public.pageviews where created_at >= v_window_start and path ilike '/lineup-explorer%' group by 1
  ),
  users_series as (
    select w.week_start,
           coalesce(uw.cnt, 0) as new_signups,
           v_users_baseline + sum(coalesce(uw.cnt, 0)) over (order by w.week_start) as cumulative
    from weeks w left join users_wk uw on uw.wk = w.week_start
  ),
  crews_series as (
    select w.week_start,
           coalesce(cw.cnt, 0) as new_crews,
           v_crews_baseline + sum(coalesce(cw.cnt, 0)) over (order by w.week_start) as cumulative
    from weeks w left join crews_wk cw on cw.wk = w.week_start
  ),
  explorer_series as (
    select w.week_start, coalesce(pw.cnt, 0) as hits, coalesce(pw.uniq, 0) as unique_visitors
    from weeks w left join pageviews_wk pw on pw.wk = w.week_start
  ),
  member_activity as (
    select cm.crew_id, cm.raver_id, r.claimed_by as user_id, cm.added_at,
      greatest(
        cm.added_at,
        (select max(hm.created_at) from public.huddle_messages hm where hm.sender_id = r.claimed_by),
        (select max(dp.created_at) from public.dream_board_pins dp where dp.added_by = r.claimed_by),
        (select max(cj.created_at) from public.crew_jams cj where cj.added_by = r.claimed_by),
        (select max(cp.created_at) from public.crew_polls cp where cp.created_by = r.claimed_by),
        (select max(pe.created_at) from public.point_events pe where pe.user_id = r.claimed_by),
        (select max(hrr.last_read_at) from public.huddle_room_reads hrr where hrr.user_id = r.claimed_by),
        (select max(cfr.last_read_at) from public.crew_feature_reads cfr where cfr.user_id = r.claimed_by)
      ) as last_active_at
    from public.crew_members cm
    join public.ravers r on r.id = cm.raver_id
    join public.crews c on c.id = cm.crew_id
    where cm.deleted_at is null and c.deleted_at is null
      and r.claimed_by is not null and cm.added_at is not null
  ),
  retention_cohorts as (
    select
      date_trunc('month', added_at)::date as cohort_month,
      count(*) as cohort_size,
      round(100.0 * count(*) filter (where now() >= added_at + interval '7 days' and last_active_at >= added_at + interval '7 days')
        / nullif(count(*) filter (where now() >= added_at + interval '7 days'), 0), 0) as week1_pct,
      round(100.0 * count(*) filter (where now() >= added_at + interval '14 days' and last_active_at >= added_at + interval '14 days')
        / nullif(count(*) filter (where now() >= added_at + interval '14 days'), 0), 0) as week2_pct,
      round(100.0 * count(*) filter (where now() >= added_at + interval '28 days' and last_active_at >= added_at + interval '28 days')
        / nullif(count(*) filter (where now() >= added_at + interval '28 days'), 0), 0) as week4_pct,
      round(100.0 * count(*) filter (where now() >= added_at + interval '56 days' and last_active_at >= added_at + interval '56 days')
        / nullif(count(*) filter (where now() >= added_at + interval '56 days'), 0), 0) as week8_pct,
      round(100.0 * count(*) filter (where now() >= added_at + interval '84 days' and last_active_at >= added_at + interval '84 days')
        / nullif(count(*) filter (where now() >= added_at + interval '84 days'), 0), 0) as week12_pct
    from member_activity
    where added_at >= now() - interval '6 months'
    group by 1
  ),
  top_crews as (
    select c.id, c.name,
      (select count(*) from public.crew_members cm2 where cm2.crew_id = c.id and cm2.deleted_at is null) as member_count,
      (select count(*) from public.dream_board_pins dp2 where dp2.crew_id = c.id and dp2.deleted_at is null) as pins,
      (select count(*) from public.crew_jams cj2 where cj2.crew_id = c.id and cj2.deleted_at is null) as jams,
      (select count(*) from public.crew_polls cp2 where cp2.crew_id = c.id and cp2.deleted_at is null) as polls,
      (select count(*) from public.huddle_messages hm2 where hm2.crew_id = c.id and hm2.deleted_at is null) as messages
    from public.crews c
    where c.deleted_at is null
  ),
  festival_interest as (
    select f.id, f.name, f.date,
      (select count(*) from public.raver_festivals rf where rf.festival_id = f.id) as rsvp_count,
      (select count(*) from public.raver_festival_interest rfi where rfi.festival_id = f.id) as interest_count
    from public.festivals f
    where f.deleted_at is null
  ),
  vendor_village_crews as (
    select distinct cm.crew_id
    from public.crew_members cm
    join public.crews c on c.id = cm.crew_id
    join public.ravers r on r.id = cm.raver_id
    where cm.deleted_at is null and c.deleted_at is null and r.claimed_by is not null
      and (
        exists (select 1 from public.vendor_reviews vr where vr.raver_id = r.claimed_by)
        or exists (select 1 from public.vendor_spots vs where vs.spotted_by = r.claimed_by)
        or exists (select 1 from public.saved_vendors sv where sv.raver_id = r.claimed_by)
      )
  ),
  beacon_crews as (
    select distinct crew_id from public.huddle_messages where kind = 'beacon' and deleted_at is null
  ),
  meetup_crews as (
    select distinct crew_id from public.huddle_messages where kind = 'meetup' and deleted_at is null
  ),
  map_pin_crews as (
    select distinct crew_id from public.huddle_messages where pin_x is not null and deleted_at is null
  ),
  feature_adoption as (
    select 'Dream Board' as feature, count(distinct dp.crew_id) as crews_using
      from public.dream_board_pins dp join public.crews c on c.id = dp.crew_id
      where dp.deleted_at is null and c.deleted_at is null
    union all
    select 'Crew Jams', count(distinct cj.crew_id)
      from public.crew_jams cj join public.crews c on c.id = cj.crew_id
      where cj.deleted_at is null and c.deleted_at is null
    union all
    select 'FAM Polls', count(distinct cp.crew_id)
      from public.crew_polls cp join public.crews c on c.id = cp.crew_id
      where cp.deleted_at is null and c.deleted_at is null
    union all
    select 'Huddle Chat', count(distinct hm.crew_id)
      from public.huddle_messages hm join public.crews c on c.id = hm.crew_id
      where hm.deleted_at is null and c.deleted_at is null
    union all
    select 'Game Plan', count(distinct gp.crew_id)
      from public.game_plan_items gp join public.crews c on c.id = gp.crew_id
      where gp.deleted_at is null and c.deleted_at is null
    union all
    select 'Archive Links', count(distinct cal.crew_id)
      from public.crew_archive_links cal join public.crews c on c.id = cal.crew_id
      where cal.deleted_at is null and c.deleted_at is null
    union all
    select 'Vendor Village', count(*) from vendor_village_crews
    union all
    select 'Beacon Pings', count(*) from beacon_crews
    union all
    select 'Meetup Pins', count(*) from meetup_crews
    union all
    select 'Festival Map', count(*) from map_pin_crews
  ),
  nps_stats as (
    select count(*) as cnt,
      round(avg(score), 1) as avg_score,
      count(*) filter (where score >= 9) as promoters,
      count(*) filter (where score between 7 and 8) as passives,
      count(*) filter (where score <= 6) as detractors
    from public.nps_responses
  ),
  top_paths as (
    select path, count(*) as hits from public.pageviews group by path order by hits desc limit 8
  ),
  platform_clicks as (
    select platform, count(*) as cnt from public.preview_clicks group by platform order by cnt desc
  ),
  cta_top as (
    select label, count(*) as cnt from public.cta_clicks group by label order by cnt desc limit 10
  ),
  referrer_buckets as (
    select
      case
        when referrer is null or referrer = '' then 'Direct / None'
        when referrer ilike '%instagram%' then 'Instagram'
        when referrer ilike '%tiktok%' then 'TikTok'
        when referrer ilike '%reddit%' then 'Reddit'
        when referrer ilike '%facebook%' or referrer ilike '%fb.com%' then 'Facebook'
        when referrer ilike '%google%' then 'Google'
        when referrer ilike '%/lineup-explorer%' then 'Lineup Explorer (internal)'
        else 'Other'
      end as source,
      count(*) as cnt
    from public.pageviews
    group by 1
  ),
  campaign_stats as (
    select utm_source, utm_campaign, count(*) as cnt
    from public.pageviews
    where utm_source is not null or utm_campaign is not null
    group by 1, 2
    order by cnt desc
    limit 10
  ),
  email_stats as (
    select
      count(*) filter (where event_type = 'delivered') as delivered,
      count(*) filter (where event_type = 'opened') as opened,
      count(*) filter (where event_type = 'clicked') as clicked,
      count(*) filter (where event_type = 'bounced') as bounced
    from public.email_events
  ),
  push_stats as (
    select count(*) as sent from public.huddle_beacon_push_log where status = 'sent'
  ),
  push_click_stats as (
    select count(*) as clicks from public.notification_click_log
  ),
  client_error_stats as (
    select message, count(*) as cnt, max(created_at) as last_seen
    from public.client_errors
    where created_at >= now() - interval '7 days'
    group by message
    order by cnt desc
    limit 10
  ),
  activation_crew_cohort as (
    select c.id, c.created_at, date_trunc('week', c.created_at)::date as cohort_week
    from public.crews c
    where c.created_at >= v_window_start and c.deleted_at is null
  ),
  activation_funnel as (
    select
      cc.cohort_week,
      count(*) as crews_created,
      count(*) filter (where exists (
        select 1 from public.analytics_events ae where ae.crew_id = cc.id and ae.event_name = 'first_person_added'
          and ae.created_at <= cc.created_at + interval '7 days'
      )) as reached_first_person_added,
      count(*) filter (where exists (
        select 1 from public.analytics_events ae where ae.crew_id = cc.id and ae.event_name = 'first_event_added'
          and ae.created_at <= cc.created_at + interval '7 days'
      )) as reached_first_event_added,
      count(*) filter (where public.is_crew_activated(cc.id)) as activated
    from activation_crew_cohort cc
    group by cc.cohort_week
  ),
  recent_feedback as (
    select milestone, question, response, crew_id, created_at
    from public.micro_feedback_responses
    order by created_at desc
    limit 12
  )
  select jsonb_build_object(
    'ok', true,
    'generated_at', now(),
    'totals', jsonb_build_object(
      'registered_users', (select count(*) from auth.users where (email_confirmed_at is not null or phone_confirmed_at is not null)),
      'new_users_7d', (select count(*) from auth.users where created_at >= now() - interval '7 days' and (email_confirmed_at is not null or phone_confirmed_at is not null)),
      'new_users_prev_7d', (select count(*) from auth.users where created_at >= now() - interval '14 days' and created_at < now() - interval '7 days' and (email_confirmed_at is not null or phone_confirmed_at is not null)),
      'active_crews', v_active_crews,
      'active_crew_members', (select count(*) from public.crew_members cm join public.crews c on c.id = cm.crew_id where cm.deleted_at is null and c.deleted_at is null),
      'festivals_total', (select count(*) from public.festivals where deleted_at is null),
      'festivals_upcoming', (select count(*) from public.festivals where deleted_at is null and date >= current_date)
    ),
    'growth_weekly', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'week_start', us.week_start,
        'registered_users', us.cumulative,
        'crews', cs.cumulative,
        'explorer_pageviews', es.hits,
        'explorer_unique_visitors', es.unique_visitors
      ) order by us.week_start), '[]'::jsonb)
      from users_series us
      join crews_series cs on cs.week_start = us.week_start
      join explorer_series es on es.week_start = us.week_start
    ),
    'acquisition_weekly', (
      select coalesce(jsonb_agg(jsonb_build_object('week_start', week_start, 'new_signups', new_signups) order by week_start), '[]'::jsonb)
      from users_series
    ),
    'engagement', jsonb_build_object(
      'dream_pins', (select count(*) from public.dream_board_pins where deleted_at is null),
      'crew_jams', (select count(*) from public.crew_jams where deleted_at is null),
      'crew_polls', (select count(*) from public.crew_polls where deleted_at is null),
      'poll_votes', (select count(*) from public.crew_poll_votes),
      'huddle_messages', (select count(*) from public.huddle_messages where deleted_at is null),
      'game_plan_items', (select count(*) from public.game_plan_items where deleted_at is null),
      'point_events', (select count(*) from public.point_events)
    ),
    'feature_adoption', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'feature', feature, 'crews_using', crews_using,
        'pct', round(100.0 * crews_using / nullif(v_active_crews, 0), 0)
      ) order by crews_using desc), '[]'::jsonb)
      from feature_adoption
    ),
    'retention_cohorts', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'cohort_month', cohort_month, 'cohort_size', cohort_size,
        'week1_pct', week1_pct, 'week2_pct', week2_pct, 'week4_pct', week4_pct,
        'week8_pct', week8_pct, 'week12_pct', week12_pct
      ) order by cohort_month desc), '[]'::jsonb)
      from retention_cohorts
    ),
    'top_crews', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'member_count', member_count,
        'pins', pins, 'jams', jams, 'polls', polls, 'messages', messages,
        'engagement_score', pins + jams + polls + messages
      ) order by (pins + jams + polls + messages) desc), '[]'::jsonb)
      from (select * from top_crews order by (pins + jams + polls + messages) desc limit 6) t
    ),
    'festival_interest', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'date', date,
        'rsvp_count', rsvp_count, 'interest_count', interest_count
      ) order by (rsvp_count + interest_count) desc), '[]'::jsonb)
      from (select * from festival_interest order by (rsvp_count + interest_count) desc limit 8) t
    ),
    'nps', (
      select jsonb_build_object(
        'count', cnt, 'avg', avg_score, 'promoters', promoters, 'passives', passives, 'detractors', detractors,
        'nps_score', case when cnt > 0 then round(100.0 * (promoters - detractors) / cnt, 0) else null end
      )
      from nps_stats
    ),
    'pageviews', jsonb_build_object(
      'total', (select count(*) from public.pageviews),
      'last_7d', (select count(*) from public.pageviews where created_at >= now() - interval '7 days'),
      'last_30d', (select count(*) from public.pageviews where created_at >= now() - interval '30 days'),
      'unique_visitors_30d', (select count(distinct visitor_id) from public.pageviews where created_at >= now() - interval '30 days' and visitor_id is not null),
      'top_paths', (select coalesce(jsonb_agg(jsonb_build_object('path', path, 'hits', hits)), '[]'::jsonb) from top_paths),
      'explorer_clickthrough_30d', (
        select count(*) from public.pageviews
        where created_at >= now() - interval '30 days'
          and path in ('/', '/app') and referrer ilike '%/lineup-explorer%'
      ),
      'explorer_clickthrough_total', (
        select count(*) from public.pageviews
        where path in ('/', '/app') and referrer ilike '%/lineup-explorer%'
      )
    ),
    'preview_clicks', jsonb_build_object(
      'total', (select count(*) from public.preview_clicks),
      'last_30d', (select count(*) from public.preview_clicks where created_at >= now() - interval '30 days'),
      'by_platform', (select coalesce(jsonb_agg(jsonb_build_object('platform', platform, 'count', cnt)), '[]'::jsonb) from platform_clicks)
    ),
    'cta_clicks', jsonb_build_object(
      'total', (select count(*) from public.cta_clicks),
      'last_30d', (select count(*) from public.cta_clicks where created_at >= now() - interval '30 days'),
      'top', (select coalesce(jsonb_agg(jsonb_build_object('label', label, 'count', cnt)), '[]'::jsonb) from cta_top)
    ),
    'traffic_sources', jsonb_build_object(
      'by_referrer', (select coalesce(jsonb_agg(jsonb_build_object('source', source, 'count', cnt) order by cnt desc), '[]'::jsonb) from referrer_buckets),
      'by_campaign', (select coalesce(jsonb_agg(jsonb_build_object('utm_source', utm_source, 'utm_campaign', utm_campaign, 'count', cnt)), '[]'::jsonb) from campaign_stats)
    ),
    'email_engagement', (
      select jsonb_build_object(
        'delivered', delivered, 'opened', opened, 'clicked', clicked, 'bounced', bounced,
        'open_rate', case when delivered > 0 then round(100.0 * opened / delivered, 1) else null end,
        'click_rate', case when delivered > 0 then round(100.0 * clicked / delivered, 1) else null end
      )
      from email_stats
    ),
    'push_engagement', (
      select jsonb_build_object(
        'sent', ps.sent, 'clicks', pc.clicks,
        'click_rate', case when ps.sent > 0 then round(100.0 * pc.clicks / ps.sent, 1) else null end
      )
      from push_stats ps, push_click_stats pc
    ),
    'client_errors', jsonb_build_object(
      'total_7d', (select count(*) from public.client_errors where created_at >= now() - interval '7 days'),
      'top', (select coalesce(jsonb_agg(jsonb_build_object('message', message, 'count', cnt, 'last_seen', last_seen)), '[]'::jsonb) from client_error_stats)
    ),
    'crew_activation', jsonb_build_object(
      'activation_rate', (
        select case when sum(crews_created) > 0 then round(100.0 * sum(activated) / sum(crews_created), 0) else null end
        from activation_funnel
      ),
      'crews_created_8w', (select coalesce(sum(crews_created), 0) from activation_funnel),
      'activated_8w', (select coalesce(sum(activated), 0) from activation_funnel),
      'weekly', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'week_start', w.week_start,
          'crews_created', coalesce(f.crews_created, 0),
          'reached_first_person_added', coalesce(f.reached_first_person_added, 0),
          'reached_first_event_added', coalesce(f.reached_first_event_added, 0),
          'activated', coalesce(f.activated, 0)
        ) order by w.week_start), '[]'::jsonb)
        from weeks w left join activation_funnel f on f.cohort_week = w.week_start
      )
    ),
    'recent_feedback', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'milestone', milestone, 'question', question, 'response', response,
        'crew_id', crew_id, 'created_at', created_at
      ) order by created_at desc), '[]'::jsonb)
      from recent_feedback
    )
  ) into v_result;

  return v_result;
end;
$$;

CREATE OR REPLACE FUNCTION public.get_admin_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public
AS $function$
DECLARE result jsonb;
BEGIN
  IF NOT public.is_super_admin() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Forbidden');
  END IF;

  SELECT jsonb_build_object(
    'users',             (SELECT COUNT(*) FROM auth.users WHERE email_confirmed_at IS NOT NULL OR phone_confirmed_at IS NOT NULL),
    'ravers',            (SELECT COUNT(*) FROM public.ravers),
    'ravers_claimed',    (SELECT COUNT(*) FROM public.ravers WHERE status = 'claimed'),
    'ravers_unclaimed',  (SELECT COUNT(*) FROM public.ravers WHERE status = 'unclaimed'),
    'crews',             (SELECT COUNT(*) FROM public.crews),
    'crews_recruiting',  (SELECT COUNT(*) FROM public.crews WHERE status = 'recruiting'),
    'crews_locked',      (SELECT COUNT(*) FROM public.crews WHERE status = 'locked-in'),
    'crews_secret',      (SELECT COUNT(*) FROM public.crews WHERE status = 'secret'),
    'festivals',         (SELECT COUNT(*) FROM public.festivals),
    'festivals_upcoming',(SELECT COUNT(*) FROM public.festivals WHERE date >= CURRENT_DATE),
    'festivals_past',    (SELECT COUNT(*) FROM public.festivals WHERE date < CURRENT_DATE),
    'crew_members',      (SELECT COUNT(*) FROM public.crew_members),
    'raver_festivals',   (SELECT COUNT(*) FROM public.raver_festivals),
    'waitlist',          (SELECT COUNT(*) FROM public.waitlist)
  ) INTO result;
  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_growth_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NOT public.is_super_admin() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Forbidden');
  END IF;

  RETURN jsonb_build_object(
    -- Daily signup counts for the last 30 days (fills 0 for missing days)
    'signup_trend', (
      SELECT jsonb_agg(jsonb_build_object('day', d.day, 'count', COALESCE(c.cnt, 0)) ORDER BY d.day)
      FROM (
        SELECT generate_series(
          CURRENT_DATE - INTERVAL '29 days',
          CURRENT_DATE,
          INTERVAL '1 day'
        )::date AS day
      ) d
      LEFT JOIN (
        SELECT created_at::date AS day, COUNT(*) AS cnt
        FROM auth.users
        WHERE created_at >= CURRENT_DATE - INTERVAL '29 days'
          AND (email_confirmed_at IS NOT NULL OR phone_confirmed_at IS NOT NULL)
        GROUP BY created_at::date
      ) c ON c.day = d.day
    ),

    -- Crew size distribution
    'crew_size_dist', (
      SELECT jsonb_agg(r ORDER BY r.sort_order)
      FROM (
        SELECT
          CASE
            WHEN mc = 0 THEN 'Empty'
            WHEN mc = 1 THEN 'Solo (1)'
            WHEN mc BETWEEN 2 AND 5  THEN 'Small (2–5)'
            WHEN mc BETWEEN 6 AND 15 THEN 'Medium (6–15)'
            ELSE 'Large (16+)'
          END AS bucket,
          CASE
            WHEN mc = 0 THEN 1
            WHEN mc = 1 THEN 2
            WHEN mc BETWEEN 2 AND 5  THEN 3
            WHEN mc BETWEEN 6 AND 15 THEN 4
            ELSE 5
          END AS sort_order,
          COUNT(*) AS crews
        FROM (
          SELECT c.id, COUNT(cm.raver_id) AS mc
          FROM public.crews c
          LEFT JOIN public.crew_members cm ON cm.crew_id = c.id
          GROUP BY c.id
        ) s
        GROUP BY bucket, sort_order
      ) r
    ),

    -- Top 10 most active ravers by crew memberships + RSVPs
    'top_ravers', (
      SELECT jsonb_agg(r)
      FROM (
        SELECT
          rv.name,
          rv.handle,
          COUNT(DISTINCT cm.crew_id)      AS crew_count,
          COUNT(DISTINCT rf.festival_id)  AS rsvp_count,
          COUNT(DISTINCT cm.crew_id) + COUNT(DISTINCT rf.festival_id) AS total
        FROM public.ravers rv
        LEFT JOIN public.crew_members   cm ON cm.raver_id = rv.id
        LEFT JOIN public.raver_festivals rf ON rf.raver_id = rv.id
        GROUP BY rv.id, rv.name, rv.handle
        HAVING COUNT(DISTINCT cm.crew_id) + COUNT(DISTINCT rf.festival_id) > 0
        ORDER BY total DESC
        LIMIT 10
      ) r
    )
  );
END;
$function$;
