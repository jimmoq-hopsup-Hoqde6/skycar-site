begin;

-- Rain forecasts for bookings. One saved forecast per postcode, and one alert per appointment time to the customer and
-- the technician when rain is likely in the next two days. No customer details are stored here.
create table public.care_weather_forecasts (
  postcode text primary key check (postcode ~ '^[0-9]{4}$'),
  periods jsonb not null check (jsonb_typeof(periods) = 'array' and jsonb_array_length(periods) between 1 and 60),
  checked_at timestamptz not null default clock_timestamp()
);
create table public.care_rain_alerts (
  journey_id uuid not null references public.care_journeys(id) on delete cascade,
  starts_at timestamptz not null,
  chance integer check (chance between 0 and 100),
  mm numeric(6, 1) not null check (mm >= 0),
  created_at timestamptz not null default clock_timestamp(),
  primary key (journey_id, starts_at)
);
alter table public.care_weather_forecasts enable row level security;
alter table public.care_rain_alerts enable row level security;
revoke all on public.care_weather_forecasts, public.care_rain_alerts from public, anon, authenticated, service_role;
grant select on public.care_weather_forecasts, public.care_rain_alerts to service_role;

create function public.care_save_weather_forecast(p_postcode text, p_periods jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.care_weather_forecasts(postcode, periods) values (p_postcode, p_periods)
  on conflict (postcode) do update set periods = excluded.periods, checked_at = clock_timestamp();
$$;

-- Confirmed bookings in the next 48 hours whose current time has had no alert yet.
create function public.care_rain_watch(p_limit integer)
returns table(journey_id uuid, postcode text, starts_at timestamptz, ends_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select j.id, j.customer_details->>'postcode', j.starts_at, j.ends_at
  from public.care_journeys j
  where j.state = 'scheduled' and j.starts_at > clock_timestamp() and j.starts_at <= clock_timestamp() + interval '48 hours'
    and j.customer_details->>'postcode' ~ '^[0-9]{4}$'
    and not exists (select 1 from public.care_rain_alerts a where a.journey_id = j.id and a.starts_at = j.starts_at)
    and not exists (select 1 from public.care_payment_summary(j.id) s where s.status in ('refunding', 'refunded'))
  order by j.starts_at, j.id
  limit least(greatest(p_limit, 0), 500);
$$;

-- These extend whatever each check allows today, so they don't undo another update's additions.
do $$
declare
  current_check text;
begin
  select pg_get_expr(conbin, conrelid) into strict current_check from pg_constraint
    where conrelid = 'public.care_journey_events'::regclass and conname = 'care_journey_events_type_check';
  execute 'alter table public.care_journey_events drop constraint care_journey_events_type_check';
  execute format('alter table public.care_journey_events add constraint care_journey_events_type_check check ((%s) or type = ''rain_expected'')', current_check);

  select pg_get_expr(conbin, conrelid) into strict current_check from pg_constraint
    where conrelid = 'public.care_journey_notifications'::regclass and conname = 'care_journey_notifications_kind_check';
  execute 'alter table public.care_journey_notifications drop constraint care_journey_notifications_kind_check';
  execute format('alter table public.care_journey_notifications add constraint care_journey_notifications_kind_check check ((%s) or kind in (''rain_expected'', ''rain_expected_technician''))', current_check);

  -- The two emails share one event, which allows one email each, so the technician's is not tied to it.
  select pg_get_expr(conbin, conrelid) into strict current_check from pg_constraint
    where conrelid = 'public.care_journey_notifications'::regclass and conname = 'care_journey_notifications_recipient_check';
  execute 'alter table public.care_journey_notifications drop constraint care_journey_notifications_recipient_check';
  execute format('alter table public.care_journey_notifications add constraint care_journey_notifications_recipient_check check (case kind '
    || 'when ''rain_expected'' then expert_id is null and event_id is not null '
    || 'when ''rain_expected_technician'' then expert_id is not null and event_id is null else (%s) end)', current_check);
end $$;

-- True when this is a new alert. Quietly does nothing when the booking was moved, cancelled, started or refunded.
create function public.care_record_rain_alert(p_id uuid, p_starts_at timestamptz, p_chance integer, p_mm numeric) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  journey public.care_journeys;
  event_id bigint;
begin
  select * into journey from public.care_journeys where id = p_id for update;
  if not found or journey.state <> 'scheduled' or journey.starts_at is distinct from p_starts_at
    or journey.starts_at <= clock_timestamp() or journey.starts_at > clock_timestamp() + interval '48 hours'
    or exists (select 1 from public.care_payment_summary(p_id) s where s.status in ('refunding', 'refunded')) then
    return false; end if;
  insert into public.care_rain_alerts(journey_id, starts_at, chance, mm) values (p_id, p_starts_at, p_chance, p_mm) on conflict do nothing;
  if not found then return false; end if;
  insert into public.care_journey_events(journey_id, type) values (p_id, 'rain_expected') returning id into event_id;
  insert into public.care_journey_notifications(event_id, journey_id, kind) values (event_id, p_id, 'rain_expected');
  if journey.expert_id is not null then
    insert into public.care_journey_notifications(journey_id, kind, expert_id) values (p_id, 'rain_expected_technician', journey.expert_id);
  end if;
  return true;
end $$;

revoke all on function public.care_save_weather_forecast(text, jsonb), public.care_rain_watch(integer),
  public.care_record_rain_alert(uuid, timestamptz, integer, numeric) from public, anon, authenticated;
grant execute on function public.care_save_weather_forecast(text, jsonb), public.care_rain_watch(integer),
  public.care_record_rain_alert(uuid, timestamptz, integer, numeric) to service_role;

-- As in 20261225110000, plus the rain alerts: nothing is sent once the booking is off, under way or moved to another time.
create or replace function public.care_claim_journey_notifications(p_limit integer)
returns table(id uuid, kind text, journey_id uuid, attempts integer, email text, service text, starts_at timestamptz, ends_at timestamptz)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'VALIDATION_FAILED'; end if;
  return query
  with due as (
    select n.id from public.care_journey_notifications n
    where (n.status = 'pending' and n.available_at <= clock_timestamp())
       or (n.status = 'sending' and n.claimed_at < clock_timestamp() - interval '10 minutes')
    order by n.available_at, n.id
    limit p_limit
    for update skip locked
  ), claimed as (
    update public.care_journey_notifications n
    set status = 'sending', claimed_at = clock_timestamp(), attempts = least(n.attempts + 1, 20)
    from due where n.id = due.id
    returning n.id, n.kind, n.journey_id, n.attempts, n.created_at, n.expert_id
  )
  select c.id, c.kind, c.journey_id, c.attempts,
    case when c.kind = 'job_invited' then (
      select t.email::text from public.care_technician_invitations i
      join public.care_technician_accounts a on a.expert_id = i.expert_id and a.active
      join auth.users t on t.id = a.user_id
      where i.journey_id = c.journey_id and i.expert_id = c.expert_id and i.active
        and j.expert_id is null and j.state in ('review','quotes_ready'))
    when c.kind in ('fix_needed', 'fix_booked') then (
      -- Nothing is sent once the visit was called off, moved on or handed to staff.
      select t.email::text from public.care_technician_accounts a join auth.users t on t.id = a.user_id
      where a.expert_id = c.expert_id and a.active and j.expert_id = c.expert_id
        and visit.status = case c.kind when 'fix_needed' then 'needs_time' else 'booked' end)
    when c.kind in ('rain_expected', 'rain_expected_technician') and not (j.state = 'scheduled' and j.starts_at > clock_timestamp()
      and exists (select 1 from public.care_rain_alerts a where a.journey_id = j.id and a.starts_at = j.starts_at)) then null
    when c.kind = 'rain_expected_technician' then (
      select t.email::text from public.care_technician_accounts a join auth.users t on t.id = a.user_id
      where a.expert_id = c.expert_id and a.active and j.expert_id = c.expert_id)
    when c.kind = 'fix_time_offered' and visit.status is distinct from 'time_offered' then null
    else coalesce(u.email::text, g.payload->>'email') end as email,
    coalesce(r.service, g.payload->>'service') as service,
    case when c.kind like 'fix%' then visit.starts_at else j.starts_at end,
    case when c.kind like 'fix%' then visit.ends_at else j.ends_at end
  from claimed c
  join public.care_journeys j on j.id = c.journey_id
  left join public.care_work_problems visit on visit.journey_id = c.journey_id and visit.status <> 'closed'
  left join public.care_requests r on r.id = j.account_request_id
  left join auth.users u on u.id = r.customer_id
  left join public.care_guest_requests g on g.id = j.guest_request_id
  order by c.created_at, c.id;
end $$;

commit;
