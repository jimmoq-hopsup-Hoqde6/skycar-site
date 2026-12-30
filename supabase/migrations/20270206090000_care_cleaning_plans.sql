-- Regular cleaning (D-042, docs/CLEANING_PLANS.md): a customer has a clean repeated every 2 or 4 weeks. Skycar reminds them a
-- week before; they book and pay each visit themselves. Nothing is ever charged or booked without them.
-- Also two new packages: a basic interior clean, and a detail for selling the car.
--
-- Replaces one existing function: care_technician_cleaning_prices (from 20270121090000), only to allow 21 prices instead of 15.
-- Widens the package checks on care_technician_cleaning_prices and care_cleaning_choices. Everything else is new.
begin;

do $$
declare item record; allowed text;
begin
  for item in select * from (values
    ('care_technician_cleaning_prices', 'care_technician_cleaning_prices_package_check'),
    ('care_cleaning_choices', 'care_cleaning_choices_package_check')
  ) as v(tab, con) loop
    select pg_get_expr(c.conbin, c.conrelid) into strict allowed from pg_constraint c
      where c.conrelid = format('public.%I', item.tab)::regclass and c.conname = item.con;
    execute format('alter table public.%I drop constraint %I, add constraint %I check ((%s) or package = any (array[''basic_interior'', ''pre_sale'']))',
      item.tab, item.con, item.con, allowed);
  end loop;
end $$;

create or replace function public.care_technician_cleaning_prices(p_actor uuid, p_prices jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  expert uuid;
  offers_cleaning boolean;
  item jsonb;
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  select e.id, 'cleaning' = any(e.services) into expert, offers_cleaning
    from public.care_technician_accounts a join public.care_experts e on e.id = a.expert_id
    where a.user_id = p_actor and a.active and e.active;
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_prices is not null then
    if not offers_cleaning or jsonb_typeof(p_prices) <> 'array' or jsonb_array_length(p_prices) > 21 then
      raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
    end if;
    -- One save at a time for each technician.
    perform 1 from public.care_experts where id = expert for no key update;
    delete from public.care_technician_cleaning_prices where expert_id = expert;
    begin
      for item in select value from jsonb_array_elements(p_prices) loop
        insert into public.care_technician_cleaning_prices(expert_id, package, size, price_cents, minutes)
          values (expert, item->>'package', item->>'size', (item->>'price_cents')::integer, (item->>'minutes')::integer);
      end loop;
    exception when check_violation or not_null_violation or unique_violation or invalid_text_representation or numeric_value_out_of_range then
      raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
    end;
    insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
      values (p_actor, 'care.set_cleaning_prices', 'care_expert', expert::text, jsonb_build_object('prices', jsonb_array_length(p_prices)));
  end if;
  return jsonb_build_object('offers_cleaning', offers_cleaning, 'prices', (
    select coalesce(jsonb_agg(jsonb_build_object('package', p.package, 'size', p.size, 'price_cents', p.price_cents, 'minutes', p.minutes)
      order by p.package, p.size), '[]'::jsonb) from public.care_technician_cleaning_prices p where p.expert_id = expert));
end $$;

-- How often the customer wants this clean. Becomes a plan once the first visit is paid.
alter table public.care_cleaning_choices add column every_weeks smallint check (every_weeks in (2, 4));

create table public.care_cleaning_plans (
  id uuid primary key default gen_random_uuid(),
  -- The latest paid visit. The next one is counted from its time, so moving a visit moves the next one too.
  journey_id uuid not null unique references public.care_journeys(id) on delete cascade,
  every_weeks smallint not null check (every_weeks in (2, 4)),
  skipped smallint not null default 0 check (skipped between 0 and 26),
  -- The request for the next visit, once the customer has started booking it.
  next_request_id uuid,
  -- The visit the customer was last reminded of, so each one is mentioned once.
  reminded_for timestamptz,
  stopped_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);

-- Every request that belongs to a plan, so an older visit's page finds it too.
create table public.care_cleaning_plan_visits (
  request_id uuid primary key,
  plan_id uuid not null references public.care_cleaning_plans(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);
create index care_cleaning_plan_visits_plan_idx on public.care_cleaning_plan_visits(plan_id);

alter table public.care_cleaning_plans enable row level security;
alter table public.care_cleaning_plan_visits enable row level security;
revoke all on public.care_cleaning_plans, public.care_cleaning_plan_visits from public, anon, authenticated, service_role;

-- Only the regular cleans repeat. Matches `regular` in src/domain/care/cleaning.mjs.
create function public.care_cleaning_repeats(p_package text) returns boolean
language sql immutable set search_path = '' as $$ select p_package in ('basic_interior', 'exterior', 'inside_out'); $$;

-- The same weekday and clock time, also across the change to and from daylight saving.
create function public.care_cleaning_plan_next(p_plan public.care_cleaning_plans) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select ((j.starts_at at time zone 'Australia/Adelaide') + make_interval(weeks => p_plan.every_weeks * (1 + p_plan.skipped))) at time zone 'Australia/Adelaide'
  from public.care_journeys j where j.id = p_plan.journey_id;
$$;

-- What a booking page shows about its plan, or null. `latest` is false on the page of an older visit.
create function public.care_cleaning_plan(p_journey uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('every_weeks', p.every_weeks, 'active', p.stopped_at is null, 'latest', p.journey_id = p_journey,
    'last_visit', p.journey_id, 'next_at', public.care_cleaning_plan_next(p),
    'next_visit', case when nj.state is distinct from 'cancelled' then p.next_request_id end,
    'expert_id', j.expert_id, 'address', j.customer_details->>'address')
  from public.care_cleaning_plan_visits v join public.care_cleaning_plans p on p.id = v.plan_id
  join public.care_journeys j on j.id = p.journey_id
  left join public.care_journeys nj on nj.id = p.next_request_id
  where v.request_id = p_journey;
$$;

create function public.care_cleaning_paid_for(p_journey uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.care_payments p join public.care_journeys j on j.id = p.journey_id
    where p.journey_id = p_journey and p.status = 'held' and j.state in ('scheduled', 'in_progress', 'completed') and j.starts_at is not null);
$$;

-- repeat: before booking, how often (null for once). start: from a paid clean, or change how often. skip: leave out the next visit.
-- stop: end the plan. Only the customer.
create function public.care_cleaning_plan_command(p_journey uuid, p_actor uuid, p_guest_key uuid, p_action text, p_weeks integer default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare plan public.care_cleaning_plans; choice public.care_cleaning_choices;
begin
  if not public.care_is_booking_customer(p_journey, p_actor, p_guest_key) then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  if p_action is null or p_action not in ('repeat', 'start', 'skip', 'stop') or (p_weeks is not null and p_weeks not in (2, 4))
    or (p_action = 'start' and p_weeks is null) then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  -- One change at a time for one booking.
  perform pg_advisory_xact_lock(hashtextextended('care:cleaning-plan:' || p_journey::text, 0));
  select * into choice from public.care_cleaning_choices where request_id = p_journey for update;
  select p.* into plan from public.care_cleaning_plans p join public.care_cleaning_plan_visits v on v.plan_id = p.id where v.request_id = p_journey for update of p;

  if p_action = 'repeat' then
    if choice.request_id is null or (p_weeks is not null and not public.care_cleaning_repeats(choice.package)) then
      raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
    update public.care_cleaning_choices set every_weeks = p_weeks where request_id = p_journey;
  elsif p_action = 'start' then
    if plan.id is not null then
      update public.care_cleaning_plans set every_weeks = p_weeks, stopped_at = null, updated_at = clock_timestamp(),
        skipped = case when plan.stopped_at is null and plan.every_weeks = p_weeks then plan.skipped else 0 end where id = plan.id;
    else
      if choice.request_id is null or not public.care_cleaning_repeats(choice.package) or not public.care_cleaning_paid_for(p_journey) then
        raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
      insert into public.care_cleaning_plans(journey_id, every_weeks) values (p_journey, p_weeks) returning * into plan;
      insert into public.care_cleaning_plan_visits(request_id, plan_id) values (p_journey, plan.id);
    end if;
  else
    if plan.id is null then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
    if p_action = 'stop' then
      update public.care_cleaning_plans set stopped_at = coalesce(stopped_at, clock_timestamp()), updated_at = clock_timestamp() where id = plan.id;
    else
      if plan.stopped_at is not null or plan.skipped >= 26 then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
      update public.care_cleaning_plans set skipped = skipped + 1, updated_at = clock_timestamp() where id = plan.id;
    end if;
  end if;
  return public.care_cleaning_plan(p_journey);
end $$;

-- What the server needs to send the request for the next visit: the plan, how many visits it has had, and the last one's
-- details as the customer last saved them. `existing` is a request for it that is already open.
create function public.care_cleaning_plan_source(p_journey uuid, p_actor uuid, p_guest_key uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare plan public.care_cleaning_plans; answer jsonb;
begin
  if not public.care_is_booking_customer(p_journey, p_actor, p_guest_key) then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  select p.* into plan from public.care_cleaning_plans p join public.care_cleaning_plan_visits v on v.plan_id = p.id where v.request_id = p_journey;
  if plan.id is null or plan.stopped_at is not null or not public.care_cleaning_paid_for(plan.journey_id) then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  select jsonb_build_object('plan_id', plan.id, 'visits', (select count(*) from public.care_cleaning_plan_visits where plan_id = plan.id),
      'existing', case when nj.state is distinct from 'cancelled' then plan.next_request_id end, 'existing_key', ng.idempotency_key,
      'package', c.package, 'size', c.size, 'vehicle_id', r.vehicle_id, 'details', coalesce(j.customer_details, '{}'::jsonb),
      'payload', g.payload, 'description', coalesce(r.description, g.payload->>'description')) into answer
    from public.care_journeys j
    join public.care_cleaning_choices c on c.request_id = j.id
    left join public.care_requests r on r.id = j.account_request_id
    left join public.care_guest_requests g on g.id = j.guest_request_id
    left join public.care_journeys nj on nj.id = plan.next_request_id
    left join public.care_guest_requests ng on ng.id = plan.next_request_id
    where j.id = plan.journey_id;
  return answer;
end $$;

-- Ties a new request to the plan. Repeating it changes nothing.
create function public.care_cleaning_plan_opened(p_plan uuid, p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.care_cleaning_plans where id = p_plan and stopped_at is null for update;
  if not found then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  insert into public.care_cleaning_plan_visits(request_id, plan_id) values (p_request, p_plan) on conflict (request_id) do nothing;
  update public.care_cleaning_plans set next_request_id = p_request, updated_at = clock_timestamp() where id = p_plan and next_request_id is distinct from p_request;
end $$;

-- A paid clean starts the plan the customer asked for, or moves their plan on to the next visit.
create function public.care_cleaning_plan_paid() returns trigger
language plpgsql security definer set search_path = '' as $$
declare plan uuid; weeks smallint;
begin
  select v.plan_id into plan from public.care_cleaning_plan_visits v where v.request_id = new.journey_id;
  if plan is not null then
    update public.care_cleaning_plans set journey_id = new.journey_id, skipped = 0, next_request_id = null, updated_at = clock_timestamp()
      where id = plan and journey_id <> new.journey_id;
    return null;
  end if;
  select c.every_weeks into weeks from public.care_cleaning_choices c
    where c.request_id = new.journey_id and c.every_weeks is not null and public.care_cleaning_repeats(c.package);
  if weeks is null then return null; end if;
  insert into public.care_cleaning_plans(journey_id, every_weeks) values (new.journey_id, weeks) returning id into plan;
  insert into public.care_cleaning_plan_visits(request_id, plan_id) values (new.journey_id, plan);
  return null;
end $$;
create trigger care_cleaning_plan_paid after update of status on public.care_payments
  for each row when (new.status = 'held' and old.status = 'awaiting_payment') execute function public.care_cleaning_plan_paid();

-- Visits a week away that the customer hasn't been reminded of. A visit they already started booking counts too.
create function public.care_cleaning_plans_due(p_limit integer default 25) returns table(plan_id uuid, journey_id uuid, next_at timestamptz, email text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  return query select p.id, p.journey_id, n.at, coalesce(u.email::text, g.payload->>'email')
  from public.care_cleaning_plans p
  cross join lateral (select public.care_cleaning_plan_next(p) as at) n
  join public.care_journeys j on j.id = p.journey_id
  left join public.care_requests r on r.id = j.account_request_id
  left join auth.users u on u.id = r.customer_id
  left join public.care_guest_requests g on g.id = j.guest_request_id
  where p.stopped_at is null and n.at > clock_timestamp() and n.at <= clock_timestamp() + interval '7 days'
    and p.reminded_for is distinct from n.at and public.care_cleaning_paid_for(p.journey_id)
  order by n.at limit least(greatest(p_limit, 1), 100);
end $$;

create function public.care_cleaning_plan_reminded(p_plan uuid, p_for timestamptz) returns void
language sql security definer set search_path = '' as $$
  update public.care_cleaning_plans set reminded_for = p_for where id = p_plan;
$$;

revoke all on function public.care_cleaning_repeats(text), public.care_cleaning_plan_next(public.care_cleaning_plans), public.care_cleaning_plan(uuid),
  public.care_cleaning_paid_for(uuid), public.care_cleaning_plan_command(uuid, uuid, uuid, text, integer),
  public.care_cleaning_plan_source(uuid, uuid, uuid), public.care_cleaning_plan_opened(uuid, uuid), public.care_cleaning_plan_paid(),
  public.care_cleaning_plans_due(integer), public.care_cleaning_plan_reminded(uuid, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.care_cleaning_plan(uuid), public.care_cleaning_plan_command(uuid, uuid, uuid, text, integer),
  public.care_cleaning_plan_source(uuid, uuid, uuid), public.care_cleaning_plan_opened(uuid, uuid),
  public.care_cleaning_plans_due(integer), public.care_cleaning_plan_reminded(uuid, timestamptz) to service_role;

commit;
