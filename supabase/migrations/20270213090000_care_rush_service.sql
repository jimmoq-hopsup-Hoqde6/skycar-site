begin;

-- When the customer needs it: a window with an optional day, or the 24-hour service (docs/RUSH_SERVICE.md, D-047).
--
-- 1. care_request_days: "in the next 7 days", "in the next 14 days" or flexible, and a day the customer would like best.
-- 2. care_quote_times: up to three times a technician offers with their price. The customer taps one, and that books it.
-- 3. care_rush_jobs: the 24-hour service. A fixed extra on top of the price, all of it for the technician, without Skycar's fee.
--    It is taken off again when the work doesn't start within 24 hours of the request. Money already paid goes back to the card.
-- 4. Top technicians (finished jobs and ratings, never a paid membership) see a 24-hour job first, for one hour.
--
-- Without a 24-hour job every price, payout, invoice and dispatch works exactly as before.
-- Replaced: care_reviewed_quote_lock_pricing() and the check care_reviewed_quotes_d011_pricing (both now know the extra).
-- Changed in place, so other scripts' changes are kept: care_dispatch_job (one condition and one line), care_issue_invoices (amounts).

-- ---- When the customer needs it ---------------------------------------------------------------------------------------------
create table public.care_request_days (
  request_id uuid primary key references public.care_job_dispatches(request_id) on delete cascade,
  time_window text not null check (time_window in ('week', 'fortnight', 'flexible', 'rush')),
  -- The last Adelaide day of the window. Empty for flexible and for the 24-hour service, which has its own deadline.
  last_day date,
  preferred_day date,
  created_at timestamptz not null default clock_timestamp(),
  check ((last_day is not null) = (time_window in ('week', 'fortnight'))),
  check (time_window <> 'rush' or preferred_day is null)
);

create table public.care_quote_times (
  quote_id uuid not null references public.care_reviewed_quotes(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  primary key (quote_id, starts_at),
  check (ends_at > starts_at and ends_at - starts_at between interval '30 minutes' and interval '10 hours')
);

-- ---- The 24-hour service ----------------------------------------------------------------------------------------------------
-- Change a number here and it counts for new requests. Jobs already sent keep the extra they were sent with.
create table public.care_rush_settings (
  only_row boolean primary key default true check (only_row),
  technician_cents integer not null default 8000 check (technician_cents between 1000 and 100000),
  hours integer not null default 24 check (hours between 1 and 72),
  top_minutes integer not null default 60 check (top_minutes between 0 and 600),
  top_jobs integer not null default 10 check (top_jobs >= 0),
  top_ratings integer not null default 5 check (top_ratings >= 0),
  top_average numeric(2,1) not null default 4.7 check (top_average between 1 and 5)
);
insert into public.care_rush_settings default values;

create table public.care_rush_jobs (
  request_id uuid primary key references public.care_job_dispatches(request_id) on delete cascade,
  -- The technician's extra before GST, and the GST on it. The customer pays the two together.
  technician_cents integer not null check (technician_cents > 0),
  gst_cents integer not null check (gst_cents >= 0),
  deadline timestamptz not null,
  -- Until then only top technicians are asked. Empty until the job goes out.
  top_until timestamptz,
  everyone_at timestamptz,
  status text not null default 'active' check (status in ('active', 'ended')),
  ended_reason text check (ended_reason in ('too_late', 'later_time', 'customer')),
  ended_at timestamptz,
  -- Paid before it ended, so it goes back to the card. 'staff': the card paid too little for that, so a person has to look.
  refund_status text check (refund_status in ('due', 'done', 'staff')),
  stripe_refund_id text unique check (stripe_refund_id ~ '^(re|pyr)_[A-Za-z0-9]{1,250}$'),
  refunded_at timestamptz,
  check ((status = 'ended') = (ended_reason is not null and ended_at is not null)),
  check (refund_status is null or status = 'ended'),
  check ((refund_status is not distinct from 'done') = (refunded_at is not null))
);
create index care_rush_jobs_open_idx on public.care_rush_jobs(deadline) where status = 'active';
create index care_rush_jobs_refund_idx on public.care_rush_jobs(ended_at) where refund_status = 'due';

alter table public.care_request_days enable row level security;
alter table public.care_quote_times enable row level security;
alter table public.care_rush_settings enable row level security;
alter table public.care_rush_jobs enable row level security;
revoke all on public.care_request_days, public.care_quote_times, public.care_rush_settings, public.care_rush_jobs from public, anon, authenticated, service_role;
grant select on public.care_request_days, public.care_quote_times, public.care_rush_settings, public.care_rush_jobs to service_role;

-- Saved right after the request, before its photos and before any technician is asked. Repeating it changes nothing.
create function public.care_request_days_save(p_id uuid, p_window text, p_day date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  sent timestamptz;
  today date := (clock_timestamp() at time zone 'Australia/Adelaide')::date;
  until_day date := case p_window when 'week' then today + 7 when 'fortnight' then today + 14 end;
  rules public.care_rush_settings;
begin
  select d.created_at into sent from public.care_job_dispatches d where d.request_id = p_id;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if exists (select 1 from public.care_request_days where request_id = p_id) then return; end if;
  if p_window is null or p_window not in ('week', 'fortnight', 'flexible', 'rush') or (p_window = 'rush' and p_day is not null)
    or p_day < today or p_day > coalesce(until_day, today + 90) then
    raise exception 'VALIDATION_FAILED' using errcode = 'P0001'; end if;
  insert into public.care_request_days(request_id, time_window, last_day, preferred_day) values (p_id, p_window, until_day, p_day);
  if p_window = 'rush' then
    if not exists (select 1 from public.care_guest_requests g where g.id = p_id and g.payload ->> 'service' = 'repair'
      union all select 1 from public.care_requests r where r.id = p_id and r.service = 'repair') then
      raise exception 'VALIDATION_FAILED' using errcode = 'P0001'; end if;
    select * into strict rules from public.care_rush_settings;
    insert into public.care_rush_jobs(request_id, technician_cents, gst_cents, deadline)
      values (p_id, rules.technician_cents, (rules.technician_cents * 10 + 50) / 100, sent + make_interval(hours => rules.hours));
  end if;
end $$;

-- ---- The extra on a price ---------------------------------------------------------------------------------------------------
-- technician_price_cents stays the technician's price for the work, which is what the quoting AI learns from.
alter table public.care_reviewed_quotes
  add column rush_cents integer not null default 0 check (rush_cents >= 0),
  add column rush_gst_cents integer not null default 0 check (rush_gst_cents >= 0),
  drop constraint care_reviewed_quotes_d011_pricing,
  add constraint care_reviewed_quotes_d011_pricing check (
    (technician_price_cents is null and service_fee_cents is null and gst_cents is null and rush_cents = 0 and rush_gst_cents = 0)
    or (
      technician_price_cents between 1 and 79000000
      and service_fee_cents = ((technician_price_cents::bigint * 15 + 50) / 100)
      and gst_cents = (((technician_price_cents + service_fee_cents)::bigint * 10 + 50) / 100)
      and total_price_cents = technician_price_cents + service_fee_cents + gst_cents + rush_cents + rush_gst_cents
    )
  );

-- Runs after care_reviewed_quote_apply_pricing: triggers go in order of their names.
create function public.care_reviewed_quote_rush() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  rush public.care_rush_jobs;
begin
  if new.rush_cents <> 0 or new.rush_gst_cents <> 0 then raise exception 'VALIDATION_FAILED' using errcode = 'P0001'; end if;
  select * into rush from public.care_rush_jobs where request_id = new.journey_id and status = 'active' and deadline > clock_timestamp();
  if found and (new.starts_at is null or new.starts_at <= rush.deadline) then
    new.rush_cents := rush.technician_cents;
    new.rush_gst_cents := rush.gst_cents;
    new.total_price_cents := new.total_price_cents + rush.technician_cents + rush.gst_cents;
  end if;
  return new;
end $$;
create trigger care_reviewed_quote_rush before insert on public.care_reviewed_quotes
  for each row execute function public.care_reviewed_quote_rush();

-- As in 20261209090000: a price never changes. The one exception is taking the whole extra off.
create or replace function public.care_reviewed_quote_lock_pricing() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.technician_price_cents, new.service_fee_cents, new.gst_cents) is distinct from (old.technician_price_cents, old.service_fee_cents, old.gst_cents)
    or ((new.total_price_cents, new.rush_cents, new.rush_gst_cents) is distinct from (old.total_price_cents, old.rush_cents, old.rush_gst_cents)
      and (new.total_price_cents, new.rush_cents, new.rush_gst_cents) is distinct from (old.total_price_cents - old.rush_cents - old.rush_gst_cents, 0, 0)) then
    raise exception 'INVALID_TRANSITION' using errcode = 'P0001';
  end if;
  return new;
end $$;

-- All of the extra goes to the technician, with GST on it when they are registered, like the rest of their price.
create function public.care_payout_rush() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  extra integer;
begin
  select q.rush_cents into extra from public.care_payments p join public.care_reviewed_quotes q on q.id = p.quote_id where p.id = new.payment_id;
  if coalesce(extra, 0) > 0 then
    if new.gst_cents > 0 then new.gst_cents := (((new.technician_price_cents + extra)::bigint * 10 + 50) / 100)::integer; end if;
    new.technician_price_cents := new.technician_price_cents + extra;
    new.amount_cents := new.technician_price_cents + new.gst_cents;
  end if;
  return new;
end $$;
create trigger care_payout_rush before insert on public.care_payouts
  for each row execute function public.care_payout_rush();

-- ---- Taking the extra off ---------------------------------------------------------------------------------------------------
create function public.care_rush_end(p_id uuid, p_reason text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  rush public.care_rush_jobs;
  payment public.care_payments;
  refund text;
begin
  select * into rush from public.care_rush_jobs where request_id = p_id and status = 'active' for update;
  if not found then return false; end if;
  select * into payment from public.care_payments where journey_id = p_id for update;
  if payment.status = 'held' then
    -- A refund of the whole card payment would count as a cancelled booking, so that is left to a person.
    refund := case when payment.amount_cents - coalesce(payment.partial_refunded_cents, 0) > rush.technician_cents + rush.gst_cents then 'due' else 'staff' end;
  end if;
  update public.care_rush_jobs set status = 'ended', ended_reason = p_reason, ended_at = clock_timestamp(), refund_status = refund where request_id = p_id;
  update public.care_reviewed_quotes set total_price_cents = total_price_cents - rush_cents - rush_gst_cents, rush_cents = 0, rush_gst_cents = 0
    where journey_id = p_id and status in ('issued', 'selected') and rush_cents > 0;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (null, 'care.rush_ended', 'care_journey', p_id::text, jsonb_build_object('reason', p_reason, 'refund', refund));
  return true;
end $$;

-- The 24 hours are over and the work hasn't started. p_paying: the customer is opening the payment now, so the price has to be
-- settled first. Otherwise a card form that is already open keeps its price, and the extra goes back after the payment.
create function public.care_rush_settle(p_id uuid, p_paying boolean default false) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  journey public.care_journeys;
begin
  if not exists (select 1 from public.care_rush_jobs where request_id = p_id and status = 'active' and deadline <= clock_timestamp()) then return false; end if;
  select * into journey from public.care_journeys where id = p_id for update;
  if journey.state not in ('review', 'quotes_ready', 'booking_requested', 'scheduled') then return false; end if;
  if not p_paying and exists (select 1 from public.care_payments p where p.journey_id = p_id and p.status = 'awaiting_payment' and p.stripe_checkout_session_id is not null) then
    return false; end if;
  return public.care_rush_end(p_id, 'too_late');
end $$;

-- A time after the 24 hours, or work that starts late.
create function public.care_rush_follow_booking() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  due timestamptz;
begin
  select deadline into due from public.care_rush_jobs where request_id = new.id and status = 'active';
  if not found then return null; end if;
  if new.state = 'scheduled' and new.starts_at > due then perform public.care_rush_end(new.id, 'later_time');
  elsif new.state = 'in_progress' and clock_timestamp() > due then perform public.care_rush_end(new.id, 'too_late'); end if;
  return null;
end $$;
create trigger care_rush_follow_booking after update of state on public.care_journeys
  for each row when (new.state in ('scheduled', 'in_progress') and old.state is distinct from new.state)
  execute function public.care_rush_follow_booking();

-- The customer doesn't need it that fast any more. Possible until a time is agreed.
create function public.care_rush_stop(p_journey uuid, p_actor uuid, p_guest_key uuid) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  current_state text;
begin
  if not public.care_is_booking_customer(p_journey, p_actor, p_guest_key) then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  select state into current_state from public.care_journeys where id = p_journey for update;
  if current_state is not null and current_state not in ('review', 'quotes_ready', 'booking_requested') then
    raise exception 'INVALID_TRANSITION' using errcode = 'P0001'; end if;
  return public.care_rush_end(p_journey, 'customer');
end $$;

-- ---- Top technicians first --------------------------------------------------------------------------------------------------
create function public.care_top_technicians(p_experts uuid[]) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select p.key::uuid from jsonb_each(public.care_technician_profiles(p_experts)) p cross join public.care_rush_settings s
  where (p.value ->> 'jobs_completed')::integer >= s.top_jobs and (p.value ->> 'rating_count')::integer >= s.top_ratings
    and (p.value ->> 'rating_average')::numeric >= s.top_average
$$;

-- Starts their hour the first time the job goes out. With no top technician near enough, or when they have all said no,
-- everyone is asked at once.
create function public.care_rush_first_turn(p_id uuid, p_service text, p_postcode text, p_customer uuid, p_needs text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  rush public.care_rush_jobs;
  at_time timestamptz := clock_timestamp();
  top boolean;
begin
  select * into rush from public.care_rush_jobs where request_id = p_id and status = 'active';
  if not found or rush.top_until <= at_time then return; end if;
  top := exists (select 1 from public.care_experts e where public.care_expert_can_be_asked(e.id, p_service, p_postcode, p_customer, p_needs)
    and not exists (select 1 from public.care_technician_invitations i where i.journey_id = p_id and i.expert_id = e.id)
    and e.id in (select public.care_top_technicians(array[e.id])));
  if rush.top_until is null and top then
    update public.care_rush_jobs set top_until = at_time + make_interval(mins => (select top_minutes from public.care_rush_settings)) where request_id = p_id;
  elsif not top and not exists (select 1 from public.care_technician_invitations i where i.journey_id = p_id and i.active) then
    update public.care_rush_jobs set top_until = at_time, everyone_at = at_time where request_id = p_id;
  end if;
end $$;

create function public.care_rush_may_ask(p_id uuid, p_expert uuid) returns boolean
language sql volatile security definer set search_path = '' as $$
  select not exists (select 1 from public.care_rush_jobs r where r.request_id = p_id and r.status = 'active' and r.top_until > clock_timestamp())
    or p_expert in (select public.care_top_technicians(array[p_expert]))
$$;

do $patch$
declare
  definition text := pg_get_functiondef('public.care_dispatch_job(uuid,text[])'::regprocedure);
  loop_start constant text := 'for target in';
  one_left constant text := 'and not exists (select 1 from public.care_technician_invitations i where i.journey_id = p_id and i.expert_id = e.id)';
begin
  if length(definition) - length(replace(definition, loop_start, '')) <> length(loop_start)
    or length(definition) - length(replace(definition, one_left, '')) <> length(one_left) then raise exception 'care_dispatch_job has changed'; end if;
  definition := replace(definition, loop_start, 'perform public.care_rush_first_turn(p_id, service, journey.customer_details->>''postcode'', customer, job_needs);
    ' || loop_start);
  execute replace(definition, one_left, one_left || '
        and public.care_rush_may_ask(p_id, e.id)');
end $patch$;

-- A saved technician the customer asks first has that same hour, by the clock. Runs after care_saved_technician_time.
create function public.care_saved_technician_time_rush() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  until_time timestamptz;
begin
  update public.care_rush_jobs r set top_until = clock_timestamp() + make_interval(mins => s.top_minutes)
    from public.care_rush_settings s where r.request_id = new.request_id and r.status = 'active' and r.top_until is null
    returning r.top_until into until_time;
  new.asked_first_until := coalesce(until_time, new.asked_first_until);
  return new;
end $$;
create trigger care_saved_technician_time_rush before update of asked_first_until on public.care_job_dispatches
  for each row when (old.asked_first_until is null and new.asked_first_until is not null)
  execute function public.care_saved_technician_time_rush();

-- Called on the schedule: ends what is over, and sends jobs on to everyone once the first hour is up, whoever answered so far.
create function public.care_rush_run(p_limit integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  item uuid;
  changed integer := 0;
begin
  if p_limit is null or p_limit not between 1 and 200 then raise exception 'VALIDATION_FAILED' using errcode = 'P0001'; end if;
  for item in select request_id from public.care_rush_jobs where status = 'active' and deadline <= clock_timestamp() order by deadline limit p_limit loop
    if public.care_rush_settle(item) then changed := changed + 1; end if;
  end loop;
  for item in select r.request_id from public.care_rush_jobs r where r.everyone_at is null and r.top_until is not null
      and (r.top_until <= clock_timestamp() or r.status = 'ended') order by r.top_until limit p_limit loop
    update public.care_rush_jobs set everyone_at = clock_timestamp() where request_id = item;
    -- 'first' ends by itself in care_dispatch_job, so a price from the saved technician still counts there.
    update public.care_job_dispatches set status = 'pending' where request_id = item and status in ('sent', 'short');
    changed := changed + 1;
  end loop;
  return changed;
end $$;

-- ---- Refunds and invoices ---------------------------------------------------------------------------------------------------
create function public.care_rush_refunds(p_limit integer, p_journey uuid default null)
returns table(journey_id uuid, payment_id uuid, payment_intent text, amount_cents integer, refund_id text)
language sql stable security definer set search_path = '' as $$
  select r.request_id, p.id, p.stripe_payment_intent_id, r.technician_cents + r.gst_cents, r.stripe_refund_id
  from public.care_rush_jobs r join public.care_payments p on p.journey_id = r.request_id
  where r.refund_status = 'due' and p.status in ('held', 'refunding') and p.stripe_payment_intent_id is not null
    and (p_journey is null or r.request_id = p_journey)
  order by r.ended_at limit least(greatest(p_limit, 1), 100)
$$;

-- p_outcome: 'pending' keeps the refund's id, 'done' once Stripe has sent it, 'staff' when Stripe refused it for good.
create function public.care_rush_refund_save(p_journey uuid, p_refund text, p_outcome text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_outcome is null or p_outcome not in ('pending', 'done', 'staff') or (p_refund is null and p_outcome <> 'staff') then
    raise exception 'VALIDATION_FAILED' using errcode = 'P0001'; end if;
  update public.care_rush_jobs set stripe_refund_id = coalesce(p_refund, stripe_refund_id),
    refund_status = case p_outcome when 'pending' then 'due' else p_outcome end,
    refunded_at = case when p_outcome = 'done' then clock_timestamp() end
    where request_id = p_journey and refund_status = 'due';
end $$;

-- What went back of the booking's price because of this. Null while it is on its way, so the invoice waits for it.
create function public.care_rush_refunded(p_journey uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select case when r.refund_status = 'due' then null when r.refund_status = 'done' then r.technician_cents + r.gst_cents else 0 end
  from (select 1) one left join public.care_rush_jobs r on r.request_id = p_journey
$$;
create function public.care_rush_note(p_journey uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from public.care_rush_jobs where request_id = p_journey and status = 'active') then ' Includes the 24-hour service.' else '' end
$$;

do $patch$
declare
  definition text := pg_get_functiondef('public.care_issue_invoices(text,text,boolean,integer)'::regprocedure);
  item record;
begin
  for item in select * from (values
    ('coalesce(p.partial_refunded_cents, 0) = 0', 'coalesce(p.partial_refunded_cents, 0) = public.care_rush_refunded(j.id)'),
    ('      p.amount_cents, coalesce(', '      p.amount_cents - coalesce(public.care_rush_refunded(j.id), 0) as amount_cents, coalesce('),
    ('left(btrim(job.scope_summary), 300)', 'left(btrim(job.scope_summary), 270) || public.care_rush_note(job.id)')
  ) as v(was, becomes) loop
    if length(definition) - length(replace(definition, item.was, '')) <> length(item.was) then raise exception 'care_issue_invoices has changed: %', item.was; end if;
    definition := replace(definition, item.was, item.becomes);
  end loop;
  execute definition;
end $patch$;

-- ---- Times with the price ---------------------------------------------------------------------------------------------------
-- No other booked job, no fix visit and no blocked time of this technician.
create function public.care_time_is_free(p_expert uuid, p_starts timestamptz, p_ends timestamptz) returns boolean
language sql volatile security definer set search_path = '' as $$
  select p_starts > clock_timestamp() and p_starts < clock_timestamp() + interval '90 days'
    and exists (select 1 from public.care_experts e where e.id = p_expert and e.active and e.insurance_valid_until >= (p_ends at time zone 'Australia/Adelaide')::date)
    and not exists (select 1 from public.care_journeys j where j.expert_id = p_expert and j.state in ('scheduled', 'in_progress', 'cancellation_requested')
      and tstzrange(j.starts_at, j.ends_at, '[)') && tstzrange(p_starts, p_ends, '[)'))
    and not exists (select 1 from public.care_work_problems p join public.care_journeys j on j.id = p.journey_id
      where p.status = 'booked' and j.expert_id = p_expert and tstzrange(p.starts_at, p.ends_at, '[)') && tstzrange(p_starts, p_ends, '[)'))
    and not exists (select 1 from public.care_technician_busy_times b where b.expert_id = p_expert and b.starts_at < p_ends and b.ends_at > p_starts)
$$;

-- A time that was taken a moment ago is left out. It never stops the price from being sent.
create function public.care_quote_times_save(p_quote uuid, p_times jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  quote public.care_reviewed_quotes;
  item jsonb;
  from_time timestamptz;
  to_time timestamptz;
begin
  if jsonb_typeof(p_times) is distinct from 'array' or jsonb_array_length(p_times) > 3 then raise exception 'VALIDATION_FAILED' using errcode = 'P0001'; end if;
  select * into strict quote from public.care_reviewed_quotes where id = p_quote;
  for item in select value from jsonb_array_elements(p_times) loop
    from_time := (item ->> 'starts_at')::timestamptz; to_time := (item ->> 'ends_at')::timestamptz;
    if from_time is null or to_time is null or not isfinite(from_time) or not isfinite(to_time)
      or to_time - from_time not between interval '30 minutes' and interval '10 hours' then raise exception 'VALIDATION_FAILED' using errcode = 'P0001'; end if;
    if public.care_time_is_free(quote.expert_id, from_time, to_time) then
      insert into public.care_quote_times(quote_id, starts_at, ends_at) values (p_quote, from_time, to_time) on conflict do nothing;
    end if;
  end loop;
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'VALIDATION_FAILED' using errcode = 'P0001';
end $$;

-- The technician's price, with the times they offer. The same key sent again replays the first answer.
create function public.care_technician_quote_with_times(p_actor uuid, p_key uuid, p_id uuid, p_payload jsonb, p_times jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  result jsonb := public.care_technician_job_command(p_actor, p_key, 'quote', p_id, p_payload);
begin
  if not (result ->> 'replayed')::boolean then perform public.care_quote_times_save((result ->> 'quote_id')::uuid, p_times); end if;
  return result;
end $$;

-- The offered times that can still be booked. One that another customer took is gone.
create function public.care_open_quote_times(p_quotes uuid[]) returns table(quote_id uuid, starts_at timestamptz, ends_at timestamptz)
language sql volatile security definer set search_path = '' as $$
  select t.quote_id, t.starts_at, t.ends_at from public.care_quote_times t join public.care_reviewed_quotes q on q.id = t.quote_id
  where t.quote_id = any(p_quotes) and q.status = 'issued' and q.expires_at > clock_timestamp() and public.care_time_is_free(q.expert_id, t.starts_at, t.ends_at)
  order by t.starts_at
$$;

-- The customer chooses the technician and one of their times together. That confirms the booking, or changes nothing at all.
create function public.care_choose_quote_time(p_id uuid, p_actor uuid, p_guest_key uuid, p_key uuid, p_payload jsonb, p_starts timestamptz) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  result jsonb;
  quote public.care_reviewed_quotes;
  slot public.care_quote_times;
  technician uuid;
  offer uuid := md5(p_key::text || ':time')::uuid;
begin
  result := public.care_journey_command('select_quote', p_id, p_actor, p_guest_key, p_key, p_payload);
  if exists (select 1 from public.care_time_offers where id = offer) then return result; end if;
  select * into quote from public.care_reviewed_quotes where id = (p_payload ->> 'quote_id')::uuid and journey_id = p_id;
  select * into slot from public.care_quote_times where quote_id = quote.id and starts_at = p_starts;
  select a.user_id into technician from public.care_technician_accounts a where a.expert_id = quote.expert_id and a.active limit 1;
  -- Two customers can tap the same time. The lock is the one every confirmed booking takes, so the second one sees the first.
  perform pg_advisory_xact_lock(hashtextextended('care:expert-capacity:' || quote.expert_id::text, 0));
  if slot.quote_id is null or technician is null or not public.care_time_is_free(quote.expert_id, slot.starts_at, slot.ends_at) then
    raise exception 'SLOT_UNAVAILABLE' using errcode = 'P0001'; end if;
  perform public.care_time_offer('technician', technician, null, p_id, offer, slot.starts_at, slot.ends_at);
  perform public.care_time_accept('customer', p_actor, p_guest_key, p_id, offer);
  return result || jsonb_build_object('state', 'scheduled');
end $$;

-- ---- Who may call what ------------------------------------------------------------------------------------------------------
do $$
declare fn text;
begin
  foreach fn in array array[
    'care_request_days_save(uuid,text,date)', 'care_reviewed_quote_rush()', 'care_payout_rush()', 'care_rush_end(uuid,text)', 'care_rush_settle(uuid,boolean)',
    'care_rush_follow_booking()', 'care_rush_stop(uuid,uuid,uuid)', 'care_top_technicians(uuid[])', 'care_rush_first_turn(uuid,text,text,uuid,text[])',
    'care_rush_may_ask(uuid,uuid)', 'care_saved_technician_time_rush()', 'care_rush_run(integer)', 'care_rush_refunds(integer,uuid)',
    'care_rush_refund_save(uuid,text,text)', 'care_rush_refunded(uuid)', 'care_rush_note(uuid)', 'care_time_is_free(uuid,timestamptz,timestamptz)',
    'care_quote_times_save(uuid,jsonb)', 'care_technician_quote_with_times(uuid,uuid,uuid,jsonb,jsonb)', 'care_open_quote_times(uuid[])',
    'care_choose_quote_time(uuid,uuid,uuid,uuid,jsonb,timestamptz)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', fn);
  end loop;
  foreach fn in array array[
    'care_request_days_save(uuid,text,date)', 'care_rush_end(uuid,text)', 'care_rush_settle(uuid,boolean)', 'care_rush_stop(uuid,uuid,uuid)',
    'care_top_technicians(uuid[])', 'care_rush_first_turn(uuid,text,text,uuid,text[])', 'care_rush_may_ask(uuid,uuid)', 'care_rush_run(integer)',
    'care_rush_refunds(integer,uuid)', 'care_rush_refund_save(uuid,text,text)', 'care_time_is_free(uuid,timestamptz,timestamptz)',
    'care_quote_times_save(uuid,jsonb)', 'care_technician_quote_with_times(uuid,uuid,uuid,jsonb,jsonb)', 'care_open_quote_times(uuid[])',
    'care_choose_quote_time(uuid,uuid,uuid,uuid,jsonb,timestamptz)'] loop
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end $$;

commit;
