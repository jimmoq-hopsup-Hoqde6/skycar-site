begin;

-- Sends each new request to up to four available technicians, so staff no longer invite them one at
-- a time (docs/JOB_DISPATCH.md). Forward-only: no earlier function except the email claim is replaced.
--
-- 1. care_job_dispatches: one row per request made after this migration, written with the request.
--    Older requests have no row, so applying this never sends an old job to anyone.
-- 2. care_dispatch_job(): invites technicians through the existing care_technician_invitations, so
--    every existing access, quote, decline and revoke rule applies unchanged.
-- 3. care_due_job_dispatches(): requests still waiting for technicians, for the retry sweep.
-- 4. One email per invited technician, through the existing outbox.

create table public.care_job_dispatches (
  request_id uuid primary key,
  -- pending: to be run. sent: enough technicians asked. short: too few available, tried again later.
  -- closed: the customer has chosen a quote or the request is cancelled.
  status text not null default 'pending' check (status in ('pending','sent','short','closed')),
  created_at timestamptz not null default clock_timestamp(),
  last_run_at timestamptz
);
create index care_job_dispatches_due_idx on public.care_job_dispatches(created_at) where status <> 'closed';
alter table public.care_job_dispatches enable row level security;
revoke all on public.care_job_dispatches from public, anon, authenticated, service_role;
grant select, update on public.care_job_dispatches to service_role;

create function public.care_queue_job_dispatch() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.care_job_dispatches(request_id) values (new.id) on conflict do nothing;
  return null;
end $$;
create trigger care_queue_job_dispatch after insert on public.care_guest_requests
  for each row execute function public.care_queue_job_dispatch();
create trigger care_queue_job_dispatch after insert on public.care_requests
  for each row execute function public.care_queue_job_dispatch();

-- A technician who declines (or is removed by staff), or a new service postcode, puts the job back in line.
-- Callers already hold the journey row, and the dispatch row is always taken after it.
create function public.care_requeue_job_dispatch() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  update public.care_job_dispatches set status = 'pending'
    where request_id = case when tg_table_name = 'care_journeys' then (to_jsonb(new)->>'id')::uuid else (to_jsonb(new)->>'journey_id')::uuid end
      and status <> 'closed';
  return null;
end $$;
create trigger care_requeue_job_dispatch after update of active on public.care_technician_invitations
  for each row when (old.active and not new.active) execute function public.care_requeue_job_dispatch();
create trigger care_requeue_job_dispatch after update of customer_details on public.care_journeys
  for each row when (old.customer_details->>'postcode' is distinct from new.customer_details->>'postcode')
  execute function public.care_requeue_job_dispatch();

-- Has the technician published any open hours between these two Adelaide dates? A dated exception
-- replaces that day's weekly hours, as in care_technician_availability_check.
create function public.care_expert_has_open_day(p_expert_id uuid, p_from date, p_to date) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as day
    where case
      when exists (select 1 from public.care_technician_availability_exception_days e where e.expert_id = p_expert_id and e.exception_date = day::date)
        then exists (select 1 from public.care_technician_availability_exception_windows w where w.expert_id = p_expert_id and w.exception_date = day::date)
      else exists (select 1 from public.care_technician_availability_windows w where w.expert_id = p_expert_id and w.weekday = extract(isodow from day)::integer)
    end);
$$;

-- Invites technicians for one request, up to four at a time. Safe to call again: it only fills gaps, never
-- asks the same technician twice, and does nothing once the customer has chosen. A technician who hasn't
-- replied after a day keeps the job in their list, but no longer counts, so the next one is asked.
create function public.care_dispatch_job(p_id uuid) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  most constant integer := 4;
  enough constant integer := 3;
  customer uuid; vehicle uuid; service text; preference text; postcode text; guest jsonb;
  journey public.care_journeys;
  today date := (clock_timestamp() at time zone 'Australia/Adelaide')::date;
  asked integer := 0; added integer := 0; outcome text; target record;
begin
  if current_user <> 'service_role' then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_id is null then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  if not exists (select 1 from public.care_job_dispatches where request_id = p_id) then
    return jsonb_build_object('status', 'not_queued', 'asked', 0, 'added', 0);
  end if;

  -- Shared lock order: vehicle, request, journey, then the dispatch row and invitations.
  select r.customer_id, r.vehicle_id, r.service, r.preferred_window into customer, vehicle, service, preference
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
    service := guest->>'service'; preference := guest->>'preferred_window';
  end if;
  insert into public.care_journeys(id, account_request_id, guest_request_id, customer_details)
    values (p_id, case when customer is not null then p_id end, case when customer is null then p_id end,
      case when customer is null then jsonb_build_object('name', guest->>'name', 'phone', guest->>'phone', 'suburb', guest->>'suburb', 'postcode', guest->>'postcode')
        when postcode is not null then jsonb_build_object('postcode', postcode) else '{}'::jsonb end)
    on conflict (id) do nothing;
  select * into journey from public.care_journeys where id = p_id for update;

  if journey.state not in ('review','quotes_ready') or journey.expert_id is not null then
    outcome := 'closed';
  else
    -- Counts technicians with a current quote, or asked in the last day. They must still be able to see the
    -- job: a changed postcode can leave old invitations behind.
    select count(*) into asked from public.care_technician_invitations i join public.care_experts e on e.id = i.expert_id
      where i.journey_id = p_id and i.active and e.active and service = any(e.services)
        and (journey.customer_details->>'postcode') = any(e.postcodes) and e.insurance_valid_until >= today
        and (i.updated_at > clock_timestamp() - interval '1 day' or exists (select 1 from public.care_reviewed_quotes q
          where q.journey_id = p_id and q.expert_id = i.expert_id and q.status = 'issued' and q.expires_at > clock_timestamp()));
    if asked < enough then
      -- The rules for a manual invitation, plus published hours in the next two weeks: a technician
      -- without them cannot offer a time.
      for target in
        select e.id from public.care_experts e
        join public.care_technician_accounts a on a.expert_id = e.id and a.active
        join public.user_roles r on r.user_id = a.user_id and r.role = 'technician'
        where e.active and service = any(e.services) and (journey.customer_details->>'postcode') = any(e.postcodes)
          and e.insurance_valid_until >= today and a.user_id is distinct from customer
          and public.care_expert_has_open_day(e.id, today + 1, today + 14)
          and not exists (select 1 from public.care_technician_invitations i where i.journey_id = p_id and i.expert_id = e.id)
        order by
          -- 1. Open when the customer asked for. 2. Least work waiting. 3. Longest since a new job.
          public.care_expert_has_open_day(e.id,
            today + case when preference = 'seven_to_fourteen_days' then 7 else 1 end,
            today + case when preference = 'one_to_two_business_days' then 4 else 14 end) desc,
          (select count(*) from public.care_technician_invitations i join public.care_journeys j on j.id = i.journey_id
             where i.expert_id = e.id and i.active and j.expert_id is null and j.state in ('review','quotes_ready'))
          + (select count(*) from public.care_journeys j where j.expert_id = e.id and j.state in ('booking_requested','scheduled','in_progress')),
          (select max(i.updated_at) from public.care_technician_invitations i where i.expert_id = e.id) nulls first,
          e.id
        limit most - asked
      loop
        insert into public.care_technician_invitations(journey_id, expert_id) values (p_id, target.id);
        insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
          values (null, 'care.auto_invite_technician', 'care_expert', target.id::text, jsonb_build_object('journey_id', p_id));
        added := added + 1;
      end loop;
      asked := asked + added;
    end if;
    outcome := case when asked >= enough then 'sent' else 'short' end;
  end if;
  update public.care_job_dispatches set status = outcome, last_run_at = clock_timestamp() where request_id = p_id;
  return jsonb_build_object('status', outcome, 'asked', asked, 'added', added);
end $$;

-- Requests to try again, for two weeks: a run that never happened (after two minutes), too few technicians
-- (every half hour), or, since the last run, a technician's day to reply has passed or a quote has expired.
create function public.care_due_job_dispatches(p_limit integer) returns setof uuid
language plpgsql stable security invoker set search_path = '' as $$
begin
  if current_user <> 'service_role' then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_limit is null or p_limit not between 1 and 50 then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  return query select d.request_id from public.care_job_dispatches d
    where d.created_at > clock_timestamp() - interval '14 days' and (
      (d.status = 'pending' and coalesce(d.last_run_at, d.created_at) < clock_timestamp() - interval '2 minutes') or
      (d.status = 'short' and d.last_run_at < clock_timestamp() - interval '30 minutes') or
      (d.status = 'sent' and (
        exists (select 1 from public.care_technician_invitations i where i.journey_id = d.request_id and i.active
          and i.updated_at + interval '1 day' > d.last_run_at and i.updated_at + interval '1 day' <= clock_timestamp())
        or exists (select 1 from public.care_reviewed_quotes q where q.journey_id = d.request_id and q.status = 'issued'
          and q.expires_at > d.last_run_at and q.expires_at <= clock_timestamp()))))
    order by coalesce(d.last_run_at, d.created_at), d.request_id limit p_limit;
end $$;

-- A signed-in customer's job now goes out with only its postcode. Before they book, their name and phone
-- must be saved, because the chosen technician needs them.
create function public.care_quote_selection_needs_contact() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from public.care_job_dispatches where request_id = new.journey_id) and exists (
    select 1 from public.care_journeys j where j.id = new.journey_id and j.account_request_id is not null
      and (coalesce(j.customer_details->>'name', '') = '' or coalesce(j.customer_details->>'phone', '') = '')) then
    raise exception using errcode = 'P0001', message = 'DETAILS_REQUIRED';
  end if;
  return new;
end $$;
create trigger care_quote_selection_needs_contact before update of status on public.care_reviewed_quotes
  for each row when (new.status = 'selected' and old.status is distinct from new.status)
  execute function public.care_quote_selection_needs_contact();

-- Technician emails share the customer outbox. As there, no address is stored.
alter table public.care_journey_notifications
  alter column event_id drop not null,
  add column expert_id uuid references public.care_experts(id),
  drop constraint care_journey_notifications_kind_check,
  add constraint care_journey_notifications_kind_check check (kind in ('quote_ready','booking_confirmed','job_completed','booking_cancelled','job_invited')),
  add constraint care_journey_notifications_recipient_check check (
    (kind = 'job_invited') = (expert_id is not null) and (kind = 'job_invited') = (event_id is null));
create unique index care_journey_notifications_invited_idx on public.care_journey_notifications(journey_id, expert_id) where kind = 'job_invited';

create function public.care_queue_invitation_notification() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.care_journey_notifications(journey_id, kind, expert_id) values (new.journey_id, 'job_invited', new.expert_id)
    on conflict do nothing;
  return null;
end $$;
create trigger care_queue_invitation_notification after insert on public.care_technician_invitations
  for each row when (new.active) execute function public.care_queue_invitation_notification();

-- As in 20261207090000, except that a job_invited row goes to the technician's own login address, and only
-- while they can still quote. Otherwise it has no address and the worker marks it skipped.
create or replace function public.care_claim_journey_notifications(p_limit integer)
returns table (
  id uuid, kind text, journey_id uuid, attempts integer, email text,
  service text, starts_at timestamptz, ends_at timestamptz
)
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
    else coalesce(u.email::text, g.payload->>'email') end as email,
    coalesce(r.service, g.payload->>'service') as service,
    j.starts_at, j.ends_at
  from claimed c
  join public.care_journeys j on j.id = c.journey_id
  left join public.care_requests r on r.id = j.account_request_id
  left join auth.users u on u.id = r.customer_id
  left join public.care_guest_requests g on g.id = j.guest_request_id
  order by c.created_at, c.id;
end $$;

revoke all on function public.care_queue_job_dispatch(), public.care_queue_invitation_notification()
  from public, anon, authenticated, service_role;
revoke all on function public.care_requeue_job_dispatch(), public.care_quote_selection_needs_contact(),
  public.care_expert_has_open_day(uuid, date, date), public.care_dispatch_job(uuid), public.care_due_job_dispatches(integer)
  from public, anon, authenticated;
grant execute on function public.care_requeue_job_dispatch(), public.care_quote_selection_needs_contact(),
  public.care_expert_has_open_day(uuid, date, date), public.care_dispatch_job(uuid), public.care_due_job_dispatches(integer)
  to service_role;
commit;
