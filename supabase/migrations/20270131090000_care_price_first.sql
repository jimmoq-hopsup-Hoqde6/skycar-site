begin;

-- Price first, then the day and time (D-034, docs/QUICK_QUOTES.md).
--
-- 1. A technician's quote can be a price only. It can be chosen for 7 days.
-- 2. The customer chooses it, and the two agree on a time: one offers, the other accepts or offers another.
-- 3. Accepting confirms the booking at once, so nobody at Skycar has to. Paying comes next, as before.
-- Replaced: care_technician_job_command (a price without a time is new, the rest is unchanged), care_assert_expert_slot_available
-- (no time yet: only the technician is checked). One condition is changed inside care_dispatch_job.

alter table public.care_reviewed_quotes alter column starts_at drop not null, alter column ends_at drop not null,
  add constraint care_reviewed_quotes_time_pair check ((starts_at is null) = (ends_at is null));

create or replace function public.care_assert_expert_slot_available(p_expert_id uuid, p_starts timestamptz, p_ends timestamptz)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  outcome text;
begin
  if current_user <> 'service_role' then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  if p_expert_id is null or (p_starts is null) <> (p_ends is null) then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
  end if;
  if not exists(
    select 1 from public.care_technician_accounts a
    join public.user_roles r on r.user_id = a.user_id and r.role = 'technician'
    where a.expert_id = p_expert_id and a.active
  ) then
    -- Linked before but now inactive or without the technician role: the existing "expert unavailable"
    -- answer (same code the selection guard and the technician RPCs already use). Never linked: the
    -- expert cannot be booked until a technician login is linked.
    if exists(select 1 from public.care_technician_accounts a where a.expert_id = p_expert_id) then
      raise exception using errcode = 'P0001', message = 'EXPERT_UNAVAILABLE';
    end if;
    raise exception using errcode = 'P0001', message = 'EXPERT_ACCOUNT_REQUIRED';
  end if;
  -- 20270131090000: a chosen price without a time. The time is checked when they agree on it (care_time_accept).
  if p_starts is null then
    if exists(select 1 from public.care_experts e where e.id = p_expert_id
      and e.insurance_valid_until >= (clock_timestamp() at time zone 'Australia/Adelaide')::date) then return; end if;
    raise exception using errcode = 'P0001', message = 'EXPERT_UNAVAILABLE';
  end if;
  outcome := public.care_technician_availability_check(p_expert_id, p_starts, p_ends);
  if outcome = 'AVAILABLE' then
    return;
  elsif outcome = 'AVAILABILITY_REQUIRED' then
    raise exception using errcode = 'P0001', message = 'AVAILABILITY_REQUIRED';
  end if;
  raise exception using errcode = 'P0001', message = 'AVAILABILITY_SLOT_UNAVAILABLE';
end;
$$;

create or replace function public.care_technician_job_command(p_actor uuid,p_key uuid,p_action text,p_id uuid,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  expert public.care_experts; prior public.care_technician_commands; journey public.care_journeys;
  source_customer uuid; source_vehicle uuid; source_service text; at_time timestamptz;
  expires_time timestamptz; start_time timestamptz; end_time timestamptz; scope_summary text; quote_id uuid; result jsonb;
begin
  if current_user<>'service_role' or p_actor is null or not exists(select 1 from public.user_roles where user_id=p_actor and role='technician') then
    raise exception using errcode='P0001',message='FORBIDDEN'; end if;
  select e.* into expert from public.care_experts e join public.care_technician_accounts a on a.expert_id=e.id
    where a.user_id=p_actor and a.active and e.active for share of e,a;
  if not found then raise exception using errcode='P0001',message='FORBIDDEN'; end if;
  if p_key is null or p_id is null or p_action is null or p_action not in ('quote','decline') or p_payload is null or jsonb_typeof(p_payload)<>'object' then
    raise exception using errcode='P0001',message='VALIDATION_FAILED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('care:technician-command:'||p_actor::text||':'||p_key::text,0));
  select r.customer_id,r.vehicle_id,r.service into source_customer,source_vehicle,source_service
    from public.care_requests r where r.id=p_id;
  if found then
    perform 1 from public.vehicles where id=source_vehicle and owner_id=source_customer and archived_at is null for update;
    if not found then raise exception using errcode='P0001',message='NOT_FOUND'; end if;
    perform 1 from public.care_requests where id=p_id for update;
  else
    select payload->>'service' into source_service from public.care_guest_requests where id=p_id;
    if not found then raise exception using errcode='P0001',message='NOT_FOUND'; end if;
  end if;
  -- Replay after own decline is valid; role/link/source still have to be current.
  select * into prior from public.care_technician_commands where actor_id=p_actor and idempotency_key=p_key;
  if found then
    if prior.action<>p_action or prior.journey_id is distinct from p_id or prior.payload<>p_payload then
      raise exception using errcode='P0001',message='IDEMPOTENCY_CONFLICT'; end if;
    return prior.result||jsonb_build_object('replayed',true);
  end if;
  select * into journey from public.care_journeys where id=p_id for update;
  if not found or not exists(select 1 from public.care_technician_invitations where journey_id=p_id and expert_id=expert.id and active) then
    raise exception using errcode='P0001',message='NOT_FOUND'; end if;
  if journey.state not in ('review','quotes_ready') or journey.expert_id is not null then
    raise exception using errcode='P0001',message='INVALID_TRANSITION'; end if;
  if not source_service=any(expert.services) or not (journey.customer_details->>'postcode')=any(expert.postcodes) or
    expert.insurance_valid_until<(clock_timestamp() at time zone 'Australia/Adelaide')::date then
    raise exception using errcode='P0001',message='EXPERT_UNAVAILABLE'; end if;
  at_time:=clock_timestamp();
  if p_action='decline' then
    if p_payload<>'{}'::jsonb then raise exception using errcode='P0001',message='VALIDATION_FAILED'; end if;
    update public.care_technician_invitations set active=false,updated_at=at_time where journey_id=p_id and expert_id=expert.id;
    select * into journey from public.care_journeys where id=p_id;
  elsif not p_payload ? 'starts_at' then
    -- 20270131090000: a price without a day or time. They agree on that after the customer has chosen (care_time_offers).
    if not (p_payload ?& array['scope_summary','total_price_cents']) or p_payload-array['scope_summary','total_price_cents']<>'{}'::jsonb or
      jsonb_typeof(p_payload->'scope_summary') is distinct from 'string' or jsonb_typeof(p_payload->'total_price_cents') is distinct from 'number' then
      raise exception using errcode='P0001',message='VALIDATION_FAILED'; end if;
    scope_summary:=btrim(p_payload->>'scope_summary');
    if (p_payload->>'total_price_cents') !~ '^[0-9]+$' or length(scope_summary) not between 10 and 2000 or
      (p_payload->>'total_price_cents')::numeric not between 1 and 100000000 then
      raise exception using errcode='P0001',message='VALIDATION_FAILED'; end if;
    update public.care_reviewed_quotes set status='superseded' where journey_id=p_id and expert_id=expert.id and status='issued';
    insert into public.care_reviewed_quotes(journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,expires_at,submitted_by_technician)
      values(p_id,expert.id,expert.business_name,expert.description,scope_summary,(p_payload->>'total_price_cents')::integer,at_time+interval '7 days',p_actor) returning id into quote_id;
    update public.care_journeys set state='quotes_ready',revision=revision+1,updated_at=at_time where id=p_id returning * into journey;
    update public.care_requests set quote_state='issued',updated_at=at_time where id=p_id;
    insert into public.care_journey_events(journey_id,type,occurred_at) values(p_id,'quote_issued',at_time);
  else
    if not (p_payload ?& array['scope_summary','total_price_cents','expires_at','starts_at','ends_at']) or
      p_payload-array['scope_summary','total_price_cents','expires_at','starts_at','ends_at']<>'{}'::jsonb or
      jsonb_typeof(p_payload->'scope_summary') is distinct from 'string' or jsonb_typeof(p_payload->'total_price_cents') is distinct from 'number' or
      jsonb_typeof(p_payload->'expires_at') is distinct from 'string' or jsonb_typeof(p_payload->'starts_at') is distinct from 'string' or
      jsonb_typeof(p_payload->'ends_at') is distinct from 'string' then
      raise exception using errcode='P0001',message='VALIDATION_FAILED'; end if;
    expires_time:=(p_payload->>'expires_at')::timestamptz; start_time:=(p_payload->>'starts_at')::timestamptz; end_time:=(p_payload->>'ends_at')::timestamptz;
    scope_summary:=btrim(p_payload->>'scope_summary');
    if (p_payload->>'total_price_cents') !~ '^[0-9]+$' or length(scope_summary) not between 10 and 2000 or
      (p_payload->>'total_price_cents')::numeric not between 1 and 100000000 or
      p_payload->>'expires_at' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt ][0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?([Zz]|[+-][0-9]{2}:[0-9]{2})$' or
      p_payload->>'starts_at' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt ][0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?([Zz]|[+-][0-9]{2}:[0-9]{2})$' or
      p_payload->>'ends_at' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt ][0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?([Zz]|[+-][0-9]{2}:[0-9]{2})$' or
      not isfinite(expires_time) or not isfinite(start_time) or not isfinite(end_time) or
      expires_time<=at_time or expires_time>start_time or start_time<=at_time or end_time<=start_time or end_time-start_time>interval '7 days' then
      raise exception using errcode='P0001',message='VALIDATION_FAILED'; end if;
    if expert.insurance_valid_until<(end_time at time zone 'Australia/Adelaide')::date then
      raise exception using errcode='P0001',message='EXPERT_UNAVAILABLE'; end if;
    -- 20261115090000: the quoted slot must be inside this expert's published availability.
    perform public.care_assert_expert_slot_available(expert.id,start_time,end_time);
    update public.care_reviewed_quotes set status='superseded' where journey_id=p_id and expert_id=expert.id and status='issued';
    insert into public.care_reviewed_quotes(journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,expires_at,starts_at,ends_at,submitted_by_technician)
      values(p_id,expert.id,expert.business_name,expert.description,scope_summary,(p_payload->>'total_price_cents')::integer,expires_time,start_time,end_time,p_actor) returning id into quote_id;
    update public.care_journeys set state='quotes_ready',revision=revision+1,updated_at=at_time where id=p_id returning * into journey;
    update public.care_requests set quote_state='issued',updated_at=at_time where id=p_id;
    insert into public.care_journey_events(journey_id,type,occurred_at) values(p_id,'quote_issued',at_time);
  end if;
  result:=jsonb_build_object('id',p_id,'action',p_action,'state',journey.state,'quote_id',quote_id,'replayed',false);
  insert into public.audit_events(actor_user_id,action,resource_type,resource_id,metadata)
    values(p_actor,'care.technician_'||p_action,'care_journey',p_id::text,jsonb_build_object('expert_id',expert.id,'quote_id',quote_id));
  insert into public.care_technician_commands(actor_id,idempotency_key,action,journey_id,payload,result) values(p_actor,p_key,p_action,p_id,p_payload,result);
  return result;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
  raise exception using errcode='P0001',message='VALIDATION_FAILED';
end; $$;

-- A saved technician's price without a time also keeps the job theirs. Changed in place, so other changes to it are kept.
do $patch$
declare
  definition text := pg_get_functiondef('public.care_dispatch_job(uuid,text[])'::regprocedure);
  old_condition constant text := 'and q.starts_at > clock_timestamp()';
begin
  if (length(definition) - length(replace(definition, old_condition, ''))) <> length(old_condition) then raise exception 'care_dispatch_job has changed'; end if;
  execute replace(definition, old_condition, 'and coalesce(q.starts_at > clock_timestamp(), true)');
end $patch$;

-- No booking without a time, whoever confirms it.
create function public.care_booking_needs_time() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
end $$;
create trigger care_booking_needs_time before update of state on public.care_journeys
  for each row when (new.state = 'scheduled' and old.state = 'booking_requested' and new.starts_at is null)
  execute function public.care_booking_needs_time();

create table public.care_time_offers (
  -- Made up by the sender's page, so a repeated offer is saved once.
  id uuid primary key,
  journey_id uuid not null references public.care_journeys(id) on delete cascade,
  expert_id uuid not null references public.care_experts(id) on delete cascade,
  offered_by text not null check (offered_by in ('customer', 'technician')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'open' check (status in ('open', 'replaced', 'accepted')),
  created_at timestamptz not null default clock_timestamp(),
  check (ends_at > starts_at and ends_at - starts_at <= interval '10 hours')
);
create unique index care_time_offers_one_open_idx on public.care_time_offers(journey_id) where status = 'open';
create index care_time_offers_journey_idx on public.care_time_offers(journey_id, created_at);
alter table public.care_time_offers enable row level security;
revoke all on public.care_time_offers from public, anon, authenticated, service_role;
grant select on public.care_time_offers to service_role;

-- The chosen technician, once this person is shown to be the booking's customer or that technician. Locks the booking in the
-- shared order: request, then journey.
create function public.care_time_party(p_role text, p_actor uuid, p_guest_key uuid, p_journey uuid) returns public.care_journeys
language plpgsql volatile security definer set search_path = '' as $$
declare
  journey public.care_journeys;
begin
  if p_role is null or p_role not in ('customer', 'technician') then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  perform 1 from public.care_requests where id = p_journey for update;
  select * into journey from public.care_journeys where id = p_journey for update;
  if journey.expert_id is null then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  perform public.care_message_expert(p_role, p_actor, p_guest_key, p_journey, journey.expert_id);
  return journey;
end $$;

-- Refuses a time that has passed, is too far away, is not covered by the insurance, or meets another booked job. Usual hours and
-- blocked times are not checked: the technician has to agree to every time themselves.
create function public.care_time_check(p_journey public.care_journeys, p_starts timestamptz, p_ends timestamptz) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_starts <= clock_timestamp() or p_starts > clock_timestamp() + interval '90 days' then
    raise exception using errcode = 'P0001', message = 'TIME_PASSED'; end if;
  if not exists (select 1 from public.care_experts e where e.id = p_journey.expert_id and e.active
      and e.insurance_valid_until >= (p_ends at time zone 'Australia/Adelaide')::date) then
    raise exception using errcode = 'P0001', message = 'EXPERT_UNAVAILABLE'; end if;
  if exists (select 1 from public.care_journeys j where j.id <> p_journey.id and j.expert_id = p_journey.expert_id
      and j.state in ('scheduled', 'in_progress', 'cancellation_requested')
      and tstzrange(j.starts_at, j.ends_at, '[)') && tstzrange(p_starts, p_ends, '[)'))
    or exists (select 1 from public.care_work_problems p join public.care_journeys j on j.id = p.journey_id
      where p.status = 'booked' and j.expert_id = p_journey.expert_id and tstzrange(p.starts_at, p.ends_at, '[)') && tstzrange(p_starts, p_ends, '[)')) then
    raise exception using errcode = 'P0001', message = 'SLOT_UNAVAILABLE'; end if;
end $$;

-- Offer a time, or answer an offer with another one. Returns false when the same offer was already saved.
create function public.care_time_offer(p_role text, p_actor uuid, p_guest_key uuid, p_journey uuid, p_id uuid, p_starts timestamptz, p_ends timestamptz) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  journey public.care_journeys := public.care_time_party(p_role, p_actor, p_guest_key, p_journey);
  prior public.care_time_offers;
  due timestamptz;
begin
  if p_id is null or p_starts is null or p_ends is null or not isfinite(p_starts) or not isfinite(p_ends)
    or p_ends - p_starts not between interval '30 minutes' and interval '10 hours' then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  select * into prior from public.care_time_offers where id = p_id;
  if found then
    if prior.journey_id <> p_journey or prior.offered_by <> p_role or prior.starts_at <> p_starts or prior.ends_at <> p_ends then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT'; end if;
    return false;
  end if;
  if journey.state <> 'booking_requested' or journey.starts_at is not null then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  if (select count(*) from public.care_time_offers where journey_id = p_journey) >= 50 then
    raise exception using errcode = 'P0001', message = 'MESSAGE_LIMIT'; end if;
  perform public.care_time_check(journey, p_starts, p_ends);
  update public.care_time_offers set status = 'replaced' where journey_id = p_journey and status = 'open';
  insert into public.care_time_offers(id, journey_id, expert_id, offered_by, starts_at, ends_at)
    values (p_id, p_journey, journey.expert_id, p_role, p_starts, p_ends);
  -- D-030: the customer waits only while it is the technician's turn.
  if p_role = 'technician' then
    delete from public.care_waits where journey_id = p_journey and kind = 'booking';
  else
    due := public.care_daytime_add(clock_timestamp(), 60);
    insert into public.care_waits(journey_id, kind, started_at, remind_at, due_at) values (p_journey, 'booking', clock_timestamp(), due, due)
      on conflict (journey_id, kind) do update set started_at = excluded.started_at, remind_at = excluded.remind_at,
        due_at = excluded.due_at, reminded_at = null, chased_at = null;
  end if;
  return true;
end $$;

-- Say yes to the other person's offer. That confirms the booking.
create function public.care_time_accept(p_role text, p_actor uuid, p_guest_key uuid, p_journey uuid, p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  journey public.care_journeys := public.care_time_party(p_role, p_actor, p_guest_key, p_journey);
  offer public.care_time_offers;
  at_time timestamptz;
begin
  select * into offer from public.care_time_offers where id = p_id and journey_id = p_journey;
  if not found or offer.offered_by = p_role then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  if offer.status = 'accepted' then return false; end if;
  if offer.status <> 'open' or offer.expert_id <> journey.expert_id or journey.state <> 'booking_requested' or journey.starts_at is not null then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  -- Two customers can say yes to the same technician at once. Same lock as the staff confirmation.
  perform pg_advisory_xact_lock(hashtextextended('care:expert-capacity:' || journey.expert_id::text, 0));
  perform public.care_time_check(journey, offer.starts_at, offer.ends_at);
  at_time := clock_timestamp();
  update public.care_time_offers set status = 'accepted' where id = p_id;
  update public.care_journeys set state = 'scheduled', starts_at = offer.starts_at, ends_at = offer.ends_at,
    revision = revision + 1, updated_at = at_time where id = p_journey;
  update public.care_requests set assignment_state = 'accepted', fulfilment_state = 'scheduled', updated_at = at_time where id = p_journey;
  insert into public.care_journey_events(journey_id, type, occurred_at) values (p_journey, 'booking_confirmed', at_time);
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.time_agreed', 'care_journey', p_journey::text, jsonb_build_object('offer_id', p_id, 'accepted_by', p_role));
  return true;
end $$;

revoke all on function public.care_booking_needs_time(), public.care_time_party(text, uuid, uuid, uuid),
  public.care_time_check(public.care_journeys, timestamptz, timestamptz),
  public.care_time_offer(text, uuid, uuid, uuid, uuid, timestamptz, timestamptz), public.care_time_accept(text, uuid, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.care_time_offer(text, uuid, uuid, uuid, uuid, timestamptz, timestamptz),
  public.care_time_accept(text, uuid, uuid, uuid, uuid) to service_role;

commit;
