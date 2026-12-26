begin;

-- Cancelling together (Marcel, 26 December 2026, D-028). While a paid job hasn't been completed, the customer or the
-- technician can suggest cancelling it. If the other one agrees, the job is cancelled and Skycar refunds the customer in
-- full straight away. The app only allows this while AGREED_REFUNDS is switched on.
-- This script only adds: no existing function, trigger or check is replaced.

create table public.care_cancel_offers (
  -- Chosen by the app of the person who asks, so sending the same request twice saves it once.
  id uuid primary key,
  journey_id uuid not null references public.care_journeys(id) on delete cascade,
  offered_by text not null check (offered_by in ('customer', 'technician')),
  -- A fixed list, because it is shown to the other person and must not carry contact details.
  reason text not null check (reason in ('extra_work', 'not_possible', 'time', 'not_needed', 'other')),
  -- closed: the job was completed or cancelled another way first.
  status text not null default 'open' check (status in ('open', 'agreed', 'declined', 'withdrawn', 'closed')),
  created_at timestamptz not null default clock_timestamp(),
  answered_at timestamptz,
  -- The technician who asked or agreed, kept with the refund.
  technician_user_id uuid references auth.users(id),
  check ((status = 'open') = (answered_at is null)),
  check ((status <> 'agreed' and offered_by = 'customer') or technician_user_id is not null)
);
create index care_cancel_offers_journey_idx on public.care_cancel_offers(journey_id, created_at);
create unique index care_cancel_offers_open_idx on public.care_cancel_offers(journey_id) where status = 'open';
create index care_cancel_offers_agreed_idx on public.care_cancel_offers(answered_at) where status = 'agreed';
alter table public.care_cancel_offers enable row level security;
revoke all on public.care_cancel_offers from public, anon, authenticated, service_role;
grant select on public.care_cancel_offers to service_role;

-- A paid job that isn't done yet, whose technician hasn't been paid for any of it. Call with the journey locked.
create function public.care_can_cancel_together(p_journey uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.care_journeys j join public.care_payments p on p.journey_id = j.id
      where j.id = p_journey and j.state in ('scheduled', 'in_progress') and p.status = 'held'
        and not exists (select 1 from public.care_payouts o where o.payment_id = p.id and o.status in ('sending', 'transferred')))
    and not exists (select 1 from public.care_extra_work e where e.journey_id = p_journey and e.payout_status in ('sending', 'transferred'))
$$;

-- Null for the customer, whose access the server has checked. Otherwise the technician doing this job.
create function public.care_assert_cancel_actor(p_actor uuid, p_expert uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is not null and (not exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician')
    or not exists (select 1 from public.care_technician_accounts a join public.care_experts e on e.id = a.expert_id
      where a.user_id = p_actor and a.active and e.active and a.expert_id = p_expert)) then
    raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
end $$;

create function public.care_cancel_offer(p_actor uuid, p_id uuid, p_journey uuid, p_reason text) returns public.care_cancel_offers
language plpgsql security definer set search_path = '' as $$
declare
  journey public.care_journeys;
  offer public.care_cancel_offers;
  side text := case when p_actor is null then 'customer' else 'technician' end;
begin
  select * into journey from public.care_journeys where id = p_journey for update;
  if p_id is null or not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  perform public.care_assert_cancel_actor(p_actor, journey.expert_id);
  select * into offer from public.care_cancel_offers where id = p_id;
  if found then
    if offer.journey_id <> p_journey or offer.offered_by <> side or offer.reason is distinct from p_reason then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT'; end if;
    return offer;
  end if;
  if p_reason is null or p_reason not in ('extra_work', 'not_possible', 'time', 'not_needed', 'other') then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  if not public.care_can_cancel_together(p_journey)
    or exists (select 1 from public.care_cancel_offers where journey_id = p_journey and status = 'open')
    or (select count(*) from public.care_cancel_offers where journey_id = p_journey) >= 10 then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  insert into public.care_cancel_offers(id, journey_id, offered_by, reason, technician_user_id)
    values (p_id, p_journey, side, p_reason, p_actor) returning * into offer;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.cancel_offered', 'care_journey', p_journey::text, jsonb_build_object('offer_id', p_id, 'by', side, 'reason', p_reason));
  return offer;
end $$;

-- The person who asked can only take it back. The other one can agree, which cancels the job, or say no.
create function public.care_cancel_answer(p_actor uuid, p_id uuid, p_journey uuid, p_agree boolean) returns public.care_cancel_offers
language plpgsql security definer set search_path = '' as $$
declare
  journey public.care_journeys;
  offer public.care_cancel_offers;
  own boolean;
  wanted text;
  at_time timestamptz;
begin
  -- The same lock order as care_journey_command: vehicle, request, journey.
  perform 1 from public.vehicles where id = (select vehicle_id from public.care_requests where id = p_journey) for update;
  perform 1 from public.care_requests where id = p_journey for update;
  select * into journey from public.care_journeys where id = p_journey for update;
  if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  perform public.care_assert_cancel_actor(p_actor, journey.expert_id);
  select * into offer from public.care_cancel_offers where id = p_id and journey_id = p_journey for update;
  if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  own := offer.offered_by = case when p_actor is null then 'customer' else 'technician' end;
  wanted := case when p_agree then 'agreed' when own then 'withdrawn' else 'declined' end;
  if p_agree is null or (p_agree and own) then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  if offer.status = wanted then return offer; end if;
  if offer.status <> 'open' or (p_agree and not public.care_can_cancel_together(p_journey)) then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;

  at_time := clock_timestamp();
  update public.care_cancel_offers set status = wanted, answered_at = at_time,
    technician_user_id = case when p_agree then coalesce(p_actor, technician_user_id) else technician_user_id end where id = p_id returning * into offer;
  if p_agree then
    update public.care_journeys set state = 'cancelled', revision = revision + 1, updated_at = at_time where id = p_journey;
    update public.care_requests set quote_state = 'declined', assignment_state = 'cancelled', fulfilment_state = null, updated_at = at_time where id = p_journey;
    insert into public.care_journey_events(journey_id, type, occurred_at) values (p_journey, 'booking_cancelled', at_time);
  end if;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.cancel_' || wanted, 'care_journey', p_journey::text, jsonb_build_object('offer_id', p_id));
  return offer;
end $$;

-- An unanswered question ends with the job.
create function public.care_cancel_offer_close() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.care_cancel_offers set status = 'closed', answered_at = clock_timestamp() where journey_id = new.id and status = 'open';
  return null;
end $$;
create trigger care_cancel_offer_close after update of state on public.care_journeys
  for each row when (new.state is distinct from old.state and new.state not in ('scheduled', 'in_progress'))
  execute function public.care_cancel_offer_close();

-- Agreed jobs whose money isn't back with the customer yet, including extra work they paid for. `unsent`: some of it
-- hasn't even been sent. Tried again for a week, then left to staff.
create function public.care_agreed_refunds(p_limit integer, p_journey uuid default null)
returns table(offer_id uuid, journey_id uuid, technician_user_id uuid, reason text, booking_status text, unsent boolean)
language sql stable security definer set search_path = '' as $$
  select o.id, o.journey_id, o.technician_user_id, o.reason, p.status,
    p.status = 'held' or exists (select 1 from public.care_extra_work e where e.journey_id = o.journey_id and e.payment_status = 'held')
  from public.care_cancel_offers o join public.care_payments p on p.journey_id = o.journey_id
  where o.status = 'agreed' and (p_journey is null or o.journey_id = p_journey) and o.answered_at > clock_timestamp() - interval '7 days'
    and (p.status in ('held', 'refunding')
      or exists (select 1 from public.care_extra_work e where e.journey_id = o.journey_id and e.payment_status in ('held', 'refunding')))
  order by o.answered_at, o.id limit least(greatest(p_limit, 0), 100)
$$;

revoke all on function public.care_can_cancel_together(uuid), public.care_assert_cancel_actor(uuid, uuid), public.care_cancel_offer_close()
  from public, anon, authenticated, service_role;
revoke all on function public.care_cancel_offer(uuid, uuid, uuid, text), public.care_cancel_answer(uuid, uuid, uuid, boolean),
  public.care_agreed_refunds(integer, uuid) from public, anon, authenticated;
grant execute on function public.care_cancel_offer(uuid, uuid, uuid, text), public.care_cancel_answer(uuid, uuid, uuid, boolean),
  public.care_agreed_refunds(integer, uuid) to service_role;

commit;
