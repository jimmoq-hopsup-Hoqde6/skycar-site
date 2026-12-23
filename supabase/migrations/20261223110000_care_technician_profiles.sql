-- Technician profiles on quotes (#202): what a customer compares besides the price.
-- Read-only. Adds two functions; changes no table, grant, booking, payment or review.
-- Apply before deploying the screens. Until then the quote cards simply omit these details.
begin;

-- First Adelaide date in the next 60 days with at least two unbooked hours in one published window.
-- Only the date leaves the database: never other bookings, exact gaps or the published schedule.
-- Requested appointments count as busy here, so the date is not promised twice. This is guidance;
-- selection and confirmation keep their own atomic availability checks (20261115090000).
create function public.care_technician_next_available(p_expert uuid) returns date
language plpgsql stable security invoker set search_path = '' as $$
begin return (
  with bookable as (
    select e.id, e.insurance_valid_until
    from public.care_experts e
    where e.id = p_expert and e.active and exists (
      select 1 from public.care_technician_accounts a
      join public.user_roles r on r.user_id = a.user_id and r.role = 'technician'
      where a.expert_id = e.id and a.active)
  ), days as (
    select b.id, today.day + n as day
    from bookable b
    cross join (select (now() at time zone 'Australia/Adelaide')::date as day) today
    cross join generate_series(0, 60) n
    where today.day + n <= b.insurance_valid_until
  ), windows as (
    -- A dated exception replaces that day's weekly hours; with no windows it means closed.
    select d.day,
      public.care_technician_availability_offset_instant(d.day, x.starts_minute, x.starts_offset) as starts_at,
      public.care_technician_availability_offset_instant(d.day, x.ends_minute, x.ends_offset) as ends_at
    from days d join public.care_technician_availability_exception_windows x
      on x.expert_id = d.id and x.exception_date = d.day
    union all
    select d.day,
      public.care_technician_availability_wall_instant(d.day::timestamp + w.starts_minute * interval '1 minute'),
      public.care_technician_availability_wall_instant(d.day::timestamp + w.ends_minute * interval '1 minute')
    from days d join public.care_technician_availability_windows w
      on w.expert_id = d.id and w.weekday = extract(isodow from d.day)::integer
    where not exists (select 1 from public.care_technician_availability_exception_days x
      where x.expert_id = d.id and x.exception_date = d.day)
  ), busy as (
    select coalesce(range_agg(tstzrange(j.starts_at, j.ends_at, '[)')), '{}'::tstzmultirange) as booked
    from public.care_journeys j
    where j.expert_id = p_expert and j.starts_at < j.ends_at and j.ends_at > now()
      and j.state in ('booking_requested', 'scheduled', 'in_progress', 'cancellation_requested')
  )
  select min(w.day)
  from windows w cross join busy
  cross join lateral unnest(
    tstzmultirange(tstzrange(greatest(w.starts_at, now()), w.ends_at, '[)')) - busy.booked) as gap
  -- A wall time that daylight saving skips or repeats is NULL: fail closed, as booking does.
  where w.starts_at is not null and w.ends_at is not null and w.ends_at > now()
    and upper(gap) - lower(gap) >= interval '2 hours'
); end;
$$;

-- One entry per active technician, keyed by id. Completed jobs leave out refunded jobs and
-- jobs with a reported issue. Counts only: no customer, booking or payment details.
create function public.care_technician_profiles(p_experts uuid[]) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_object_agg(e.id, jsonb_build_object(
    'rating_average', reviews.average,
    'rating_count', reviews.total,
    'jobs_completed', jobs.total,
    'next_available', public.care_technician_next_available(e.id))), '{}'::jsonb)
  from public.care_experts e
  cross join lateral (
    select count(*) as total, round(avg(r.stars), 1) as average
    from public.care_technician_reviews r where r.expert_id = e.id
  ) reviews
  cross join lateral (
    select count(*) as total from public.care_journeys j
    where j.expert_id = e.id and j.state = 'completed'
      and j.completion_review_state is distinct from 'issue_reported'
      and not exists (select 1 from public.care_payment_summary(j.id) p
        where p.status in ('refunding', 'refunded'))
  ) jobs
  where e.active and e.id = any(p_experts)
$$;

revoke all on function public.care_technician_next_available(uuid), public.care_technician_profiles(uuid[])
  from public, anon, authenticated;
grant execute on function public.care_technician_next_available(uuid), public.care_technician_profiles(uuid[])
  to service_role;

commit;
