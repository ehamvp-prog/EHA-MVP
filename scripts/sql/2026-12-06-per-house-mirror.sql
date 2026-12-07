-- =====================================================================
-- Per-house mirror + homeowner app. NOT APPLIED automatically.
-- Run once in the Supabase SQL editor, right after
-- scripts/sql/2026-11-29-dual-fuel.sql and right before merging.
-- No new tables. Adds columns to two existing tables, teaches four
-- weather functions which house they're for, and adds two cron jobs
-- for Rex's house. Josh's house keeps working the same throughout.
-- =====================================================================

-- 1) Weather history per house (was one shared list keyed by hour).
--    Josh's existing rows become site_id 'default'.
alter table weather_observations add column if not exists site_id text not null default 'default';
alter table weather_observations drop constraint if exists weather_observations_pkey;
alter table weather_observations add primary key (site_id, hour_utc);

-- outdoor_hourly: per house. site_id is added as the LAST column so the
-- view can be replaced in place; the fallback to saved readings is now
-- limited to the same house (it used to mix every house together).
create or replace view outdoor_hourly as
  with cr as (
    select date_trunc('hour', reading_at) as hour_utc,
           round(avg(outdoor_temp_f), 1) as outdoor_temp_f,
           round(avg(outdoor_rh), 1) as outdoor_rh,
           count(*) as samples,
           site_id
    from computed_readings
    where outdoor_temp_f is not null
    group by site_id, date_trunc('hour', reading_at)
  )
  select coalesce(w.hour_utc, cr.hour_utc) as hour_utc,
         coalesce(w.outdoor_temp_f, cr.outdoor_temp_f) as outdoor_temp_f,
         coalesce(w.outdoor_rh, cr.outdoor_rh) as outdoor_rh,
         coalesce(w.samples::bigint, cr.samples) as samples,
         coalesce(w.site_id, cr.site_id) as site_id
  from weather_observations w
  full join cr on cr.hour_utc = w.hour_utc and cr.site_id = w.site_id;

-- eha_outdoor_avg: optional house (defaults to Josh's, so the savings
-- rebuild that calls it with two arguments is unchanged).
drop function if exists eha_outdoor_avg(timestamptz, timestamptz);
create or replace function eha_outdoor_avg(p_from timestamptz, p_to timestamptz, p_site text default 'default')
returns numeric language sql stable as $$
  select round(avg(outdoor_temp_f)::numeric, 1)
  from outdoor_hourly
  where site_id = p_site and hour_utc >= date_trunc('hour', p_from) and hour_utc < p_to;
$$;

-- outdoor_segments: optional house (defaults to Josh's).
drop function if exists outdoor_segments(timestamptz, timestamptz, integer);
create or replace function outdoor_segments(p_from timestamptz, p_to timestamptz, p_segments integer default 12, p_site text default 'default')
returns table(day_local date, seg_index integer, avg_temp_f numeric, min_temp_f numeric, max_temp_f numeric, hours bigint)
language sql stable as $$
  with params as (select (24.0 / greatest(p_segments, 1)) as hrs)
  select (date_trunc('day', hour_utc at time zone 'America/Chicago'))::date as day_local,
         (floor(extract(hour from (hour_utc at time zone 'America/Chicago')) / (select hrs from params)))::int as seg_index,
         round(avg(outdoor_temp_f), 1), round(min(outdoor_temp_f), 1), round(max(outdoor_temp_f), 1), count(*)
  from outdoor_hourly
  where site_id = p_site and hour_utc >= p_from and hour_utc < p_to and outdoor_temp_f is not null
  group by 1, 2 order by 1, 2;
$$;

-- weather_load_hourly: join that house's weather, not the shared list.
create or replace function weather_load_hourly(p_mode text, p_site text default 'default', p_days integer default 150)
returns table(out_f integer, hours integer, avg_on_min numeric, pct_full numeric)
language sql stable security definer set search_path to 'public' as $$
  with cov as (
    select date_trunc('hour', minute) hr, count(*) filter (where cond_watts >= 100) cool_min
    from energy_minutes
    where site_id = p_site and minute > now() - make_interval(days => p_days)
    group by 1 having count(*) >= 50
  ),
  burn as (
    select date_trunc('hour', at) hr, sum(seconds) / 60.0 m
    from furnace_samples
    where p_mode = 'heating' and site_id = p_site and stage = 'burn' and at > now() - make_interval(days => p_days)
    group by 1
  ),
  h as (
    select cov.hr, case when p_mode = 'cooling' then cov.cool_min else least(60, coalesce(burn.m, 0)) end on_min
    from cov left join burn using (hr)
  )
  select (floor(w.outdoor_temp_f / 2) * 2)::int, count(*)::int, round(avg(h.on_min), 1),
         round(100.0 * avg((h.on_min >= 55)::int), 0)
  from h join weather_observations w on w.hour_utc = h.hr and w.site_id = p_site
  where w.outdoor_temp_f is not null
  group by 1 order by 1
$$;

-- refresh_weather_load_days: same function, outdoor temps from that house.
create or replace function refresh_weather_load_days(p_from date, p_site text default 'default')
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare n integer;
begin
  with days as (
    select generate_series(p_from, (now() at time zone 'America/Chicago')::date, interval '1 day')::date d
  ),
  indoor as (
    select (minute at time zone 'America/Chicago')::date d, avg(return_temp_f) t,
           count(distinct date_trunc('hour', minute))::int hrs
    from sensor_minutes
    where site_id = p_site and return_temp_f is not null
      and minute >= (p_from::timestamp at time zone 'America/Chicago')
    group by 1
  ),
  outdoor as (
    select (hour_utc at time zone 'America/Chicago')::date d, avg(outdoor_temp_f) t, count(*)::int hrs
    from weather_observations
    where site_id = p_site and outdoor_temp_f is not null
      and hour_utc >= (p_from::timestamp at time zone 'America/Chicago')
    group by 1
  ),
  heat as (
    select (at at time zone 'America/Chicago')::date d, sum(seconds) filter (where stage = 'burn') / 60.0 m
    from furnace_samples
    where site_id = p_site and at >= (p_from::timestamp at time zone 'America/Chicago')
    group by 1
  ),
  heat_btu as (
    select (started_at at time zone 'America/Chicago')::date d, sum(delivered_btu) b
    from heat_cycles
    where site_id = p_site and started_at >= (p_from::timestamp at time zone 'America/Chicago')
    group by 1
  ),
  cool as (
    select (minute at time zone 'America/Chicago')::date d, count(*) filter (where cond_watts >= 100)::numeric m
    from energy_minutes
    where site_id = p_site and minute >= (p_from::timestamp at time zone 'America/Chicago')
    group by 1
  ),
  rows as (
    select p_site s, days.d, 'heating'::text mode, coalesce(heat.m, 0) run, i.t it, o.t ot,
           i.t - o.t dt, hb.b btu, i.hrs ih, o.hrs oh
    from days left join indoor i using (d) left join outdoor o using (d)
              left join heat using (d) left join heat_btu hb using (d)
    union all
    select p_site, days.d, 'cooling', coalesce(cool.m, 0), i.t, o.t, o.t - i.t, null, i.hrs, o.hrs
    from days left join indoor i using (d) left join outdoor o using (d) left join cool using (d)
  )
  insert into weather_load_days as w (site_id, day_local, mode, run_minutes, avg_indoor_f, avg_outdoor_f, delta_t_f, delivered_btu, indoor_hours, outdoor_hours, updated_at)
  select s, d, mode, round(run, 1), round(it, 1), round(ot, 1), round(dt, 1), round(btu), ih, oh, now() from rows
  where it is not null and ot is not null
  on conflict (site_id, day_local, mode) do update set
    run_minutes = excluded.run_minutes, avg_indoor_f = excluded.avg_indoor_f,
    avg_outdoor_f = excluded.avg_outdoor_f, delta_t_f = excluded.delta_t_f,
    delivered_btu = excluded.delivered_btu, indoor_hours = excluded.indoor_hours,
    outdoor_hours = excluded.outdoor_hours, updated_at = now();
  get diagnostics n = row_count;
  return n;
end $function$;

-- 2) Homeowner app settings and phone notifications, on the existing
--    comfort_profile table (one row per house). Comfort temp reuses the
--    existing heat_target_f column.
alter table comfort_profile add column if not exists away_heat_target_f numeric;        -- away temp
alter table comfort_profile add column if not exists notifications_enabled boolean;     -- phone notifications on/off
alter table comfort_profile add column if not exists push_subscriptions jsonb;          -- the phones signed up for them
alter table comfort_profile add column if not exists alert_state jsonb;                 -- when each alert last went out (12-hour spacing)

-- 3) Background jobs for Rex's house (Josh's jobs are unchanged).
--    Saved readings every minute, so his charts fill 24/7, app open or not:
select cron.schedule('eha-persist-rex', '* * * * *', $$
  select net.http_post(url := 'https://eha-mvp.vercel.app/api/compute/persist?site_id=rex',
                       headers := '{"Content-Type":"application/json"}'::jsonb, body := '{}'::jsonb);
$$);
--    Run time vs. weather days:
select cron.schedule('refresh-weather-load-rex', '*/30 * * * *',
  $$select public.refresh_weather_load_days(((now() at time zone 'America/Chicago')::date - 3), 'rex')$$);
--    (Rex's weather and furnace cycles are handled by the existing
--    automation-tick and heating-decode jobs, which now cover every house.)

-- 4) Logins are NOT stored in any app table. They are Supabase Auth users
-- (Authentication > Users > Add user). Then mark each one:
--   update auth.users set raw_app_meta_data = raw_app_meta_data || '{"eha_role":"admin"}'
--     where email = '<Josh''s login email>';
--   update auth.users set raw_app_meta_data = raw_app_meta_data || '{"eha_role":"owner","eha_site_id":"rex"}'
--     where email = '<Rex''s login email>';
