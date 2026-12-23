begin;

-- The drive to a confirmed booking: the technician says when they set off, pause, carry on and arrive, and the
-- customer sees it. The booking stays 'scheduled' until work starts. No location is collected or stored here.
create table public.care_trips (
  journey_id uuid primary key references public.care_journeys(id) on delete cascade,
  status text not null check (status in ('driving', 'paused', 'arrived')),
  set_off_at timestamptz not null,
  -- The technician's own estimate. Empty when they didn't give one, and while the trip is paused.
  expected_at timestamptz,
  arrived_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  check ((status = 'arrived') = (arrived_at is not null)),
  check (status = 'driving' or expected_at is null)
);
alter table public.care_trips enable row level security;
revoke all on public.care_trips from public, anon, authenticated, service_role;
grant select on public.care_trips to service_role;

-- Add to whatever these checks allow now, so values from other migrations are kept.
do $$
declare
  item record;
  allowed text;
begin
  for item in select * from (values
    ('care_journey_events', 'care_journey_events_type_check', 'type', array['technician_on_the_way', 'technician_arrived']),
    ('care_journey_notifications', 'care_journey_notifications_kind_check', 'kind', array['technician_on_the_way'])
  ) as v(tab, con, col, extra) loop
    select pg_get_expr(c.conbin, c.conrelid) into strict allowed from pg_constraint c
      where c.conrelid = format('public.%I', item.tab)::regclass and c.conname = item.con;
    execute format('alter table public.%I drop constraint %I, add constraint %I check ((%s) or %I = any (%L::text[]))',
      item.tab, item.con, item.con, allowed, item.col, item.extra);
  end loop;
end $$;

-- "On the way" is only worth sending while it is true.
create function public.care_drop_late_trip_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.care_journey_notifications set status = 'skipped', last_error = 'TRIP_OVER'
    where journey_id = new.journey_id and kind = 'technician_on_the_way' and status = 'pending';
  return null;
end $$;
revoke all on function public.care_drop_late_trip_email() from public, anon, authenticated, service_role;
create trigger care_drop_late_trip_email after insert on public.care_journey_events
  for each row when (new.type in ('technician_arrived', 'work_started', 'cancellation_requested', 'booking_cancelled'))
  execute function public.care_drop_late_trip_email();

-- set_off {eta_minutes}, pause {}, resume {eta_minutes}, arrive {}. eta_minutes is a whole number or null.
create function public.care_trip_command(p_actor uuid, p_key uuid, p_action text, p_id uuid, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  expert uuid;
  source_customer uuid;
  source_vehicle uuid;
  journey public.care_journeys;
  trip public.care_trips;
  prior public.care_technician_commands;
  eta jsonb := p_payload->'eta_minutes';
  expected timestamptz;
  at_time timestamptz;
  event_id bigint;
  result jsonb;
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  select e.id into expert from public.care_experts e join public.care_technician_accounts a on a.expert_id = e.id
    where a.user_id = p_actor and a.active and e.active for share of e, a;
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_key is null or p_id is null or p_payload is null or p_action is null
    or p_action not in ('set_off', 'pause', 'resume', 'arrive')
    or (p_action in ('pause', 'arrive') and p_payload <> '{}'::jsonb) then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  if p_action in ('set_off', 'resume') then
    if jsonb_typeof(p_payload) <> 'object' or eta is null or p_payload - 'eta_minutes' <> '{}'::jsonb
      or not (eta = 'null'::jsonb or eta::text ~ '^[0-9]{1,3}$') then
      raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
    if eta <> 'null'::jsonb and eta::text::integer not between 1 and 240 then
      raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  end if;

  -- The same lock order as the other technician commands: actor and key, vehicle, request, journey.
  perform pg_advisory_xact_lock(hashtextextended('care:technician-command:' || p_actor::text || ':' || p_key::text, 0));
  select r.customer_id, r.vehicle_id into source_customer, source_vehicle from public.care_requests r where r.id = p_id;
  if found then
    perform 1 from public.vehicles where id = source_vehicle and owner_id = source_customer and archived_at is null for update;
    if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
    perform 1 from public.care_requests where id = p_id for update;
  end if;
  select * into journey from public.care_journeys where id = p_id for update;
  if not found or journey.expert_id is distinct from expert then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;

  select * into prior from public.care_technician_commands where actor_id = p_actor and idempotency_key = p_key;
  if found then
    if prior.action <> p_action or prior.journey_id is distinct from p_id or prior.payload <> p_payload then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT'; end if;
    return prior.result || jsonb_build_object('replayed', true);
  end if;

  at_time := clock_timestamp();
  select * into trip from public.care_trips where journey_id = p_id;
  if journey.state <> 'scheduled'
    or (p_action = 'set_off' and (trip.journey_id is not null or journey.starts_at is null or at_time >= journey.ends_at
      or (at_time at time zone 'Australia/Adelaide')::date < (journey.starts_at at time zone 'Australia/Adelaide')::date))
    or (p_action = 'pause' and trip.status is distinct from 'driving')
    or (p_action = 'resume' and trip.status is distinct from 'paused')
    or (p_action = 'arrive' and coalesce(trip.status, '') not in ('driving', 'paused')) then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  if p_action = 'set_off' and exists (select 1 from public.care_payments p where p.journey_id = p_id and p.status <> 'held') then
    raise exception using errcode = 'P0001', message = 'PAYMENT_REQUIRED'; end if;
  if eta <> 'null'::jsonb then expected := at_time + make_interval(mins => eta::text::integer); end if;

  if p_action = 'set_off' then
    insert into public.care_trips(journey_id, status, set_off_at, expected_at, updated_at)
      values (p_id, 'driving', at_time, expected, at_time) returning * into trip;
    insert into public.care_journey_events(journey_id, type, occurred_at) values (p_id, 'technician_on_the_way', at_time) returning id into event_id;
    insert into public.care_journey_notifications(event_id, journey_id, kind) values (event_id, p_id, 'technician_on_the_way');
  elsif p_action = 'arrive' then
    update public.care_trips set status = 'arrived', expected_at = null, arrived_at = at_time, updated_at = at_time where journey_id = p_id returning * into trip;
    insert into public.care_journey_events(journey_id, type, occurred_at) values (p_id, 'technician_arrived', at_time);
  else
    -- Pausing leaves nothing in the customer's list of updates.
    update public.care_trips set status = case p_action when 'pause' then 'paused' else 'driving' end, expected_at = expected, updated_at = at_time
      where journey_id = p_id returning * into trip;
  end if;

  result := jsonb_build_object('id', p_id, 'status', trip.status, 'replayed', false);
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.trip_' || p_action, 'care_journey', p_id::text, jsonb_build_object('expert_id', expert));
  insert into public.care_technician_commands(actor_id, idempotency_key, action, journey_id, payload, result)
    values (p_actor, p_key, p_action, p_id, p_payload, result);
  return result;
end $$;
revoke all on function public.care_trip_command(uuid, uuid, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.care_trip_command(uuid, uuid, text, uuid, jsonb) to service_role;

commit;
