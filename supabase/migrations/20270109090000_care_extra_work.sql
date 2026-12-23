begin;

-- Extra work on site (Marcel, 23 December 2026, D-018). The booked price never changes. If the technician finds more to
-- do, they send it with its own price, and it goes ahead only once the customer has approved and paid for it.
-- Each extra is its own Stripe payment, refund and payout, so nothing about the booked job's money changes.
-- This script only adds: no existing function, trigger or check is replaced.

create table public.care_extra_work (
  -- Chosen by the technician's app, so sending the same request twice saves it once.
  id uuid primary key,
  journey_id uuid not null references public.care_journeys(id) on delete restrict,
  expert_id uuid not null references public.care_experts(id),
  description text not null check (length(btrim(description)) between 10 and 1000),
  technician_price_cents integer not null check (technician_price_cents between 1 and 79000000),
  -- What the customer pays: the technician's price, Skycar's fee and GST (D-011).
  total_price_cents integer not null check (total_price_cents between 1 and 100000000),
  -- approved means paid for. closed means the job ended before the customer answered.
  status text not null default 'sent' check (status in ('sent', 'approved', 'declined', 'withdrawn', 'closed')),
  created_at timestamptz not null default clock_timestamp(),
  answered_at timestamptz,
  check ((status = 'sent') = (answered_at is null)),

  -- A payment that arrives after the request ended is kept here as held, without approval, for staff to refund.
  payment_status text not null default 'none' check (payment_status in ('none', 'held', 'refunding', 'refunded')),
  stripe_checkout_session_id text unique check (stripe_checkout_session_id ~ '^cs_(test|live)_[A-Za-z0-9]{1,250}$'),
  stripe_payment_intent_id text unique check (stripe_payment_intent_id ~ '^pi_[A-Za-z0-9]{1,250}$'),
  paid_at timestamptz,
  check ((payment_status = 'none') = (paid_at is null) and (paid_at is null) = (stripe_payment_intent_id is null)),
  check (status <> 'approved' or payment_status <> 'none'),

  refund_source text check (refund_source in ('skycar', 'stripe_dashboard')),
  refund_attempt_id uuid unique,
  refund_requested_cents integer check (refund_requested_cents > 0),
  stripe_refund_id text,
  refunded_by uuid references auth.users(id),
  refund_reason text,
  refunded_at timestamptz,
  partial_refunded_cents integer check (partial_refunded_cents > 0),
  check ((payment_status = 'refunding') = (refund_requested_cents is not null)),
  check ((payment_status in ('refunding', 'refunded')) = (refund_source is not null)),
  check ((refund_source is not distinct from 'skycar') = (refund_attempt_id is not null)),
  check ((payment_status = 'refunded') = (refunded_at is not null)),

  payout_status text not null default 'none' check (payout_status in ('none', 'pending', 'sending', 'transferred')),
  payout_account_id text,
  payout_gst_cents integer check (payout_gst_cents >= 0),
  payout_transfer_id text unique,
  payout_claim_token uuid,
  payout_claimed_at timestamptz,
  payout_attempts integer not null default 0,
  payout_transferred_at timestamptz,
  check ((payout_status = 'none') = (payout_account_id is null) and (payout_account_id is null) = (payout_gst_cents is null)),
  check (payout_claim_token is null or payout_status = 'sending'),
  check ((payout_status = 'transferred') = (payout_transfer_id is not null))
);
create index care_extra_work_journey_idx on public.care_extra_work(journey_id, created_at);
-- One question at a time for the customer.
create unique index care_extra_work_waiting_idx on public.care_extra_work(journey_id) where status = 'sent';
alter table public.care_extra_work enable row level security;
revoke all on public.care_extra_work from public, anon, authenticated, service_role;
grant select on public.care_extra_work to service_role;

-- Extra work belongs to a job that is on, with the booked price already paid. Call with the journey locked.
create function public.care_extra_work_open(p_journey uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.care_journeys j join public.care_payments p on p.journey_id = j.id
    where j.id = p_journey and p.status = 'held'
      and (j.state = 'in_progress' or (j.state = 'scheduled' and j.starts_at - interval '1 hour' <= clock_timestamp())))
$$;

create function public.care_extra_work_send(p_actor uuid, p_id uuid, p_journey uuid, p_description text, p_price_cents integer)
returns public.care_extra_work
language plpgsql security definer set search_path = '' as $$
declare
  journey public.care_journeys;
  extra public.care_extra_work;
  total integer;
begin
  if p_actor is null or p_id is null or length(btrim(coalesce(p_description, ''))) not between 10 and 1000
    or coalesce(p_price_cents, 0) not between 1 and 79000000 then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  select * into journey from public.care_journeys where id = p_journey for update;
  if not found or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician')
    or not exists (select 1 from public.care_technician_accounts a join public.care_experts e on e.id = a.expert_id
      where a.user_id = p_actor and a.active and e.active and a.expert_id = journey.expert_id) then
    raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  select * into extra from public.care_extra_work where id = p_id;
  if found then
    if extra.journey_id <> p_journey or extra.description <> btrim(p_description) or extra.technician_price_cents <> p_price_cents then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT'; end if;
    return extra;
  end if;
  if not exists (select 1 from public.care_payments p where p.journey_id = p_journey and p.status = 'held') then
    raise exception using errcode = 'P0001', message = 'PAYMENT_REQUIRED'; end if;
  if not public.care_extra_work_open(p_journey)
    or exists (select 1 from public.care_extra_work where journey_id = p_journey and status = 'sent')
    or (select count(*) from public.care_extra_work where journey_id = p_journey) >= 20 then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  select total_cents into total from public.care_job_price(p_price_cents);
  insert into public.care_extra_work(id, journey_id, expert_id, description, technician_price_cents, total_price_cents)
    values (p_id, p_journey, journey.expert_id, btrim(p_description), p_price_cents, total) returning * into extra;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.extra_work_sent', 'care_journey', p_journey::text,
      jsonb_build_object('extra_work_id', p_id, 'total_price_cents', total));
  return extra;
end $$;

-- The customer says no (p_actor null: the server has checked the customer), or the technician takes it back.
create function public.care_extra_work_end(p_actor uuid, p_id uuid, p_journey uuid) returns public.care_extra_work
language plpgsql security definer set search_path = '' as $$
declare
  journey public.care_journeys;
  extra public.care_extra_work;
  wanted text := case when p_actor is null then 'declined' else 'withdrawn' end;
begin
  select * into journey from public.care_journeys where id = p_journey for update;
  select * into extra from public.care_extra_work where id = p_id and journey_id = p_journey for update;
  if not found or (p_actor is not null and not exists (
    select 1 from public.care_technician_accounts a where a.user_id = p_actor and a.active and a.expert_id = journey.expert_id)) then
    raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  if extra.status = wanted then return extra; end if;
  if extra.status <> 'sent' then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  update public.care_extra_work set status = wanted, answered_at = clock_timestamp() where id = p_id returning * into extra;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.extra_work_' || wanted, 'care_journey', p_journey::text, jsonb_build_object('extra_work_id', p_id));
  return extra;
end $$;

-- The customer opens the payment page. Returns the request with any earlier Checkout Session, which the server closes.
create function public.care_extra_work_pay(p_id uuid, p_journey uuid) returns public.care_extra_work
language plpgsql security definer set search_path = '' as $$
declare
  extra public.care_extra_work;
begin
  perform 1 from public.care_journeys where id = p_journey for update;
  select * into extra from public.care_extra_work where id = p_id and journey_id = p_journey for update;
  if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  if extra.status = 'approved' and extra.payment_status = 'held' then return extra; end if;
  if extra.status <> 'sent' or not public.care_extra_work_open(p_journey) then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  return extra;
end $$;

create function public.care_extra_work_attach_session(p_id uuid, p_session text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.care_extra_work set stripe_checkout_session_id = p_session where id = p_id and status = 'sent';
  if not found then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
end $$;

-- Stripe reports a Checkout Session paid. Safe to repeat. Returns:
--   'held'       paid, and approved
--   'late'       paid after the request or the job ended; kept as held for staff to refund
--   'duplicate'  a second payment for work already paid for; refund it in Stripe
--   'mismatch'   the wrong amount; refund it in Stripe
--   'unknown'    not extra work
create function public.care_extra_work_mark_paid(p_id uuid, p_session text, p_payment_intent text, p_amount_cents integer, p_currency text)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  extra public.care_extra_work;
  approved boolean;
begin
  select * into extra from public.care_extra_work where id = p_id;
  if not found then return 'unknown'; end if;
  perform 1 from public.care_journeys where id = extra.journey_id for update;
  select * into extra from public.care_extra_work where id = p_id for update;
  if extra.payment_status <> 'none' then
    return case when extra.stripe_payment_intent_id <> p_payment_intent then 'duplicate' when extra.status = 'approved' then 'held' else 'late' end;
  end if;
  if p_amount_cents is distinct from extra.total_price_cents or upper(p_currency) is distinct from 'AUD' then return 'mismatch'; end if;
  approved := extra.status = 'sent' and public.care_extra_work_open(extra.journey_id);
  update public.care_extra_work set payment_status = 'held', stripe_checkout_session_id = p_session, stripe_payment_intent_id = p_payment_intent,
    paid_at = clock_timestamp(), answered_at = coalesce(answered_at, clock_timestamp()),
    status = case when approved then 'approved' when status = 'sent' then 'closed' else status end
    where id = p_id;
  insert into public.audit_events(action, resource_type, resource_id, metadata)
    values (case when approved then 'care.extra_work_approved' else 'care.extra_work_paid_late' end, 'care_journey', extra.journey_id::text,
      jsonb_build_object('extra_work_id', p_id));
  return case when approved then 'held' else 'late' end;
end $$;

-- A job that has finished or is being cancelled has no open questions left.
create function public.care_extra_work_close() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.care_extra_work set status = 'closed', answered_at = clock_timestamp() where journey_id = new.id and status = 'sent';
  return null;
end $$;
create trigger care_extra_work_close after update of state on public.care_journeys
  for each row when (new.state is distinct from old.state and new.state not in ('scheduled', 'in_progress'))
  execute function public.care_extra_work_close();

-- ---- Refunds: staff only, in full, with a reason (D-014) -----------------------------------------------------------
-- The same rules as care_refund_begin. A null reason can only pick up a refund already in progress.
create function public.care_extra_refund_begin(p_id uuid, p_journey uuid, p_actor uuid, p_reason text)
returns table(payment_id uuid, stripe_payment_intent_id text, amount_cents integer, requested_cents integer,
  stripe_refund_id text, attempt_id uuid, source text, resumed boolean)
language plpgsql security definer set search_path = '' as $$
declare
  extra public.care_extra_work;
  resuming boolean;
begin
  perform 1 from public.care_journeys where id = p_journey for update;
  select * into extra from public.care_extra_work e where e.id = p_id and e.journey_id = p_journey for update;
  if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  resuming := extra.payment_status = 'refunding';
  if not resuming then
    if p_actor is null or length(btrim(coalesce(p_reason, ''))) not between 10 and 500 then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
    if extra.payment_status <> 'held' then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
    if extra.payout_status = 'transferred' then raise exception using errcode = 'P0001', message = 'TECHNICIAN_PAID'; end if;
    if extra.payout_status = 'sending' then raise exception using errcode = 'P0001', message = 'PAYOUT_IN_FLIGHT'; end if;
    update public.care_extra_work set payment_status = 'refunding', refund_source = 'skycar', refund_attempt_id = gen_random_uuid(),
      refund_requested_cents = total_price_cents - coalesce(partial_refunded_cents, 0), refunded_by = p_actor, refund_reason = btrim(p_reason)
      where id = p_id returning * into extra;
  end if;
  return query select extra.id, extra.stripe_payment_intent_id, extra.total_price_cents, extra.refund_requested_cents,
    extra.stripe_refund_id, extra.refund_attempt_id, extra.refund_source, resuming;
end $$;

-- Reconcile with refunds Stripe reports for the payment: [{id, status, amount, attempt}], where attempt is ours or null.
-- p_attempt_not_created: Stripe definitely refused to create the current attempt. Same rules and answers as care_refund_sync.
create function public.care_extra_refund_sync(p_payment_intent text, p_refunds jsonb, p_attempt_not_created boolean)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  extra public.care_extra_work;
  succeeded_total integer;
  mine jsonb;
  pending jsonb;
begin
  if p_payment_intent is null or jsonb_typeof(p_refunds) is distinct from 'array' or exists (
    select 1 from jsonb_array_elements(p_refunds) r
    where jsonb_typeof(r->'id') is distinct from 'string' or jsonb_typeof(r->'amount') is distinct from 'number'
      or coalesce(r->>'status', '') not in ('pending', 'requires_action', 'succeeded', 'failed', 'canceled')) then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  select * into extra from public.care_extra_work where stripe_payment_intent_id = p_payment_intent for update;
  if not found then return 'unknown'; end if;
  if extra.payment_status = 'refunded' then return 'refunded'; end if;

  select coalesce(sum((r->>'amount')::integer), 0) into succeeded_total from jsonb_array_elements(p_refunds) r where r->>'status' = 'succeeded';
  if extra.refund_source = 'skycar' then
    select r into mine from jsonb_array_elements(p_refunds) r
      where r->>'attempt' = extra.refund_attempt_id::text or r->>'id' = extra.stripe_refund_id limit 1;
  end if;
  if succeeded_total >= extra.total_price_cents
    or (mine->>'status' = 'succeeded' and (mine->>'amount')::integer = extra.refund_requested_cents) then
    update public.care_extra_work set payment_status = 'refunded', refund_source = coalesce(refund_source, 'stripe_dashboard'),
      refund_requested_cents = null, refunded_at = clock_timestamp(),
      stripe_refund_id = coalesce(mine->>'id', stripe_refund_id, (select r->>'id' from jsonb_array_elements(p_refunds) r where r->>'status' = 'succeeded' limit 1))
      where id = extra.id;
    return 'refunded';
  end if;
  -- Our refund has neither finished nor definitely failed.
  if extra.refund_source = 'skycar' and coalesce(mine->>'status', '') not in ('failed', 'canceled')
    and not (mine is null and p_attempt_not_created and extra.stripe_refund_id is null) then
    update public.care_extra_work set stripe_refund_id = coalesce(stripe_refund_id, mine->>'id') where id = extra.id;
    return 'refunding';
  end if;
  -- A refund someone started in Stripe itself.
  select r into pending from jsonb_array_elements(p_refunds) r where r->>'status' in ('pending', 'requires_action') limit 1;
  if pending is not null then
    update public.care_extra_work set payment_status = 'refunding', refund_source = 'stripe_dashboard', refund_attempt_id = null,
      refund_requested_cents = greatest((pending->>'amount')::integer, 1), stripe_refund_id = pending->>'id', refunded_by = null, refund_reason = null
      where id = extra.id;
    return 'refunding';
  end if;
  update public.care_extra_work set payment_status = 'held', refund_source = null, refund_attempt_id = null, refund_requested_cents = null,
    stripe_refund_id = null, refunded_by = null, refund_reason = null, partial_refunded_cents = nullif(succeeded_total, 0)
    where id = extra.id;
  return case when succeeded_total > 0 then 'partial' else 'held' end;
end $$;

-- ---- Technician payouts: once both sides confirm the job (D-013) ---------------------------------------------------
-- The same columns as care_payout_prepare, so the server's payout steps are shared. Eligibility is checked each time.
create function public.care_extra_payout_prepare(p_id uuid)
returns table(blocked text, payout_id uuid, status text, amount_cents integer, stripe_account_id text, stripe_payment_intent_id text)
language plpgsql security definer set search_path = '' as $$
declare
  extra public.care_extra_work;
  journey public.care_journeys;
  account public.care_payout_accounts;
  reason text;
begin
  select * into extra from public.care_extra_work e where e.id = p_id;
  if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  select * into journey from public.care_journeys j where j.id = extra.journey_id for update;
  select * into extra from public.care_extra_work e where e.id = p_id for update;
  if extra.payout_status not in ('transferred', 'sending') then
    select * into account from public.care_payout_accounts a where a.expert_id = extra.expert_id;
    reason := case
      when journey.state <> 'completed' or journey.completion_review_state is distinct from 'confirmed' then 'not_confirmed'
      when extra.status <> 'approved' or extra.payment_status <> 'held'
        or not exists (select 1 from public.care_payments p where p.journey_id = journey.id and p.status = 'held') then 'not_paid'
      when not public.care_payout_technician_completed(journey.id, extra.expert_id) then 'not_technician_completed'
      when not coalesce(account.payouts_enabled, false) then 'payouts_not_ready' end;
    if reason is not null then
      return query select reason, null::uuid, null::text, null::integer, null::text, null::text; return;
    end if;
    if extra.payout_status = 'none' then
      update public.care_extra_work e set payout_status = 'pending', payout_account_id = account.stripe_account_id,
        payout_gst_cents = case when account.gst_registered then ((e.technician_price_cents::bigint * 10 + 50) / 100)::integer else 0 end
        where e.id = p_id returning * into extra;
    end if;
  end if;
  return query select null::text, extra.id, extra.payout_status, extra.technician_price_cents + extra.payout_gst_cents,
    extra.payout_account_id, extra.stripe_payment_intent_id;
end $$;

-- Same answers as care_payout_claim: only the holder of the newest token may send, and an unresolved send is looked up first.
create function public.care_extra_payout_claim(p_id uuid)
returns table(outcome text, claim_token uuid, reconcile boolean, may_send boolean)
language plpgsql security definer set search_path = '' as $$
declare
  extra public.care_extra_work;
  can_pay boolean;
  token uuid := gen_random_uuid();
begin
  select * into extra from public.care_extra_work where id = p_id;
  if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  select j.completion_review_state is not distinct from 'confirmed' into can_pay from public.care_journeys j where j.id = extra.journey_id for update;
  select * into extra from public.care_extra_work where id = p_id for update;
  can_pay := can_pay and extra.status = 'approved' and extra.payment_status = 'held'
    and exists (select 1 from public.care_payments p where p.journey_id = extra.journey_id and p.status = 'held');
  if extra.payout_status = 'transferred' then return query select 'transferred'::text, null::uuid, false, false; return; end if;
  if extra.payout_claim_token is not null and extra.payout_claimed_at > clock_timestamp() - interval '5 minutes' then
    return query select 'busy'::text, null::uuid, false, false; return; end if;
  if extra.payout_status = 'none' or (extra.payout_status = 'pending' and not can_pay) then
    return query select 'blocked'::text, null::uuid, false, false; return; end if;
  update public.care_extra_work set payout_status = 'sending', payout_claim_token = token, payout_claimed_at = clock_timestamp(),
    payout_attempts = payout_attempts + 1 where id = p_id;
  return query select 'claimed'::text, token, extra.payout_status = 'sending', can_pay;
end $$;

-- Same outcomes as care_payout_record_attempt.
create function public.care_extra_payout_record(p_id uuid, p_token uuid, p_transfer text, p_outcome text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  extra public.care_extra_work;
begin
  if p_outcome is null or p_outcome not in ('transferred', 'not_sent', 'unknown') or (p_outcome = 'transferred') = (p_transfer is null) then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  select * into extra from public.care_extra_work where id = p_id for update;
  if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  if extra.payout_status = 'transferred' then
    if p_transfer <> extra.payout_transfer_id then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
    return 'transferred';
  end if;
  if p_outcome = 'transferred' then
    update public.care_extra_work set payout_status = 'transferred', payout_transfer_id = p_transfer, payout_transferred_at = clock_timestamp(),
      payout_claim_token = null, payout_claimed_at = null where id = p_id;
    return 'transferred';
  end if;
  if extra.payout_claim_token is distinct from p_token then return extra.payout_status; end if;
  -- An unknown result stays 'sending', which keeps refunds blocked until a retry finds out.
  update public.care_extra_work set payout_status = case when p_outcome = 'not_sent' then 'pending' else 'sending' end,
    payout_claim_token = null, payout_claimed_at = null where id = p_id returning * into extra;
  return extra.payout_status;
end $$;

do $$
declare fn text;
begin
  foreach fn in array array['care_extra_work_open(uuid)', 'care_extra_work_close()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', fn);
  end loop;
  foreach fn in array array[
    'care_extra_work_send(uuid,uuid,uuid,text,integer)', 'care_extra_work_end(uuid,uuid,uuid)', 'care_extra_work_pay(uuid,uuid)',
    'care_extra_work_attach_session(uuid,text)', 'care_extra_work_mark_paid(uuid,text,text,integer,text)',
    'care_extra_refund_begin(uuid,uuid,uuid,text)', 'care_extra_refund_sync(text,jsonb,boolean)',
    'care_extra_payout_prepare(uuid)', 'care_extra_payout_claim(uuid)', 'care_extra_payout_record(uuid,uuid,text,text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end $$;

commit;
