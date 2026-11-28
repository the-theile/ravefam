-- Turn on the Rave day push ("It's <festival> day. Turn on Rave mode so your
-- FAM can find you."), created paused in 20261128100000_rave_day_push.sql
-- until the app had the Rave mode screen (2.56.0) and Drop my spot (2.57.0)
-- that the push opens.
--
-- Non-destructive: safe for apply_migration.

select cron.alter_job(jobid, active := true) from cron.job where jobname = 'queue-rave-day-pushes';
