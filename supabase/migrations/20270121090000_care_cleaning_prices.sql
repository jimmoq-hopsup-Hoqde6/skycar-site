-- Cleaning price lists (D-025): technicians set their price for each cleaning package and car size in advance.
-- Customers see those prices straight away, choose a free time and are booked at once. Repairs are still quoted per job.
-- See docs/CLEANING_PRICES.md. Nothing here runs until FEATURE_CLEANING_PRICES is on.
--
-- Replaces one existing function: care_claim_journey_notifications (from 20270106090000), only to send 'cleaning_booked'
-- to the technician. care_journey_command, care_dispatch_job and care_payment_start stay as they are.
begin;

create table public.care_technician_cleaning_prices (
  expert_id uuid not null references public.care_experts(id) on delete cascade,
  package text not null check (package in ('exterior', 'inside_out', 'deep_interior', 'full_detail', 'exterior_detail')),
  size text not null check (size in ('small', 'medium', 'large')),
  -- The technician's own price before GST, as in every quote. Skycar's fee and GST are added on the quote (D-011).
  price_cents integer not null check (price_cents between 2000 and 500000),
  minutes integer not null check (minutes between 30 and 600 and minutes % 15 = 0),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (expert_id, package, size)
);

-- What the customer chose for a cleaning request, with the wording they saw.
create table public.care_cleaning_choices (
  request_id uuid primary key,
  package text not null check (package in ('exterior', 'inside_out', 'deep_interior', 'full_detail', 'exterior_detail')),
  size text not null check (size in ('small', 'medium', 'large')),
  scope_summary text not null check (length(btrim(scope_summary)) between 10 and 2000),
  created_at timestamptz not null default clock_timestamp()
);

-- Bookings made straight from a price list. Open until paid or let go.
create table public.care_cleaning_bookings (
  journey_id uuid primary key references public.care_journeys(id) on delete cascade,
  booked_at timestamptz not null,
  closed_at timestamptz
);
create index care_cleaning_bookings_open_idx on public.care_cleaning_bookings(booked_at) where closed_at is null;

alter table public.care_reviewed_quotes add column from_price_list boolean not null default false;

alter table public.care_technician_cleaning_prices enable row level security;
alter table public.care_cleaning_choices enable row level security;
alter table public.care_cleaning_bookings enable row level security;
revoke all on public.care_technician_cleaning_prices, public.care_cleaning_choices, public.care_cleaning_bookings
  from public, anon, authenticated, service_role;
grant select on public.care_cleaning_choices, public.care_cleaning_bookings to service_role;
grant insert, update on public.care_cleaning_bookings to service_role;

-- Add to whatever these checks allow now, so values from other migrations are kept.
do $$
declare
  item record;
  allowed text;
begin
  for item in select * from (values
    ('care_journey_events', 'care_journey_events_type_check', '(%s) or type = any (array[''prices_ready'', ''booking_released''])'),
    ('care_journey_notifications', 'care_journey_notifications_kind_check', '(%s) or kind = any (array[''cleaning_booked'', ''booking_released''])'),
    ('care_journey_notifications', 'care_journey_notifications_recipient_check', 'case kind when ''cleaning_booked'' then expert_id is not null and event_id is null when ''booking_released'' then expert_id is null and event_id is not null else (%s) end')
  ) as v(tab, con, extended) loop
    select pg_get_expr(c.conbin, c.conrelid) into strict allowed from pg_constraint c
      where c.conrelid = format('public.%I', item.tab)::regclass and c.conname = item.con;
    execute format('alter table public.%I drop constraint %I, add constraint %I check (%s)', item.tab, item.con, item.con, format(item.extended, allowed));
  end loop;
end $$;

-- A technician's own price list. Without p_prices it only reads; with it, the whole list is replaced.
create function public.care_technician_cleaning_prices(p_actor uuid, p_prices jsonb default null) returns jsonb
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
    if not offers_cleaning or jsonb_typeof(p_prices) <> 'array' or jsonb_array_length(p_prices) > 15 then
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

-- Start times a technician really has free over the next two weeks: inside their hours, not blocked, at least three
-- hours from now, and half an hour of travel away from their other jobs. p_except leaves out one booking.
create function public.care_cleaning_slots(p_expert uuid, p_minutes integer, p_except uuid default null) returns setof timestamptz
language plpgsql stable security definer set search_path = '' as $$
declare
  travel constant interval := interval '30 minutes';
  today date := (clock_timestamp() at time zone 'Australia/Adelaide')::date;
begin
  return query
  with busy as (
    select coalesce(range_agg(tstzrange(t.starts_at - travel, t.ends_at + travel, '[)')), '{}'::tstzmultirange) as taken
    from (
      select j.starts_at, j.ends_at from public.care_journeys j
        where j.expert_id = p_expert and j.id is distinct from p_except
          and j.state in ('booking_requested', 'scheduled', 'in_progress', 'cancellation_requested')
      union all
      select w.starts_at, w.ends_at from public.care_work_problems w join public.care_journeys j on j.id = w.journey_id
        where j.expert_id = p_expert and w.status = 'booked'
    ) t where t.starts_at < t.ends_at and t.ends_at > clock_timestamp() - interval '1 day'
  )
  select s.at
  from public.care_experts e
  cross join lateral public.care_technician_open_gaps(e.id, today, least(today + 14, e.insurance_valid_until)) g
  cross join busy
  cross join lateral generate_series(
    date_bin(interval '30 minutes', g.starts_at + interval '30 minutes' - interval '1 microsecond', timestamptz '2000-01-01 00:00:00+00'),
    g.ends_at - make_interval(mins => p_minutes), interval '30 minutes') s(at)
  where e.id = p_expert and e.active and s.at >= clock_timestamp() + interval '3 hours'
    and not busy.taken && tstzrange(s.at, s.at + make_interval(mins => p_minutes), '[)')
  order by s.at;
end $$;

-- Prices for one area and car size, before a request exists. Prices are the technicians' own (before the fee and GST):
-- the server turns them into customer totals and never sends these to a browser.
create function public.care_cleaning_offers(p_postcode text, p_size text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('expert_id', e.id, 'name', e.business_name, 'package', p.package,
      'price_cents', p.price_cents, 'minutes', p.minutes, 'next_start', next.at, 'rating_average', reviews.average, 'rating_count', reviews.total)
      order by p.price_cents, next.at, e.id), '[]'::jsonb)
  from public.care_technician_cleaning_prices p
  join public.care_experts e on e.id = p.expert_id
  cross join lateral (select round(avg(r.stars), 1) as average, count(*) as total from public.care_technician_reviews r where r.expert_id = e.id) reviews
  cross join lateral (select min(s) as at from public.care_cleaning_slots(e.id, p.minutes) s) next
  where p.size = p_size and next.at is not null
    and public.care_expert_can_be_asked(e.id, 'cleaning', p_postcode, null, null);
$$;

-- Brings a request's price-list quotes up to date: every technician who was asked and has a price for this package and
-- size gets a quote at their next free time. A quote keeps its price for a day. Returns how many are ready.
create function public.care_cleaning_refresh(p_journey uuid) returns integer
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  choice public.care_cleaning_choices;
  journey public.care_journeys;
  customer uuid; vehicle uuid;
  now_at timestamptz := clock_timestamp();
  target record; next_at timestamptz; made integer := 0; ready integer;
begin
  select * into choice from public.care_cleaning_choices where request_id = p_journey;
  if not found then return 0; end if;
  -- Shared lock order: vehicle, request, journey.
  select r.customer_id, r.vehicle_id into customer, vehicle from public.care_requests r where r.id = p_journey;
  if found then
    perform 1 from public.vehicles where id = vehicle and owner_id = customer and archived_at is null for update;
    if not found then return 0; end if;
    perform 1 from public.care_requests where id = p_journey for update;
  end if;
  select * into journey from public.care_journeys where id = p_journey for update;
  if not found or journey.state not in ('review', 'quotes_ready') or journey.expert_id is not null then return 0; end if;

  for target in
    select e.id, e.business_name, e.description, a.user_id, p.price_cents, p.minutes,
      q.id as quote_id, q.from_price_list, q.expires_at, q.starts_at, q.ends_at, q.technician_price_cents
    from public.care_technician_invitations i
    join public.care_experts e on e.id = i.expert_id and e.active and 'cleaning' = any(e.services)
      and (journey.customer_details->>'postcode') = any(e.postcodes)
    join public.care_technician_accounts a on a.expert_id = e.id and a.active
    join public.user_roles r on r.user_id = a.user_id and r.role = 'technician'
    left join public.care_technician_cleaning_prices p on p.expert_id = e.id and p.package = choice.package and p.size = choice.size
    left join public.care_reviewed_quotes q on q.journey_id = p_journey and q.expert_id = e.id and q.status = 'issued'
    where i.journey_id = p_journey and i.active
    order by e.id
  loop
    -- A price the technician sent by hand for this job stands.
    continue when target.quote_id is not null and not target.from_price_list;
    if target.quote_id is not null and target.expires_at > now_at then
      if exists (select 1 from public.care_cleaning_slots(target.id, (extract(epoch from target.ends_at - target.starts_at) / 60)::integer) s where s = target.starts_at) then
        continue;
      end if;
      -- Same price, but that time has gone.
      target.price_cents := target.technician_price_cents;
      target.minutes := (extract(epoch from target.ends_at - target.starts_at) / 60)::integer;
    end if;
    if target.price_cents is not null then
      select min(s) into next_at from public.care_cleaning_slots(target.id, target.minutes) s;
    else next_at := null; end if;
    if target.quote_id is not null then
      update public.care_reviewed_quotes set status = case when next_at is null then 'withdrawn' else 'superseded' end where id = target.quote_id;
      made := made + 1;
    end if;
    continue when next_at is null;
    insert into public.care_reviewed_quotes(journey_id, expert_id, expert_name, expert_description, scope_summary, total_price_cents,
        expires_at, starts_at, ends_at, submitted_by_technician, from_price_list)
      values (p_journey, target.id, target.business_name, target.description, choice.scope_summary, target.price_cents,
        least(now_at + interval '24 hours', next_at), next_at, next_at + make_interval(mins => target.minutes), target.user_id, true);
    made := made + 1;
    -- Their price is already there, so they aren't asked to quote.
    delete from public.care_journey_notifications n where n.journey_id = p_journey and n.expert_id = target.id and n.kind = 'job_invited' and n.status = 'pending';
  end loop;

  select count(*) into ready from public.care_reviewed_quotes where journey_id = p_journey and status = 'issued';
  if made > 0 or (ready > 0) <> (journey.state = 'quotes_ready') then
    update public.care_journeys set state = case when ready > 0 then 'quotes_ready' else 'review' end, revision = revision + 1, updated_at = now_at where id = p_journey;
    if customer is not null then
      update public.care_requests set quote_state = case when ready > 0 then 'issued' else 'in_review' end, updated_at = now_at where id = p_journey;
    end if;
    if ready > 0 and journey.state = 'review' then
      insert into public.care_journey_events(journey_id, type, occurred_at) values (p_journey, 'prices_ready', now_at);
    end if;
  end if;
  return ready;
end $$;

-- The customer chooses a package and car size, with their request or afterwards. It can change until they book.
create function public.care_cleaning_choose(p_journey uuid, p_actor uuid, p_guest_key uuid, p_package text, p_size text, p_scope text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  before public.care_cleaning_choices;
  journey public.care_journeys;
  customer uuid; vehicle uuid; service text;
begin
  if not public.care_is_booking_customer(p_journey, p_actor, p_guest_key) then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  select r.customer_id, r.vehicle_id, r.service into customer, vehicle, service from public.care_requests r where r.id = p_journey;
  if found then
    perform 1 from public.vehicles where id = vehicle for update;
    perform 1 from public.care_requests where id = p_journey for update;
  else select g.payload->>'service' into service from public.care_guest_requests g where g.id = p_journey; end if;
  select * into journey from public.care_journeys where id = p_journey for update;
  if service is distinct from 'cleaning' or (journey.id is not null and (journey.state not in ('review', 'quotes_ready') or journey.expert_id is not null)) then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  select * into before from public.care_cleaning_choices where request_id = p_journey for update;
  begin
    insert into public.care_cleaning_choices(request_id, package, size, scope_summary) values (p_journey, p_package, p_size, p_scope)
      on conflict (request_id) do update set package = excluded.package, size = excluded.size, scope_summary = excluded.scope_summary;
  exception when check_violation or not_null_violation then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
  end;
  if before.request_id is not null and (before.package, before.size) is distinct from (p_package, p_size) then
    update public.care_reviewed_quotes set status = 'superseded' where journey_id = p_journey and status = 'issued' and from_price_list;
  end if;
end $$;

-- Free start times for one price-list quote.
create function public.care_cleaning_times(p_journey uuid, p_actor uuid, p_guest_key uuid, p_quote uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare quote public.care_reviewed_quotes;
begin
  if not public.care_is_booking_customer(p_journey, p_actor, p_guest_key) then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  select * into quote from public.care_reviewed_quotes where id = p_quote and journey_id = p_journey and from_price_list and status = 'issued';
  if not found then raise exception using errcode = 'P0001', message = 'QUOTE_EXPIRED'; end if;
  return (select coalesce(jsonb_agg(s order by s), '[]'::jsonb)
    from public.care_cleaning_slots(quote.expert_id, (extract(epoch from quote.ends_at - quote.starts_at) / 60)::integer) s);
end $$;

-- Books a price-list quote at a free time, at once: the technician agreed to it by publishing the price and their hours.
-- Uses the same command as every other booking for the customer's choice, then the same checks as staff confirming one.
create function public.care_cleaning_book(p_journey uuid, p_actor uuid, p_guest_key uuid, p_key uuid, p_quote uuid, p_starts timestamptz, p_address text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  quote public.care_reviewed_quotes;
  journey public.care_journeys;
  customer uuid; vehicle uuid;
  minutes integer; target uuid; at_time timestamptz;
begin
  if current_user <> 'service_role' then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if not public.care_is_booking_customer(p_journey, p_actor, p_guest_key) then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  if p_key is null or p_starts is null then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  select r.customer_id, r.vehicle_id into customer, vehicle from public.care_requests r where r.id = p_journey;
  if found then
    perform 1 from public.vehicles where id = vehicle for update;
    perform 1 from public.care_requests where id = p_journey for update;
  end if;
  select * into journey from public.care_journeys where id = p_journey for update;
  if not found then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  select * into quote from public.care_reviewed_quotes where id = p_quote and journey_id = p_journey and from_price_list for update;
  if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  -- The same booking sent twice.
  if journey.state = 'scheduled' and journey.expert_id = quote.expert_id and journey.starts_at = p_starts then
    return jsonb_build_object('id', p_journey, 'state', journey.state, 'revision', journey.revision, 'replayed', true);
  end if;
  if journey.state <> 'quotes_ready' then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  if quote.status <> 'issued' or quote.expires_at <= clock_timestamp() then raise exception using errcode = 'P0001', message = 'QUOTE_EXPIRED'; end if;

  -- Bookings for one technician take turns, as when staff confirm.
  perform pg_advisory_xact_lock(hashtextextended('care:expert-capacity:' || quote.expert_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('care:technician-availability-schedule:' || quote.expert_id::text, 0));
  minutes := (extract(epoch from quote.ends_at - quote.starts_at) / 60)::integer;
  if not exists (select 1 from public.care_cleaning_slots(quote.expert_id, minutes) s where s = p_starts) then
    raise exception using errcode = 'P0001', message = 'SLOT_UNAVAILABLE';
  end if;
  target := quote.id;
  if quote.starts_at <> p_starts then
    -- The same price at the time they picked.
    update public.care_reviewed_quotes set status = 'superseded' where id = quote.id;
    insert into public.care_reviewed_quotes(journey_id, expert_id, expert_name, expert_description, scope_summary, total_price_cents,
        expires_at, starts_at, ends_at, submitted_by_technician, from_price_list)
      values (p_journey, quote.expert_id, quote.expert_name, quote.expert_description, quote.scope_summary, quote.technician_price_cents,
        least(quote.expires_at, p_starts), p_starts, p_starts + make_interval(mins => minutes), quote.submitted_by_technician, true)
      returning id into target;
  end if;
  perform public.care_journey_command('select_quote', p_journey, p_actor, p_guest_key, p_key, jsonb_build_object('quote_id', target, 'address', p_address));
  at_time := clock_timestamp();
  update public.care_journeys set state = 'scheduled', revision = revision + 1, updated_at = at_time where id = p_journey returning * into journey;
  if customer is not null then
    update public.care_requests set assignment_state = 'accepted', fulfilment_state = 'scheduled', updated_at = at_time where id = p_journey;
  end if;
  insert into public.care_journey_events(journey_id, type, occurred_at) values (p_journey, 'booking_confirmed', at_time);
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.book_from_price_list', 'care_journey', p_journey::text, jsonb_build_object('quote_id', target));
  insert into public.care_cleaning_bookings(journey_id, booked_at) values (p_journey, at_time)
    on conflict (journey_id) do update set booked_at = excluded.booked_at, closed_at = null;
  return jsonb_build_object('id', p_journey, 'state', journey.state, 'revision', journey.revision, 'replayed', false);
end $$;

-- An unpaid time isn't certain yet, so "booking confirmed" waits for the payment (care_cleaning_paid below).
create function public.care_cleaning_hold_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.care_journey_notifications where journey_id = new.journey_id and kind = 'booking_confirmed' and status = 'pending';
  return null;
end $$;
create trigger care_cleaning_hold_email after insert or update of booked_at on public.care_cleaning_bookings
  for each row execute function public.care_cleaning_hold_email();

-- Paid: the booking is certain. Tell the customer and the technician.
create function public.care_cleaning_paid() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.care_cleaning_bookings set closed_at = clock_timestamp() where journey_id = new.journey_id and closed_at is null;
  if found then
    insert into public.care_journey_notifications(event_id, journey_id, kind)
      select max(e.id), new.journey_id, 'booking_confirmed' from public.care_journey_events e
        where e.journey_id = new.journey_id and e.type = 'booking_confirmed' having max(e.id) is not null
      on conflict (event_id, channel) do nothing;
    insert into public.care_journey_notifications(journey_id, kind, expert_id)
      select j.id, 'cleaning_booked', j.expert_id from public.care_journeys j where j.id = new.journey_id and j.expert_id is not null;
  end if;
  return null;
end $$;
create trigger care_cleaning_paid after update of status on public.care_payments
  for each row when (new.status = 'held' and old.status = 'awaiting_payment') execute function public.care_cleaning_paid();

-- No checkout may open, and no voucher-only payment may be taken, for a time that was let go a moment earlier.
create function public.care_cleaning_checkout_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.care_cleaning_bookings where journey_id = new.journey_id)
    and not exists (select 1 from public.care_journeys where id = new.journey_id and state = 'scheduled') then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION';
  end if;
  return new;
end $$;
create trigger care_cleaning_checkout_guard before update on public.care_payments
  for each row when (old.status = 'awaiting_payment' and ((new.status = 'awaiting_payment' and new.stripe_checkout_session_id is not null
      and new.stripe_checkout_session_id is distinct from old.stripe_checkout_session_id)
    or (new.status = 'held' and new.stripe_payment_intent_id is null)))
  execute function public.care_cleaning_checkout_guard();

-- Times held for an hour without a payment.
create function public.care_cleaning_unpaid(p_limit integer default 10) returns table(journey_id uuid, session_id text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  return query select b.journey_id, p.stripe_checkout_session_id
    from public.care_cleaning_bookings b left join public.care_payments p on p.journey_id = b.journey_id
    where b.closed_at is null and b.booked_at < clock_timestamp() - interval '1 hour'
    order by b.booked_at limit least(greatest(p_limit, 1), 50);
end $$;

-- Lets one go. The server closes its checkout at Stripe first and says which one it closed; if another was opened since,
-- or it was paid, nothing happens. The customer keeps their request and can choose a time again.
create function public.care_cleaning_release(p_journey uuid, p_session text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  booking public.care_cleaning_bookings;
  journey public.care_journeys;
  payment public.care_payments;
  customer uuid; vehicle uuid; at_time timestamptz := clock_timestamp();
begin
  select r.customer_id, r.vehicle_id into customer, vehicle from public.care_requests r where r.id = p_journey;
  if found then
    perform 1 from public.vehicles where id = vehicle for update;
    perform 1 from public.care_requests where id = p_journey for update;
  end if;
  select * into journey from public.care_journeys where id = p_journey for update;
  select * into payment from public.care_payments where journey_id = p_journey for update;
  select * into booking from public.care_cleaning_bookings where journey_id = p_journey for update;
  if booking.journey_id is null or booking.closed_at is not null or booking.booked_at >= at_time - interval '1 hour' then return false; end if;
  if journey.state <> 'scheduled' or (payment.id is not null and payment.status <> 'awaiting_payment') then
    -- Cancelled, or handled some other way.
    update public.care_cleaning_bookings set closed_at = at_time where journey_id = p_journey;
    return false;
  end if;
  if payment.stripe_checkout_session_id is distinct from p_session then return false; end if;
  update public.care_reviewed_quotes set status = 'withdrawn' where id = journey.selected_quote_id;
  update public.care_journeys set state = 'review', selected_quote_id = null, expert_id = null, starts_at = null, ends_at = null,
    revision = revision + 1, updated_at = at_time where id = p_journey;
  if customer is not null then
    update public.care_requests set quote_state = 'in_review', assignment_state = 'none', fulfilment_state = null, updated_at = at_time where id = p_journey;
  end if;
  update public.care_cleaning_bookings set closed_at = at_time where journey_id = p_journey;
  update public.care_job_dispatches set status = 'pending' where request_id = p_journey;
  insert into public.care_journey_events(journey_id, type, occurred_at) values (p_journey, 'booking_released', at_time);
  insert into public.care_journey_notifications(event_id, journey_id, kind)
    select max(e.id), p_journey, 'booking_released' from public.care_journey_events e where e.journey_id = p_journey and e.type = 'booking_released';
  perform public.care_cleaning_refresh(p_journey);
  return true;
end $$;

-- As in 20270106090000, plus cleaning_booked (to the technician) and booking_released (only while it is still true).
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
    when c.kind = 'cleaning_booked' then (
      select t.email::text from public.care_technician_accounts a join auth.users t on t.id = a.user_id
      where a.expert_id = c.expert_id and a.active and j.expert_id = c.expert_id and j.state = 'scheduled')
    when c.kind = 'booking_released' and j.state not in ('review', 'quotes_ready') then null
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

revoke all on function public.care_technician_cleaning_prices(uuid, jsonb), public.care_cleaning_slots(uuid, integer, uuid),
  public.care_cleaning_offers(text, text), public.care_cleaning_refresh(uuid),
  public.care_cleaning_choose(uuid, uuid, uuid, text, text, text), public.care_cleaning_times(uuid, uuid, uuid, uuid),
  public.care_cleaning_book(uuid, uuid, uuid, uuid, uuid, timestamptz, text), public.care_cleaning_unpaid(integer),
  public.care_cleaning_release(uuid, text), public.care_cleaning_hold_email(), public.care_cleaning_paid(),
  public.care_cleaning_checkout_guard() from public, anon, authenticated, service_role;
grant execute on function public.care_technician_cleaning_prices(uuid, jsonb), public.care_cleaning_slots(uuid, integer, uuid),
  public.care_cleaning_offers(text, text), public.care_cleaning_refresh(uuid),
  public.care_cleaning_choose(uuid, uuid, uuid, text, text, text), public.care_cleaning_times(uuid, uuid, uuid, uuid),
  public.care_cleaning_book(uuid, uuid, uuid, uuid, uuid, timestamptz, text), public.care_cleaning_unpaid(integer),
  public.care_cleaning_release(uuid, text) to service_role;

commit;
