begin;

-- A customer can keep the technician who did a finished job, and ask them first next time
-- (docs/SAVED_TECHNICIANS.md). This is the customer's own list. It has nothing to do with the paid
-- membership (exclusive_member) and never changes whose quotes are shown first.
--
-- 1. care_saved_technicians: one row per customer and technician. A signed-in customer's list follows their
--    account. Without an account it belongs to the browser: only a hash of its private cookie is stored.
-- 2. care_job_dispatches.asked_first: the saved technician the customer chose for this request. They get
--    the job to themselves for 24 hours. Then, or as soon as they decline, it goes to everyone as before.
-- 3. care_dispatch_job() and care_due_job_dispatches() are replaced. A request without a chosen technician is
--    handled exactly as in 20261224100000.

create table public.care_saved_technicians (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references auth.users(id) on delete cascade,
  device_hash text check (device_hash ~ '^[0-9a-f]{64}$'),
  expert_id uuid not null references public.care_experts(id),
  journey_id uuid not null references public.care_journeys(id),
  created_at timestamptz not null default clock_timestamp(),
  check ((customer_id is null) <> (device_hash is null)),
  unique (customer_id, expert_id),
  unique (device_hash, expert_id)
);
alter table public.care_saved_technicians enable row level security;
revoke all on public.care_saved_technicians from public, anon, authenticated, service_role;
grant select, insert, delete on public.care_saved_technicians to service_role;

-- The same ownership rules as writing a review.
create function public.care_is_booking_customer(p_journey uuid, p_actor uuid, p_guest_key uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select case
    when p_actor is not null and p_guest_key is null then exists (
      select 1 from public.care_requests r join public.vehicles v on v.id = r.vehicle_id
      where r.id = p_journey and r.customer_id = p_actor and v.owner_id = p_actor and v.archived_at is null)
      and exists (select 1 from public.user_roles where user_id = p_actor and role = 'customer')
      and not exists (select 1 from public.user_roles where user_id = p_actor and role in ('admin','technician'))
    when p_actor is null and p_guest_key is not null then exists (
      select 1 from public.care_guest_requests where id = p_journey and idempotency_key = p_guest_key)
    else false end;
$$;

-- Keeps, or stops keeping, the technician of a finished job. Allowed once the job can be rated: finished
-- by the technician, confirmed by the customer and not refunded.
create function public.care_save_technician(p_journey uuid, p_actor uuid, p_guest_key uuid, p_device text, p_keep boolean) returns void
language plpgsql security invoker set search_path = '' as $$
declare expert uuid;
begin
  if not public.care_is_booking_customer(p_journey, p_actor, p_guest_key) then raise exception 'NOT_FOUND'; end if;
  if p_keep is null or (p_actor is null and p_device is null) then raise exception 'VALIDATION_FAILED'; end if;
  select expert_id into expert from public.care_journeys where id = p_journey;
  if not p_keep then
    perform public.care_forget_technician(p_actor, case when p_actor is null then p_device end, expert);
    return;
  end if;
  if not public.care_can_review_technician(p_journey) then raise exception 'INVALID_TRANSITION'; end if;
  insert into public.care_saved_technicians(customer_id, device_hash, expert_id, journey_id)
    values (p_actor, case when p_actor is null then p_device end, expert, p_journey) on conflict do nothing;
end $$;

create function public.care_forget_technician(p_actor uuid, p_device text, p_expert uuid) returns void
language sql volatile security invoker set search_path = '' as $$
  delete from public.care_saved_technicians where expert_id = p_expert and (customer_id = p_actor or device_hash = p_device);
$$;

-- Who may be asked to quote. The rules for a manual invitation, plus: the technician said they do this kind of
-- job, and has published hours in the next two weeks (without them they cannot offer a time).
create function public.care_expert_can_be_asked(p_expert uuid, p_service text, p_postcode text, p_customer uuid, p_needs text[]) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.care_experts e
    join public.care_technician_accounts a on a.expert_id = e.id and a.active
    join public.user_roles r on r.user_id = a.user_id and r.role = 'technician'
    cross join (select (clock_timestamp() at time zone 'Australia/Adelaide')::date as day) today
    where e.id = p_expert and e.active and p_service = any(e.services) and p_postcode = any(e.postcodes)
      and e.insurance_valid_until >= today.day and a.user_id is distinct from p_customer
      and public.care_can_do_job(e.job_types, p_service, p_needs)
      and public.care_expert_has_open_day(e.id, today.day + 1, today.day + 14));
$$;

-- The customer's list, newest first. With a service and postcode it also says who could take that job.
create function public.care_saved_technician_list(p_actor uuid, p_device text, p_service text default null, p_postcode text default null) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'expert_id', e.id, 'name', e.business_name, 'services', e.services,
      'profile', public.care_technician_profiles(array[e.id]) -> e.id::text,
      'can_take', case when p_service is not null and p_postcode is not null
        then public.care_expert_can_be_asked(e.id, p_service, p_postcode, p_actor, null) end)
    order by s.saved_at desc, e.id), '[]'::jsonb)
  from (select expert_id, max(created_at) as saved_at from public.care_saved_technicians
    where customer_id = p_actor or device_hash = p_device group by expert_id) s
  join public.care_experts e on e.id = s.expert_id and e.active;
$$;

alter table public.care_job_dispatches
  add column asked_first uuid references public.care_experts(id),
  add column asked_first_until timestamptz,
  add column asked_first_ended boolean not null default false,
  drop constraint care_job_dispatches_status_check,
  -- first: only the technician the customer chose has been asked so far.
  add constraint care_job_dispatches_status_check check (status in ('pending','first','sent','short','closed'));
drop index public.care_job_dispatches_due_idx;
create index care_job_dispatches_due_idx on public.care_job_dispatches(created_at) where status in ('pending','first','short');

-- Records the customer's choice on a new request, before it is sent out. Only someone on their own list.
create function public.care_ask_first(p_request uuid, p_actor uuid, p_device text, p_expert uuid) returns boolean
language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.care_saved_technicians
    where expert_id = p_expert and (customer_id = p_actor or device_hash = p_device)) then return false; end if;
  update public.care_job_dispatches set asked_first = p_expert
    where request_id = p_request and status = 'pending' and last_run_at is null and asked_first is null;
  return found;
end $$;

-- The customer doesn't want to wait, or wants more quotes to compare. The next run asks everyone else.
create function public.care_ask_everyone(p_journey uuid, p_actor uuid, p_guest_key uuid) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if not public.care_is_booking_customer(p_journey, p_actor, p_guest_key) then raise exception 'NOT_FOUND'; end if;
  update public.care_job_dispatches set asked_first_ended = true, status = 'pending'
    where request_id = p_journey and asked_first is not null and not asked_first_ended and status <> 'closed';
end $$;

-- As in 20261224100000, plus the saved technician's turn.
create or replace function public.care_dispatch_job(p_id uuid, p_needs text[] default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  enough constant integer := 3;
  answer_time constant interval := interval '24 hours'; -- how long a saved technician has the job to themselves
  customer uuid; vehicle uuid; service text; postcode text; guest jsonb;
  journey public.care_journeys;
  today date := (clock_timestamp() at time zone 'Australia/Adelaide')::date;
  job_needs text[]; asked integer := 0; added integer := 0; outcome text; target record;
  dispatch public.care_job_dispatches; waiting boolean := false;
begin
  if current_user <> 'service_role' then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_id is null then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  if not exists (select 1 from public.care_job_dispatches where request_id = p_id) then
    return jsonb_build_object('status', 'not_queued', 'asked', 0, 'added', 0);
  end if;

  -- Shared lock order: vehicle, request, journey, then the dispatch row and invitations.
  select r.customer_id, r.vehicle_id, r.service into customer, vehicle, service
    from public.care_requests r where r.id = p_id;
  if found then
    perform 1 from public.vehicles where id = vehicle and owner_id = customer and archived_at is null for update;
    if not found then
      update public.care_job_dispatches set status = 'closed', last_run_at = clock_timestamp() where request_id = p_id;
      return jsonb_build_object('status', 'closed', 'asked', 0, 'added', 0);
    end if;
    select r.service_postcode into postcode from public.care_requests r where r.id = p_id for update;
  else
    select payload into guest from public.care_guest_requests where id = p_id;
    if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
    service := guest->>'service';
  end if;
  insert into public.care_journeys(id, account_request_id, guest_request_id, customer_details)
    values (p_id, case when customer is not null then p_id end, case when customer is null then p_id end,
      case when customer is null then jsonb_build_object('name', guest->>'name', 'phone', guest->>'phone', 'suburb', guest->>'suburb', 'postcode', guest->>'postcode')
        when postcode is not null then jsonb_build_object('postcode', postcode) else '{}'::jsonb end)
    on conflict do nothing; -- by any key: two runs can start at once
  select * into journey from public.care_journeys where id = p_id for update;

  -- What the customer selected is kept the first time, for later tries.
  update public.care_job_dispatches set needs = coalesce(needs, p_needs) where request_id = p_id returning * into dispatch;
  job_needs := dispatch.needs;

  if journey.state not in ('review','quotes_ready') or journey.expert_id is not null then
    outcome := 'closed';
  else
    if dispatch.asked_first is not null and not dispatch.asked_first_ended then
      if dispatch.asked_first_until is null then
        waiting := public.care_expert_can_be_asked(dispatch.asked_first, service, journey.customer_details->>'postcode', customer, job_needs)
          and not exists (select 1 from public.care_technician_invitations i where i.journey_id = p_id and i.expert_id = dispatch.asked_first);
        if waiting then
          insert into public.care_technician_invitations(journey_id, expert_id) values (p_id, dispatch.asked_first);
          insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
            values (null, 'care.auto_invite_technician', 'care_expert', dispatch.asked_first::text, jsonb_build_object('journey_id', p_id, 'asked_first', true));
          added := 1;
          update public.care_job_dispatches set asked_first_until = clock_timestamp() + answer_time where request_id = p_id;
        end if;
      else
        -- Still theirs while they can see the job and either have time left or have sent a quote the customer can pick.
        waiting := exists (select 1 from public.care_technician_invitations i join public.care_experts e on e.id = i.expert_id
            where i.journey_id = p_id and i.expert_id = dispatch.asked_first and i.active and e.active and service = any(e.services)
              and (journey.customer_details->>'postcode') = any(e.postcodes) and e.insurance_valid_until >= today)
          and (clock_timestamp() < dispatch.asked_first_until or exists (select 1 from public.care_reviewed_quotes q
            where q.journey_id = p_id and q.expert_id = dispatch.asked_first and q.status = 'issued'
              and q.expires_at > clock_timestamp() and q.starts_at > clock_timestamp()));
      end if;
      if waiting then
        update public.care_job_dispatches set status = 'first', last_run_at = clock_timestamp() where request_id = p_id;
        return jsonb_build_object('status', 'first', 'asked', 1, 'added', added);
      end if;
      update public.care_job_dispatches set asked_first_ended = true where request_id = p_id;
    end if;
    for target in
      select e.id from public.care_experts e
      where public.care_expert_can_be_asked(e.id, service, journey.customer_details->>'postcode', customer, job_needs)
        and not exists (select 1 from public.care_technician_invitations i where i.journey_id = p_id and i.expert_id = e.id)
      order by e.id
    loop
      insert into public.care_technician_invitations(journey_id, expert_id) values (p_id, target.id);
      insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
        values (null, 'care.auto_invite_technician', 'care_expert', target.id::text, jsonb_build_object('journey_id', p_id));
      added := added + 1;
    end loop;
    -- Only technicians who can still see the job count: a changed postcode can leave old invitations behind.
    select count(*) into asked from public.care_technician_invitations i join public.care_experts e on e.id = i.expert_id
      where i.journey_id = p_id and i.active and e.active and service = any(e.services)
        and (journey.customer_details->>'postcode') = any(e.postcodes) and e.insurance_valid_until >= today;
    outcome := case when asked >= enough then 'sent' else 'short' end;
  end if;
  update public.care_job_dispatches set status = outcome, last_run_at = clock_timestamp() where request_id = p_id;
  return jsonb_build_object('status', outcome, 'asked', asked, 'added', added);
end $$;

-- As in 20261224100000, plus a saved technician whose time is up.
create or replace function public.care_due_job_dispatches(p_limit integer) returns setof uuid
language plpgsql stable security invoker set search_path = '' as $$
begin
  if current_user <> 'service_role' then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_limit is null or p_limit not between 1 and 50 then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  return query select d.request_id from public.care_job_dispatches d
    where d.created_at > clock_timestamp() - interval '14 days' and (
      (d.status = 'pending' and coalesce(d.last_run_at, d.created_at) < clock_timestamp() - interval '2 minutes') or
      (d.status = 'short' and d.last_run_at < clock_timestamp() - interval '30 minutes') or
      (d.status = 'first' and d.asked_first_until < clock_timestamp() and d.last_run_at < clock_timestamp() - interval '30 minutes'))
    order by coalesce(d.last_run_at, d.created_at), d.request_id limit p_limit;
end $$;

revoke all on function public.care_is_booking_customer(uuid, uuid, uuid), public.care_save_technician(uuid, uuid, uuid, text, boolean),
  public.care_forget_technician(uuid, text, uuid), public.care_saved_technician_list(uuid, text, text, text),
  public.care_expert_can_be_asked(uuid, text, text, uuid, text[]), public.care_ask_first(uuid, uuid, text, uuid),
  public.care_ask_everyone(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.care_is_booking_customer(uuid, uuid, uuid), public.care_save_technician(uuid, uuid, uuid, text, boolean),
  public.care_forget_technician(uuid, text, uuid), public.care_saved_technician_list(uuid, text, text, text),
  public.care_expert_can_be_asked(uuid, text, text, uuid, text[]), public.care_ask_first(uuid, uuid, text, uuid),
  public.care_ask_everyone(uuid, uuid, uuid)
  to service_role;
commit;
