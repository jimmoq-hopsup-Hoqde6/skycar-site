begin;

-- Tap a free time, pay straight away (D-056, docs/QUICK_QUOTES.md).
--
-- 1. A customer who has chosen a technician can book one of their free times without waiting for a yes (care_time_book).
-- 2. A time booked that way, also together with the price (care_choose_quote_time), is held for an hour. Unpaid, it opens again
--    and the customer keeps the technician and the price.
-- 3. "Booking confirmed" and the technician's "New job" are sent once it is paid.
-- Changed in place: care_choose_quote_time (starts the hour) and care_claim_journey_notifications (one condition).

create table public.care_time_holds (
  journey_id uuid primary key references public.care_journeys(id) on delete cascade,
  booked_at timestamptz not null,
  -- Paid, let go, or ended some other way.
  closed_at timestamptz
);
create index care_time_holds_open_idx on public.care_time_holds(booked_at) where closed_at is null;
alter table public.care_time_holds enable row level security;
revoke all on public.care_time_holds from public, anon, authenticated, service_role;

-- Starts the hour. An unpaid time isn't certain yet, so "booking confirmed" waits for the payment.
create function public.care_time_hold(p_journey uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.care_journeys where id = p_journey and state = 'scheduled') then
    raise exception 'INVALID_TRANSITION' using errcode = 'P0001'; end if;
  insert into public.care_time_holds(journey_id, booked_at) values (p_journey, clock_timestamp())
    on conflict (journey_id) do update set booked_at = excluded.booked_at, closed_at = null;
  delete from public.care_journey_notifications where journey_id = p_journey and kind = 'booking_confirmed' and status = 'pending';
end $$;

-- An hour to pay. While someone else was asked to pay, an hour after their link is over, and never more than 49 hours in all.
create function public.care_time_held_until(p_journey uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select least(greatest(h.booked_at, (select max(coalesce(l.ended_at, l.expires_at)) from public.care_payer_links l
      where l.journey_id = h.journey_id and l.created_at >= h.booked_at)) + interval '1 hour', h.booked_at + interval '49 hours')
  from public.care_time_holds h where h.journey_id = p_journey and h.closed_at is null
$$;

-- The customer books a free time of the technician they chose. Inside their published hours, not blocked, not booked and not
-- within two hours. Returns false when the same tap was already saved.
create function public.care_time_book(p_actor uuid, p_guest_key uuid, p_journey uuid, p_id uuid, p_starts timestamptz, p_ends timestamptz) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  expert uuid;
  technician uuid;
begin
  if p_id is null or p_starts is null or p_ends is null then raise exception 'VALIDATION_FAILED' using errcode = 'P0001'; end if;
  if not public.care_is_booking_customer(p_journey, p_actor, p_guest_key) then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  select expert_id into expert from public.care_journeys where id = p_journey;
  select a.user_id into technician from public.care_technician_accounts a where a.expert_id = expert and a.active limit 1;
  if technician is null then raise exception 'EXPERT_UNAVAILABLE' using errcode = 'P0001'; end if;
  -- Their calendar makes the offer, the customer accepts it: the same steps and checks as when the two agree by hand.
  if not public.care_time_offer('technician', technician, null, p_journey, p_id, p_starts, p_ends) then
    perform public.care_time_accept('customer', p_actor, p_guest_key, p_journey, p_id);
    return false;
  end if;
  -- Two customers can tap the same time. The lock is the one every confirmed booking takes, so the second one sees the first.
  perform pg_advisory_xact_lock(hashtextextended('care:expert-capacity:' || expert::text, 0));
  if p_starts < clock_timestamp() + interval '2 hours' or not public.care_time_is_free(expert, p_starts, p_ends)
    or public.care_technician_availability_check(expert, p_starts, p_ends) <> 'AVAILABLE' then
    raise exception 'SLOT_UNAVAILABLE' using errcode = 'P0001'; end if;
  perform public.care_time_accept('customer', p_actor, p_guest_key, p_journey, p_id);
  perform public.care_time_hold(p_journey);
  return true;
end $$;

-- Paid: the booking is certain. Tell the customer and the technician.
create function public.care_time_hold_paid() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.care_time_holds set closed_at = clock_timestamp() where journey_id = new.journey_id and closed_at is null;
  if found then
    insert into public.care_journey_notifications(event_id, journey_id, kind)
      select max(e.id), new.journey_id, 'booking_confirmed' from public.care_journey_events e
        where e.journey_id = new.journey_id and e.type = 'booking_confirmed' having max(e.id) is not null
      on conflict (event_id, channel) do nothing;
    -- The kind is older than repairs booked this way. The email says "New job".
    insert into public.care_journey_notifications(journey_id, kind, expert_id)
      select j.id, 'cleaning_booked', j.expert_id from public.care_journeys j where j.id = new.journey_id and j.expert_id is not null;
  end if;
  return null;
end $$;
create trigger care_time_hold_paid after update of status on public.care_payments
  for each row when (new.status = 'held' and old.status = 'awaiting_payment') execute function public.care_time_hold_paid();

-- No checkout may open, and no voucher-only payment may be taken, for a time that was let go a moment earlier.
create function public.care_time_hold_checkout_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.care_time_holds where journey_id = new.journey_id)
    and not exists (select 1 from public.care_journeys where id = new.journey_id and state = 'scheduled') then
    raise exception 'INVALID_TRANSITION' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger care_time_hold_checkout_guard before update on public.care_payments
  for each row when (old.status = 'awaiting_payment' and ((new.status = 'awaiting_payment' and new.stripe_checkout_session_id is not null
      and new.stripe_checkout_session_id is distinct from old.stripe_checkout_session_id)
    or (new.status = 'held' and new.stripe_payment_intent_id is null)))
  execute function public.care_time_hold_checkout_guard();

create function public.care_time_unpaid(p_limit integer default 10) returns table(journey_id uuid, session_id text)
language sql stable security definer set search_path = '' as $$
  select h.journey_id, p.stripe_checkout_session_id
  from public.care_time_holds h left join public.care_payments p on p.journey_id = h.journey_id
  where h.closed_at is null and public.care_time_held_until(h.journey_id) < clock_timestamp()
  order by h.booked_at limit least(greatest(p_limit, 1), 50)
$$;

-- Lets one go. The server closes its checkout at Stripe first and says which one it closed; if another was opened since, or it
-- was paid, nothing happens. The customer keeps the technician and the price, and picks a time again.
create function public.care_time_release(p_journey uuid, p_session text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  hold public.care_time_holds;
  journey public.care_journeys;
  payment public.care_payments;
  at_time timestamptz := clock_timestamp();
begin
  perform 1 from public.care_requests where id = p_journey for update;
  select * into journey from public.care_journeys where id = p_journey for update;
  select * into payment from public.care_payments where journey_id = p_journey for update;
  select * into hold from public.care_time_holds where journey_id = p_journey for update;
  if hold.journey_id is null or hold.closed_at is not null or public.care_time_held_until(p_journey) >= at_time then return false; end if;
  if journey.state <> 'scheduled' or (payment.id is not null and payment.status <> 'awaiting_payment') then
    update public.care_time_holds set closed_at = at_time where journey_id = p_journey;
    return false;
  end if;
  if payment.stripe_checkout_session_id is distinct from p_session then return false; end if;
  update public.care_journeys set state = 'booking_requested', starts_at = null, ends_at = null, revision = revision + 1, updated_at = at_time where id = p_journey;
  update public.care_requests set assignment_state = 'reserved', fulfilment_state = null, updated_at = at_time where id = p_journey;
  update public.care_time_holds set closed_at = at_time where journey_id = p_journey;
  -- It is the customer's turn, so nobody is chased for an answer.
  delete from public.care_waits where journey_id = p_journey and kind = 'booking';
  insert into public.care_journey_events(journey_id, type, occurred_at) values (p_journey, 'booking_released', at_time);
  insert into public.care_journey_notifications(event_id, journey_id, kind)
    select max(e.id), p_journey, 'booking_released' from public.care_journey_events e where e.journey_id = p_journey and e.type = 'booking_released'
    on conflict (event_id, channel) do nothing;
  return true;
end $$;

do $patch$
declare
  item record;
  definition text;
begin
  for item in select * from (values
    ('public.care_choose_quote_time(uuid,uuid,uuid,uuid,jsonb,timestamptz)', $a$return result || jsonb_build_object('state', 'scheduled');$a$,
      $b$perform public.care_time_hold(p_id);
  return result || jsonb_build_object('state', 'scheduled');$b$),
    ('public.care_claim_journey_notifications(integer)', $a$when c.kind = 'booking_released' and j.state not in ('review', 'quotes_ready') then null$a$,
      $b$when c.kind = 'booking_released' and j.state not in ('review', 'quotes_ready') and not (j.state = 'booking_requested' and j.starts_at is null) then null$b$)
  ) as v(fn, was, becomes) loop
    definition := pg_get_functiondef(item.fn::regprocedure);
    if length(definition) - length(replace(definition, item.was, '')) <> length(item.was) then raise exception '% has changed', item.fn; end if;
    execute replace(definition, item.was, item.becomes);
  end loop;
end $patch$;

revoke all on function public.care_time_hold(uuid), public.care_time_held_until(uuid), public.care_time_book(uuid, uuid, uuid, uuid, timestamptz, timestamptz),
  public.care_time_hold_paid(), public.care_time_hold_checkout_guard(), public.care_time_unpaid(integer), public.care_time_release(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.care_time_hold(uuid), public.care_time_held_until(uuid), public.care_time_book(uuid, uuid, uuid, uuid, timestamptz, timestamptz),
  public.care_time_unpaid(integer), public.care_time_release(uuid, text) to service_role;

commit;
