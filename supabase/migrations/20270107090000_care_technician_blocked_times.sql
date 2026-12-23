begin;

-- Time a technician can't take Skycar jobs: their own jobs, holidays, appointments (docs/TECHNICIAN_CALENDAR.md).
-- Usual hours and dated hours stay as they are. Blocked time is taken out of them, so changing the usual hours
-- later never loses a block, and removing a block brings the usual hours back.
--
-- New: care_technician_busy_times, care_technician_open_gaps, care_technician_block_time,
--   care_technician_open_time, care_technician_calendar.
-- Replaced (same signature, grants and results when nothing is blocked):
--   care_technician_availability_check (20261101063000): a slot over blocked time is SLOT_UNAVAILABLE.
--     Quoting, choosing a quote and confirming all go through it already (20261115090000).
--   care_expert_has_open_day (20261224100000): a day that is fully blocked isn't open, so no job is sent for it.
--   care_technician_next_available (20261223110000): leaves out blocked time, and booked fix visits.
-- A confirmed booking is never moved or cancelled by a block.

create table public.care_technician_busy_times (
  -- Chosen by the caller, so sending the same block twice saves it once.
  id uuid primary key,
  expert_id uuid not null references public.care_experts(id) on delete cascade,
  source text not null default 'skycar' check (source in ('skycar', 'google')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  check (isfinite(starts_at) and isfinite(ends_at) and ends_at > starts_at)
);
create index care_technician_busy_times_expert_idx on public.care_technician_busy_times(expert_id, ends_at);
alter table public.care_technician_busy_times enable row level security;
revoke all on public.care_technician_busy_times from public, anon, authenticated, service_role;
grant select, insert, delete on public.care_technician_busy_times to service_role;

-- What is left of the published hours between two Adelaide dates once blocked time is taken out. Bookings are
-- not taken out here. A wall time that daylight saving skips or repeats is NULL: that window is left out.
create function public.care_technician_open_gaps(p_expert uuid, p_from date, p_to date)
returns table (day date, starts_at timestamptz, ends_at timestamptz)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
begin return query
  with days as (
    select d::date as day from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
  ), windows as (
    select d.day,
      public.care_technician_availability_offset_instant(d.day, x.starts_minute, x.starts_offset) as opens,
      public.care_technician_availability_offset_instant(d.day, x.ends_minute, x.ends_offset) as closes
    from days d join public.care_technician_availability_exception_windows x
      on x.expert_id = p_expert and x.exception_date = d.day
    union all
    select d.day,
      public.care_technician_availability_wall_instant(d.day::timestamp + w.starts_minute * interval '1 minute'),
      public.care_technician_availability_wall_instant(d.day::timestamp + w.ends_minute * interval '1 minute')
    from days d join public.care_technician_availability_windows w
      on w.expert_id = p_expert and w.weekday = extract(isodow from d.day)::integer
    where not exists (select 1 from public.care_technician_availability_exception_days x
      where x.expert_id = p_expert and x.exception_date = d.day)
  )
  select w.day, lower(gap), upper(gap)
  from windows w
  cross join lateral (
    select coalesce(range_agg(tstzrange(b.starts_at, b.ends_at, '[)')), '{}'::tstzmultirange) as taken
    from public.care_technician_busy_times b
    where b.expert_id = p_expert and b.starts_at < w.closes and b.ends_at > w.opens
  ) busy
  cross join lateral unnest(tstzmultirange(tstzrange(w.opens, w.closes, '[)')) - busy.taken) as gap
  where w.opens is not null and w.closes is not null and w.closes > w.opens;
end $$;

create or replace function public.care_technician_availability_check(p_expert_id uuid, p_starts timestamptz, p_ends timestamptz)
returns text
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  local_day date;
  covered boolean;
begin
  if current_user <> 'service_role' then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  if p_expert_id is null or p_starts is null or p_ends is null
    or not isfinite(p_starts) or not isfinite(p_ends) or p_ends <= p_starts then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
  end if;
  if not exists(select 1 from public.care_technician_availability where expert_id = p_expert_id) then
    return 'AVAILABILITY_REQUIRED';
  end if;
  -- 20270107090000: blocked time closes the slot, whatever the published hours say.
  if exists(select 1 from public.care_technician_busy_times b
            where b.expert_id = p_expert_id and b.starts_at < p_ends and b.ends_at > p_starts) then
    return 'SLOT_UNAVAILABLE';
  end if;
  local_day := (p_starts at time zone 'Australia/Adelaide')::date;
  if exists(select 1 from public.care_technician_availability_exception_days
            where expert_id = p_expert_id and exception_date = local_day) then
    select exists(
      select 1 from public.care_technician_availability_exception_windows w
      where w.expert_id = p_expert_id and w.exception_date = local_day
        and public.care_technician_availability_offset_instant(w.exception_date, w.starts_minute, w.starts_offset) <= p_starts
        and public.care_technician_availability_offset_instant(w.exception_date, w.ends_minute, w.ends_offset) >= p_ends
    ) into covered;
  else
    select exists(
      select 1 from public.care_technician_availability_windows w
      where w.expert_id = p_expert_id and w.weekday = extract(isodow from local_day)::integer
        and public.care_technician_availability_wall_instant(local_day::timestamp + w.starts_minute * interval '1 minute') <= p_starts
        and public.care_technician_availability_wall_instant(local_day::timestamp + w.ends_minute * interval '1 minute') >= p_ends
    ) into covered;
  end if;
  return case when covered then 'AVAILABLE' else 'SLOT_UNAVAILABLE' end;
end;
$$;

-- At least 15 minutes left, the shortest window a technician can publish.
create or replace function public.care_expert_has_open_day(p_expert_id uuid, p_from date, p_to date) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.care_technician_open_gaps(p_expert_id, p_from, p_to) g
    where g.ends_at - g.starts_at >= interval '15 minutes');
$$;

create or replace function public.care_technician_next_available(p_expert uuid) returns date
language plpgsql stable security invoker set search_path = '' as $$
begin return (
  with bookable as (
    select e.id, (now() at time zone 'Australia/Adelaide')::date as today, e.insurance_valid_until
    from public.care_experts e
    where e.id = p_expert and e.active and exists (
      select 1 from public.care_technician_accounts a
      join public.user_roles r on r.user_id = a.user_id and r.role = 'technician'
      where a.expert_id = e.id and a.active)
  ), busy as (
    select coalesce(range_agg(tstzrange(t.starts_at, t.ends_at, '[)')), '{}'::tstzmultirange) as booked
    from (
      select j.starts_at, j.ends_at from public.care_journeys j
      where j.expert_id = p_expert and j.state in ('booking_requested', 'scheduled', 'in_progress', 'cancellation_requested')
      union all
      select p.starts_at, p.ends_at from public.care_work_problems p join public.care_journeys j on j.id = p.journey_id
      where j.expert_id = p_expert and p.status = 'booked'
    ) t where t.starts_at < t.ends_at and t.ends_at > now()
  )
  select min(g.day)
  from bookable b
  cross join lateral public.care_technician_open_gaps(b.id, b.today, least(b.today + 60, b.insurance_valid_until)) g
  cross join busy
  cross join lateral unnest(
    tstzmultirange(tstzrange(greatest(g.starts_at, now()), g.ends_at, '[)')) - busy.booked) as gap
  where g.ends_at > now() and upper(gap) - lower(gap) >= interval '2 hours'
); end;
$$;

-- The technician's own linked, active profile. Everything below works on that one only.
create function public.care_technician_own_expert(p_actor uuid) returns uuid
language plpgsql stable security invoker set search_path = '' as $$
declare expert uuid;
begin
  if current_user <> 'service_role' or p_actor is null
    or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  select a.expert_id into expert from public.care_technician_accounts a join public.care_experts e on e.id = a.expert_id
    where a.user_id = p_actor and a.active and e.active;
  if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  return expert;
end $$;

-- Blocks whole days (no times), or one part of one day. Dates and times are Adelaide's.
create function public.care_technician_block_time(p_actor uuid, p_id uuid, p_from date, p_to date, p_starts time default null, p_ends time default null)
returns void
language plpgsql volatile security invoker set search_path = '' as $$
declare
  expert uuid := public.care_technician_own_expert(p_actor);
  today date := (clock_timestamp() at time zone 'Australia/Adelaide')::date;
  starts timestamptz; ends timestamptz; prior public.care_technician_busy_times;
begin
  if p_id is null or p_from is null or p_to is null or p_from < today or p_to < p_from or p_to > today + 548 or p_to - p_from > 366
    or (p_starts is null) <> (p_ends is null) or (p_starts is not null and (p_from <> p_to or p_ends < p_starts + interval '15 minutes' or p_ends <= p_starts)) then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
  end if;
  starts := (p_from + coalesce(p_starts, time '00:00')) at time zone 'Australia/Adelaide';
  ends := (case when p_ends is null then (p_to + 1)::timestamp else p_from + p_ends end) at time zone 'Australia/Adelaide';
  if ends <= starts then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  -- The lock confirming a booking takes before it checks these hours, so the two can't cross.
  perform pg_advisory_xact_lock(hashtextextended('care:technician-availability-schedule:' || expert::text, 0));
  select * into prior from public.care_technician_busy_times where id = p_id;
  if found then
    if prior.expert_id <> expert or prior.source <> 'skycar' or prior.starts_at <> starts or prior.ends_at <> ends then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT';
    end if;
    return;
  end if;
  if (select count(*) from public.care_technician_busy_times where expert_id = expert and source = 'skycar' and ends_at > clock_timestamp()) >= 300 then
    raise exception using errcode = 'P0001', message = 'TOO_MANY_BLOCKS';
  end if;
  insert into public.care_technician_busy_times(id, expert_id, starts_at, ends_at) values (p_id, expert, starts, ends);
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.technician_time_blocked', 'care_expert', expert::text, jsonb_build_object('starts_at', starts, 'ends_at', ends));
end $$;

-- Takes a block away, or with a date only that day of it (one day back from a holiday). Doing it twice is fine.
create function public.care_technician_open_time(p_actor uuid, p_id uuid, p_date date default null) returns void
language plpgsql volatile security invoker set search_path = '' as $$
declare
  expert uuid := public.care_technician_own_expert(p_actor);
  block public.care_technician_busy_times;
  day_starts timestamptz := p_date::timestamp at time zone 'Australia/Adelaide';
  day_ends timestamptz := (p_date + 1)::timestamp at time zone 'Australia/Adelaide';
begin
  if p_id is null then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('care:technician-availability-schedule:' || expert::text, 0));
  select * into block from public.care_technician_busy_times where id = p_id and expert_id = expert and source = 'skycar';
  if not found or (p_date is not null and (block.ends_at <= day_starts or block.starts_at >= day_ends)) then return; end if;
  delete from public.care_technician_busy_times where id = p_id;
  if p_date is not null then
    -- The first part left keeps the id, so repeating this request finds nothing more to open.
    insert into public.care_technician_busy_times(id, expert_id, starts_at, ends_at)
      select case when row_number() over (order by part.starts) = 1 then p_id else gen_random_uuid() end, expert, part.starts, part.ends
      from (values (block.starts_at, day_starts), (day_ends, block.ends_at)) as part(starts, ends) where part.ends > part.starts;
  end if;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.technician_time_opened', 'care_expert', expert::text, jsonb_build_object('starts_at', block.starts_at, 'ends_at', block.ends_at, 'date', p_date));
end $$;

-- Day by day from today: hours still open, blocked time and Skycar jobs. Times are Adelaide's, '24:00' is midnight
-- at the end of the day. Only this technician's jobs, with no customer details.
create function public.care_technician_calendar(p_actor uuid, p_days integer) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  expert uuid := public.care_technician_own_expert(p_actor);
  today date := (clock_timestamp() at time zone 'Australia/Adelaide')::date;
begin
  if p_days is null or p_days not between 1 and 92 then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  return (
    with days as (
      select n, today + n as day, (today + n)::timestamp at time zone 'Australia/Adelaide' as starts, (today + n + 1)::timestamp at time zone 'Australia/Adelaide' as ends
      from generate_series(0, p_days - 1) n
    ), jobs as (
      select j.id, case j.state when 'booking_requested' then 'requested' else 'booked' end as kind, j.starts_at, j.ends_at
        from public.care_journeys j
        where j.expert_id = expert and j.state in ('booking_requested', 'scheduled', 'in_progress', 'cancellation_requested')
      union all
      select p.journey_id, 'fix', p.starts_at, p.ends_at
        from public.care_work_problems p join public.care_journeys j on j.id = p.journey_id
        where j.expert_id = expert and p.status = 'booked'
      union all
      select q.journey_id, 'offered', q.starts_at, q.ends_at
        from public.care_reviewed_quotes q join public.care_journeys j on j.id = q.journey_id
        where q.expert_id = expert and q.status = 'issued' and q.expires_at > clock_timestamp() and j.state = 'quotes_ready'
    ), gaps as (
      select g.day, lower(gap) as starts, upper(gap) as ends
      from public.care_technician_open_gaps(expert, today, today + p_days - 1) g
      cross join lateral (
        select coalesce(range_agg(tstzrange(j.starts_at, j.ends_at, '[)')), '{}'::tstzmultirange) as taken from jobs j
        where j.kind <> 'offered' and j.starts_at < j.ends_at and j.starts_at < g.ends_at and j.ends_at > g.starts_at
      ) booked
      cross join lateral unnest(tstzmultirange(tstzrange(g.starts_at, g.ends_at, '[)')) - booked.taken) gap
    )
    select jsonb_build_object(
      'today', today,
      'published', exists (select 1 from public.care_technician_availability where expert_id = expert),
      'days', jsonb_agg(jsonb_build_object(
        'date', d.day,
        'works', case when exists (select 1 from public.care_technician_availability_exception_days x where x.expert_id = expert and x.exception_date = d.day)
          then exists (select 1 from public.care_technician_availability_exception_windows x where x.expert_id = expert and x.exception_date = d.day)
          else exists (select 1 from public.care_technician_availability_windows w where w.expert_id = expert and w.weekday = extract(isodow from d.day)::integer) end,
        'open', coalesce((select jsonb_agg(jsonb_build_object('starts', to_char(g.starts at time zone 'Australia/Adelaide', 'HH24:MI'),
            'ends', to_char(g.ends at time zone 'Australia/Adelaide', 'HH24:MI')) order by g.starts)
          from gaps g where g.day = d.day), '[]'::jsonb),
        'blocks', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'source', b.source,
            'starts', case when b.starts_at <= d.starts then '00:00' else to_char(b.starts_at at time zone 'Australia/Adelaide', 'HH24:MI') end,
            'ends', case when b.ends_at >= d.ends then '24:00' else to_char(b.ends_at at time zone 'Australia/Adelaide', 'HH24:MI') end)
            order by b.starts_at, b.id)
          from public.care_technician_busy_times b where b.expert_id = expert and b.starts_at < d.ends and b.ends_at > d.starts), '[]'::jsonb),
        'jobs', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'kind', j.kind,
            'starts', case when j.starts_at <= d.starts then '00:00' else to_char(j.starts_at at time zone 'Australia/Adelaide', 'HH24:MI') end,
            'ends', case when j.ends_at >= d.ends then '24:00' else to_char(j.ends_at at time zone 'Australia/Adelaide', 'HH24:MI') end)
            order by j.starts_at, j.id)
          from jobs j where j.starts_at < d.ends and j.ends_at > d.starts), '[]'::jsonb)
      ) order by d.day))
    from days d);
end $$;

revoke all on function public.care_technician_open_gaps(uuid, date, date), public.care_technician_own_expert(uuid),
  public.care_technician_block_time(uuid, uuid, date, date, time, time), public.care_technician_open_time(uuid, uuid, date),
  public.care_technician_calendar(uuid, integer) from public, anon, authenticated;
grant execute on function public.care_technician_open_gaps(uuid, date, date), public.care_technician_own_expert(uuid),
  public.care_technician_block_time(uuid, uuid, date, date, time, time), public.care_technician_open_time(uuid, uuid, date),
  public.care_technician_calendar(uuid, integer) to service_role;

commit;
