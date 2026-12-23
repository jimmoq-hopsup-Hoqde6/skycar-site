begin;

-- #183: what happens after a customer reports a problem with finished work (owner's rule, 7 December 2026).
-- First report: the same technician comes back to fix it. Next report, or if that isn't working: a support ticket for
-- Skycar staff. The payment stays held throughout. Every way out puts the job back in front of the customer, so
-- nothing here can pay the technician: only the customer's own confirmation does that.

create table public.care_work_problems (
  id uuid primary key default gen_random_uuid(),
  journey_id uuid not null references public.care_journeys(id) on delete restrict,
  round integer not null check (round >= 1),
  details text not null check (length(details) between 10 and 2000),
  -- needs_time -> time_offered -> booked -> closed, or support -> closed.
  status text not null check (status in ('needs_time', 'time_offered', 'booked', 'support', 'closed')),
  starts_at timestamptz,
  ends_at timestamptz,
  outcome text check (outcome in ('fixed', 'settled', 'withdrawn', 'refunded')),
  -- What the technician or staff did about it. The customer sees it.
  note text check (length(note) between 10 and 1000),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz,
  unique (journey_id, round),
  check ((starts_at is null) = (ends_at is null) and (starts_at is null or ends_at > starts_at)),
  check (status not in ('time_offered', 'booked') or starts_at is not null),
  check ((status = 'closed') = (closed_at is not null) and (status = 'closed') = (outcome is not null))
);
create unique index care_work_problems_open_idx on public.care_work_problems(journey_id) where status <> 'closed';
create index care_work_problems_booked_idx on public.care_work_problems(starts_at, ends_at) where status = 'booked';
alter table public.care_work_problems enable row level security;
revoke all on public.care_work_problems from public, anon, authenticated, service_role;
grant select on public.care_work_problems to service_role;

create function public.care_open_work_problem() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  next_round integer;
begin
  select coalesce(max(round), 0) + 1 into next_round from public.care_work_problems where journey_id = new.id;
  insert into public.care_work_problems(journey_id, round, details, status)
    values (new.id, next_round, new.completion_issue_details,
      case when next_round = 1 and new.expert_id is not null then 'needs_time' else 'support' end);
  return null;
end $$;
revoke all on function public.care_open_work_problem() from public, anon, authenticated, service_role;
create trigger care_open_work_problem after update of completion_review_state on public.care_journeys
  for each row when (new.completion_review_state = 'issue_reported' and old.completion_review_state is distinct from 'issue_reported')
  execute function public.care_open_work_problem();

-- Problems reported before this existed were left for staff to follow up by hand.
insert into public.care_work_problems(journey_id, round, details, status)
  select id, 1, completion_issue_details, 'support' from public.care_journeys where completion_review_state = 'issue_reported';

-- A full refund settles the problem.
create function public.care_refund_closes_problem() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.care_work_problems set status = 'closed', outcome = 'refunded', closed_at = clock_timestamp(), updated_at = clock_timestamp()
    where journey_id = new.journey_id and status <> 'closed';
  return null;
end $$;
revoke all on function public.care_refund_closes_problem() from public, anon, authenticated, service_role;
create trigger care_refund_closes_problem after update of status on public.care_payments
  for each row when (new.status = 'refunded' and old.status is distinct from 'refunded')
  execute function public.care_refund_closes_problem();

-- A new booking can't be confirmed over a booked fix visit. The confirm command already holds the technician's
-- capacity lock here, and accept_time takes the same lock.
create function public.care_booking_respects_fix_visits() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from public.care_work_problems p join public.care_journeys j on j.id = p.journey_id
    where p.status = 'booked' and j.expert_id = new.expert_id and p.journey_id <> new.id
      and tstzrange(p.starts_at, p.ends_at, '[)') && tstzrange(new.starts_at, new.ends_at, '[)')
  ) then
    raise exception using errcode = 'P0001', message = 'SLOT_UNAVAILABLE';
  end if;
  return new;
end $$;
revoke all on function public.care_booking_respects_fix_visits() from public, anon, authenticated, service_role;
create trigger care_booking_respects_fix_visits before update of state on public.care_journeys
  for each row when (new.state = 'scheduled' and old.state = 'booking_requested')
  execute function public.care_booking_respects_fix_visits();

alter table public.care_journey_events drop constraint care_journey_events_type_check;
alter table public.care_journey_events add constraint care_journey_events_type_check check (type in (
  'details_updated', 'quote_issued', 'quote_withdrawn', 'booking_requested', 'booking_confirmed', 'work_started',
  'work_completed', 'completion_confirmed', 'completion_issue_reported', 'cancellation_requested', 'booking_cancelled',
  'fix_time_offered', 'fix_time_declined', 'fix_booked', 'fix_finished', 'support_opened', 'support_settled', 'issue_withdrawn'));

-- One command for everyone involved. The action says who may use it:
--   technician on the job: offer_time {starts_at, ends_at}, finish_fix {note}
--   customer or guest:     accept_time {starts_at}, decline_time {starts_at}, withdraw_issue {}
--   Skycar staff:          open_support {}, settle_support {note}
create function public.care_work_problem_command(p_actor uuid, p_guest_key uuid, p_key uuid, p_action text, p_id uuid, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  wanted_role text := case
    when p_action in ('offer_time', 'finish_fix') then 'technician'
    when p_action in ('accept_time', 'decline_time', 'withdraw_issue') then 'customer'
    when p_action in ('open_support', 'settle_support') then 'admin' end;
  fields text[] := case
    when p_action = 'offer_time' then array['starts_at', 'ends_at']
    when p_action in ('accept_time', 'decline_time') then array['starts_at']
    when p_action in ('finish_fix', 'settle_support') then array['note']
    else array[]::text[] end;
  scope_value text;
  source_customer uuid;
  source_vehicle uuid;
  is_account boolean;
  journey public.care_journeys;
  problem public.care_work_problems;
  prior public.care_journey_commands;
  start_time timestamptz;
  end_time timestamptz;
  note_text text;
  event_type text;
  at_time timestamptz;
  result jsonb;
begin
  if p_key is null or p_id is null or wanted_role is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  if not (p_payload ?& fields) or p_payload - fields <> '{}'::jsonb
    or exists (select 1 from jsonb_each(p_payload) where jsonb_typeof(value) <> 'string') then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  if 'starts_at' = any(fields) then
    begin
      start_time := (p_payload->>'starts_at')::timestamptz;
      end_time := (p_payload->>'ends_at')::timestamptz;
    exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
      raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end;
    if not isfinite(start_time) or not coalesce(isfinite(end_time), true) then
      raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  end if;
  if 'note' = any(fields) then
    note_text := btrim(p_payload->>'note');
    if length(note_text) not between 10 and 1000 then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  end if;

  select r.customer_id, r.vehicle_id into source_customer, source_vehicle from public.care_requests r where r.id = p_id;
  is_account := found;
  if not is_account and not exists (select 1 from public.care_guest_requests g where g.id = p_id
    and (p_actor is not null or g.idempotency_key = p_guest_key)) then
    raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  if (p_actor is null and (is_account or wanted_role <> 'customer')) or (p_actor is not null and p_guest_key is not null) then
    raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  scope_value := coalesce('user:' || p_actor::text, 'guest:' || p_id::text);

  -- The same order as every other journey command: actor and key, vehicle, request, journey, then the technician's calendar.
  perform pg_advisory_xact_lock(hashtextextended(scope_value || ':' || p_key::text, 0));
  if is_account then
    perform 1 from public.vehicles where id = source_vehicle and owner_id = source_customer for update;
    if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
    perform 1 from public.care_requests where id = p_id and customer_id = source_customer and vehicle_id = source_vehicle for update;
    if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  end if;
  select * into journey from public.care_journeys where id = p_id for update;
  if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;

  -- Checked after the locks, so an access change while waiting still counts.
  if p_actor is not null then
    if not exists (select 1 from public.user_roles where user_id = p_actor and role::text = wanted_role) then
      raise exception using errcode = 'P0001', message = case when wanted_role = 'admin' then 'FORBIDDEN' else 'NOT_FOUND' end; end if;
    if wanted_role = 'customer' and (not is_account or p_actor <> source_customer
      or exists (select 1 from public.user_roles where user_id = p_actor and role in ('admin', 'technician'))) then
      raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
    if wanted_role = 'technician' and not exists (
      select 1 from public.care_technician_accounts a join public.care_experts e on e.id = a.expert_id
      where a.user_id = p_actor and a.active and e.active and a.expert_id = journey.expert_id) then
      raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  end if;

  select * into prior from public.care_journey_commands where actor_scope = scope_value and idempotency_key = p_key;
  if found then
    if prior.action <> p_action or prior.journey_id is distinct from p_id or prior.payload <> p_payload then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT'; end if;
    return prior.result || jsonb_build_object('replayed', true);
  end if;

  select * into problem from public.care_work_problems where journey_id = p_id and status <> 'closed' for update;
  if not found or journey.state <> 'completed' or journey.completion_review_state is distinct from 'issue_reported'
    or exists (select 1 from public.care_payment_summary(p_id) s where s.status in ('refunding', 'refunded')) then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;

  at_time := clock_timestamp();
  if p_action in ('offer_time', 'accept_time') then
    if p_action = 'offer_time' then
      if problem.status not in ('needs_time', 'time_offered') then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
      if start_time <= at_time or end_time <= start_time or end_time - start_time > interval '7 days' then
        raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
    else
      -- The customer accepts the time they were shown, never a newer one they haven't seen.
      if problem.status <> 'time_offered' or problem.starts_at <> start_time then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
      end_time := problem.ends_at;
      if start_time <= at_time then raise exception using errcode = 'P0001', message = 'SLOT_UNAVAILABLE'; end if;
    end if;
    perform pg_advisory_xact_lock(hashtextextended('care:expert-capacity:' || journey.expert_id::text, 0));
    if exists (select 1 from public.care_journeys j where j.expert_id = journey.expert_id
        and j.state in ('scheduled', 'in_progress', 'cancellation_requested')
        and tstzrange(j.starts_at, j.ends_at, '[)') && tstzrange(start_time, end_time, '[)'))
      or exists (select 1 from public.care_work_problems p join public.care_journeys j on j.id = p.journey_id
        where p.id <> problem.id and p.status = 'booked' and j.expert_id = journey.expert_id
        and tstzrange(p.starts_at, p.ends_at, '[)') && tstzrange(start_time, end_time, '[)')) then
      raise exception using errcode = 'P0001', message = 'SLOT_UNAVAILABLE'; end if;
    update public.care_work_problems set status = case when p_action = 'offer_time' then 'time_offered' else 'booked' end,
      starts_at = start_time, ends_at = end_time, updated_at = at_time where id = problem.id returning * into problem;
    event_type := case when p_action = 'offer_time' then 'fix_time_offered' else 'fix_booked' end;
  elsif p_action = 'decline_time' then
    if problem.status <> 'time_offered' or problem.starts_at <> start_time then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
    update public.care_work_problems set status = 'needs_time', starts_at = null, ends_at = null, updated_at = at_time
      where id = problem.id returning * into problem;
    event_type := 'fix_time_declined';
  elsif p_action = 'open_support' then
    if problem.status = 'support' then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
    update public.care_work_problems set status = 'support', starts_at = null, ends_at = null, updated_at = at_time
      where id = problem.id returning * into problem;
    event_type := 'support_opened';
  else
    if (p_action = 'finish_fix' and (problem.status <> 'booked' or problem.starts_at > at_time))
      or (p_action = 'settle_support' and problem.status <> 'support') then
      raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
    update public.care_work_problems set status = 'closed', note = note_text, closed_at = at_time, updated_at = at_time,
      outcome = case p_action when 'finish_fix' then 'fixed' when 'settle_support' then 'settled' else 'withdrawn' end
      where id = problem.id returning * into problem;
    -- Back to the customer, who confirms the work or reports it again.
    update public.care_journeys set completion_review_state = 'awaiting_review', completion_issue_details = null where id = p_id;
    event_type := case p_action when 'finish_fix' then 'fix_finished' when 'settle_support' then 'support_settled' else 'issue_withdrawn' end;
  end if;

  update public.care_journeys set revision = revision + 1, updated_at = at_time where id = p_id;
  insert into public.care_journey_events(journey_id, type, occurred_at) values (p_id, event_type, at_time);
  result := jsonb_build_object('id', p_id, 'status', problem.status, 'replayed', false);
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.problem_' || p_action, 'care_journey', p_id::text,
      jsonb_build_object('actor_scope', scope_value, 'round', problem.round, 'status', problem.status));
  insert into public.care_journey_commands(actor_scope, idempotency_key, action, journey_id, payload, result)
    values (scope_value, p_key, p_action, p_id, p_payload, result);
  return result;
end $$;
revoke all on function public.care_work_problem_command(uuid, uuid, uuid, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.care_work_problem_command(uuid, uuid, uuid, text, uuid, jsonb) to service_role;

-- Emails. The technician hears about a new problem and a booked visit; the customer about an offered time and a finished fix.
alter table public.care_journey_notifications drop constraint care_journey_notifications_kind_check;
alter table public.care_journey_notifications add constraint care_journey_notifications_kind_check check (kind in (
  'quote_ready', 'booking_confirmed', 'job_completed', 'booking_cancelled', 'job_invited',
  'fix_needed', 'fix_booked', 'fix_time_offered', 'fix_check'));
alter table public.care_journey_notifications drop constraint care_journey_notifications_recipient_check;
alter table public.care_journey_notifications add constraint care_journey_notifications_recipient_check check (
  (kind in ('job_invited', 'fix_needed', 'fix_booked')) = (expert_id is not null) and (kind = 'job_invited') = (event_id is null));

create or replace function public.care_journey_queue_notification() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  notification_kind text := case new.type
    when 'quote_issued' then 'quote_ready'
    when 'booking_confirmed' then 'booking_confirmed'
    when 'work_completed' then 'job_completed'
    when 'booking_cancelled' then 'booking_cancelled'
    when 'completion_issue_reported' then 'fix_needed'
    when 'fix_booked' then 'fix_booked'
    when 'fix_time_offered' then 'fix_time_offered'
    when 'fix_finished' then 'fix_check'
    when 'support_settled' then 'fix_check'
  end;
  technician uuid;
begin
  if notification_kind is null then return new; end if;
  if notification_kind = 'quote_ready' and exists (
    select 1 from public.care_journey_notifications n
    where n.journey_id = new.journey_id and n.kind = 'quote_ready'
      and n.created_at > clock_timestamp() - interval '30 minutes'
  ) then return new; end if;
  if notification_kind in ('fix_needed', 'fix_booked') then
    -- A support ticket goes to staff, not to the technician.
    select j.expert_id into technician from public.care_journeys j join public.care_work_problems p on p.journey_id = j.id
      where j.id = new.journey_id and p.status in ('needs_time', 'booked');
    if technician is null then return new; end if;
  end if;
  insert into public.care_journey_notifications(event_id, journey_id, kind, expert_id)
  values (new.id, new.journey_id, notification_kind, technician)
  on conflict (event_id, channel) do nothing;
  return new;
end $$;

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
