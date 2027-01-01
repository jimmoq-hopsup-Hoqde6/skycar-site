begin;

-- "I'm on my way" opens the job (Marcel, 2027-01-01, D-059). One tap as the technician leaves makes it their next job:
-- the customer is told and sees the trip, and the before photos open. Only one job at a time is the next one.
-- Replaces care_trip_command from 20270108090000 and one condition in care_arrival_photos from 20270102090000.
create or replace function public.care_trip_command(p_actor uuid, p_key uuid, p_action text, p_id uuid, p_payload jsonb)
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
  opens_at timestamptz;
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

  -- One trip command at a time for each technician, so two jobs can't both become the next one.
  perform pg_advisory_xact_lock(hashtextextended('care:trip:' || expert::text, 0));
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
  -- The Adelaide day of the booking, or four hours ahead for a job soon after midnight.
  opens_at := least(date_trunc('day', journey.starts_at at time zone 'Australia/Adelaide') at time zone 'Australia/Adelaide', journey.starts_at - interval '4 hours');
  -- Without a trip, 'arrive' is the technician at the door who forgot to tap. It has no closing time, so nobody is stuck there.
  if journey.state <> 'scheduled'
    or (p_action = 'set_off' and (trip.journey_id is not null or journey.starts_at is null or at_time >= journey.ends_at or at_time < opens_at))
    or (p_action = 'arrive' and (coalesce(trip.status, '') = 'arrived' or (trip.journey_id is null and (journey.starts_at is null or at_time < opens_at))))
    or (p_action = 'pause' and trip.status is distinct from 'driving')
    or (p_action = 'resume' and trip.status is distinct from 'paused') then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  if trip.journey_id is null and exists (select 1 from public.care_payments p where p.journey_id = p_id and p.status <> 'held') then
    raise exception using errcode = 'P0001', message = 'PAYMENT_REQUIRED'; end if;
  if eta <> 'null'::jsonb then expected := at_time + make_interval(mins => eta::text::integer); end if;

  -- This job is now the next one. Any other is paused: its customer sees that updates are paused, and the technician can
  -- carry on with it later. An "on the way" email to them that hasn't gone out yet waits until then.
  if p_action <> 'pause' then
    with switched as (
      update public.care_trips t set status = 'paused', expected_at = null, arrived_at = null, updated_at = at_time
        from public.care_journeys j
        where j.id = t.journey_id and j.expert_id = expert and j.state = 'scheduled' and t.journey_id <> p_id and t.status <> 'paused'
        returning t.journey_id)
    update public.care_journey_notifications n set status = 'skipped', last_error = 'TRIP_SWITCHED'
      from switched s where n.journey_id = s.journey_id and n.kind = 'technician_on_the_way' and n.status = 'pending';
  end if;

  if p_action = 'set_off' then
    insert into public.care_trips(journey_id, status, set_off_at, expected_at, updated_at)
      values (p_id, 'driving', at_time, expected, at_time) returning * into trip;
    insert into public.care_journey_events(journey_id, type, occurred_at) values (p_id, 'technician_on_the_way', at_time) returning id into event_id;
    insert into public.care_journey_notifications(event_id, journey_id, kind) values (event_id, p_id, 'technician_on_the_way');
  elsif p_action = 'arrive' then
    insert into public.care_trips(journey_id, status, set_off_at, arrived_at, updated_at) values (p_id, 'arrived', at_time, at_time, at_time)
      on conflict (journey_id) do update set status = 'arrived', expected_at = null, arrived_at = at_time, updated_at = at_time returning * into trip;
    insert into public.care_journey_events(journey_id, type, occurred_at) values (p_id, 'technician_arrived', at_time);
  else
    -- Pausing leaves nothing in the customer's list of updates.
    update public.care_trips set status = case p_action when 'pause' then 'paused' else 'driving' end, expected_at = expected, updated_at = at_time
      where journey_id = p_id returning * into trip;
    if p_action = 'resume' then
      update public.care_journey_notifications set status = 'pending', last_error = null
        where journey_id = p_id and kind = 'technician_on_the_way' and status = 'skipped' and last_error = 'TRIP_SWITCHED';
    end if;
  end if;

  result := jsonb_build_object('id', p_id, 'status', trip.status, 'replayed', false);
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.trip_' || p_action, 'care_journey', p_id::text, jsonb_build_object('expert_id', expert));
  insert into public.care_technician_commands(actor_id, idempotency_key, action, journey_id, payload, result)
    values (p_actor, p_key, p_action, p_id, p_payload, result);
  return result;
end $$;

-- Before photos open with that tap, not an hour before the appointment. Staff who record a job keep the hour.
do $patch$
declare
  definition text := pg_get_functiondef('public.care_arrival_photos(uuid,uuid,jsonb)'::regprocedure);
  was constant text := $$journey.starts_at - interval '1 hour' > clock_timestamp()$$;
  becomes constant text := $$not (exists (select 1 from public.care_trips t where t.journey_id = p_id)
    or (journey.starts_at - interval '1 hour' <= clock_timestamp()
      and exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin')))$$;
begin
  if length(definition) - length(replace(definition, was, '')) <> length(was) then raise exception 'care_arrival_photos has changed'; end if;
  execute replace(definition, was, becomes);
end $patch$;

commit;
