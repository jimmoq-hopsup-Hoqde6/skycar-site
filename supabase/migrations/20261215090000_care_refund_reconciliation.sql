-- Second review of #197 (D-014). Forward migration on top of 20261214090000, which is installed on staging.
--
-- 1. Payout dispatch is reconciled before a payout ever returns to 'pending'. Each claim gets a token and a
--    5-minute lease; only the worker holding the current token can release it, and only when it is certain
--    no transfer exists ('not_sent'). A claim of a payout that was already 'sending' is a reconcile claim:
--    the server looks the transfer up in Stripe first and refunds stay blocked until the outcome is known.
-- 2. Every Skycar refund approval is one attempt with a stable id, used in the Stripe idempotency key and
--    refund metadata. Results are applied only to the current attempt; older or unrelated refunds never
--    settle it.
-- 3. Refunds reported by Stripe are reconciled from the full refund list for the payment intent. A pending
--    refund that is not Skycar's current attempt (for example one started in the Stripe dashboard) moves a
--    held payment to 'refunding', which blocks work start and payout claims until it resolves. Requested
--    amounts are kept separately from the cumulative amount that has succeeded.

-- ---- Payments ---------------------------------------------------------------------------------------------
alter table public.care_payments
  add column refund_attempt_id uuid unique,
  add column refund_source text check (refund_source in ('skycar', 'stripe_dashboard')),
  add column refund_requested_cents integer check (refund_requested_cents is null or refund_requested_cents > 0);

update public.care_payments
  set refund_source = case when refunded_by is not null then 'skycar' else 'stripe_dashboard' end,
      refund_attempt_id = case when refunded_by is not null then gen_random_uuid() end,
      refund_requested_cents = case when status = 'refunding' then amount_cents end
  where status in ('refunding', 'refunded');

alter table public.care_payments add constraint care_payments_refund_attempt_check check (
  (status in ('refunding', 'refunded')) = (refund_source is not null)
  and (refund_source is distinct from 'skycar' or refund_attempt_id is not null)
  and (refund_source is distinct from 'stripe_dashboard' or refund_attempt_id is null)
  and (status = 'refunding') = (refund_requested_cents is not null)
);

-- Begin a new Skycar refund attempt, or resume the current refund. Returns the attempt id (null for a refund
-- started outside Skycar, which the server only re-checks) and the refund id already known.
drop function public.care_refund_begin(uuid, uuid, text);
create function public.care_refund_begin(p_journey uuid, p_actor uuid, p_reason text)
returns table(payment_id uuid, stripe_payment_intent_id text, amount_cents integer, requested_cents integer,
  stripe_refund_id text, attempt_id uuid, source text, resumed boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  payment public.care_payments;
  attempt uuid := gen_random_uuid();
  requested integer;
begin
  perform 1 from public.care_journeys where id = p_journey for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  select * into payment from public.care_payments p where p.journey_id = p_journey for update;
  if found and payment.status = 'refunding' then
    return query select payment.id, payment.stripe_payment_intent_id, payment.amount_cents, payment.refund_requested_cents,
      payment.stripe_refund_id, payment.refund_attempt_id, payment.refund_source, true;
    return;
  end if;
  if p_reason is null or length(btrim(p_reason)) not between 10 and 500 then
    raise exception 'VALIDATION_FAILED' using errcode = 'P0001';
  end if;
  if not found or payment.status <> 'held' then raise exception 'INVALID_TRANSITION' using errcode = 'P0001'; end if;
  if exists (select 1 from public.care_payouts o where o.payment_id = payment.id and o.status = 'transferred') then
    raise exception 'TECHNICIAN_PAID' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.care_payouts o where o.payment_id = payment.id and o.status = 'sending') then
    raise exception 'PAYOUT_IN_FLIGHT' using errcode = 'P0001';
  end if;
  -- A full refund returns whatever has not already been refunded.
  requested := payment.amount_cents - coalesce(payment.partial_refunded_cents, 0);
  update public.care_payments set status = 'refunding', refund_source = 'skycar', refund_attempt_id = attempt,
    refund_requested_cents = requested, stripe_refund_id = null, refunded_by = p_actor, refund_reason = btrim(p_reason),
    updated_at = clock_timestamp()
    where id = payment.id;
  return query select payment.id, payment.stripe_payment_intent_id, payment.amount_cents, requested, null::text, attempt, 'skycar'::text, false;
end;
$$;

-- Apply the Stripe result of the current Skycar attempt when it is known directly (the create or retrieve
-- response). Anything for another attempt, another refund id, or a payment that is no longer refunding is
-- ignored. Only success for the requested amount completes; failures go through care_refund_sync, which
-- also sees any other refund in progress.
drop function public.care_refund_apply(uuid, text, text, integer);
create function public.care_refund_apply(p_payment uuid, p_attempt uuid, p_refund text, p_status text, p_amount integer)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  payment public.care_payments;
begin
  if p_refund is null or p_status not in ('pending', 'requires_action', 'succeeded') then
    raise exception 'VALIDATION_FAILED' using errcode = 'P0001';
  end if;
  select * into payment from public.care_payments where id = p_payment for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if payment.status <> 'refunding' or payment.refund_source <> 'skycar' or payment.refund_attempt_id is distinct from p_attempt then
    return payment.status;
  end if;
  if payment.stripe_refund_id is not null and payment.stripe_refund_id <> p_refund then return payment.status; end if;
  if p_status = 'succeeded' and p_amount = payment.refund_requested_cents then
    update public.care_payments set status = 'refunded', stripe_refund_id = p_refund, refund_requested_cents = null,
      refunded_at = clock_timestamp(), updated_at = clock_timestamp()
      where id = p_payment;
    return 'refunded';
  end if;
  update public.care_payments set stripe_refund_id = p_refund, updated_at = clock_timestamp() where id = p_payment;
  return 'refunding';
end;
$$;

-- Reconcile a payment with Stripe's full refund list for its payment intent (webhooks, staff re-checks and
-- failed attempts). p_refunds: [{id, status, amount, attempt}] where attempt is the Skycar attempt id from
-- the refund's metadata, or null. p_attempt_not_created: the server's create request for the current
-- attempt was definitively refused and the list has no refund for it.
-- Returns 'refunded', 'refunding', 'held', 'partial' or 'unknown'.
drop function public.care_refund_record_external(text, text, text, integer);
create function public.care_refund_sync(p_payment_intent text, p_refunds jsonb, p_attempt_not_created boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  payment public.care_payments;
  succeeded_total integer;
  mine jsonb;
  other_pending jsonb;
  last_succeeded text;
  current_attempt text;
begin
  if p_payment_intent is null or jsonb_typeof(p_refunds) is distinct from 'array' or exists (
    select 1 from jsonb_array_elements(p_refunds) r
    where jsonb_typeof(r->'id') <> 'string' or coalesce(r->>'status', '') not in ('pending', 'requires_action', 'succeeded', 'failed', 'canceled')
      or jsonb_typeof(r->'amount') <> 'number' or (r->>'amount')::numeric < 0 or (r->>'amount')::numeric <> trunc((r->>'amount')::numeric)
      or (r ? 'attempt' and jsonb_typeof(r->'attempt') not in ('string', 'null'))
  ) then
    raise exception 'VALIDATION_FAILED' using errcode = 'P0001';
  end if;
  select * into payment from public.care_payments where stripe_payment_intent_id = p_payment_intent for update;
  if not found then return 'unknown'; end if;
  if payment.status = 'refunded' then return 'refunded'; end if;
  if payment.status not in ('held', 'refunding') then return payment.status; end if;

  current_attempt := case when payment.status = 'refunding' and payment.refund_source = 'skycar' then payment.refund_attempt_id::text end;
  select coalesce(sum((r->>'amount')::integer), 0) into succeeded_total from jsonb_array_elements(p_refunds) r where r->>'status' = 'succeeded';
  select r->>'id' into last_succeeded from jsonb_array_elements(p_refunds) r where r->>'status' = 'succeeded' limit 1;
  if current_attempt is not null then
    select r into mine from jsonb_array_elements(p_refunds) r
      where r->>'attempt' = current_attempt or (payment.stripe_refund_id is not null and r->>'id' = payment.stripe_refund_id)
      limit 1;
  end if;

  -- Fully refunded, by Skycar, in the dashboard, or both together.
  if succeeded_total >= payment.amount_cents then
    update public.care_payments set status = 'refunded',
      stripe_refund_id = case when mine->>'status' = 'succeeded' then mine->>'id' else last_succeeded end,
      refund_source = coalesce(refund_source, 'stripe_dashboard'), refund_requested_cents = null,
      refund_reason = coalesce(refund_reason, 'Refunded directly in the Stripe dashboard'),
      refunded_at = clock_timestamp(), updated_at = clock_timestamp()
      where id = payment.id;
    return 'refunded';
  end if;

  if current_attempt is not null then
    if mine is not null and mine->>'status' = 'succeeded' and (mine->>'amount')::integer = payment.refund_requested_cents then
      -- Can't happen without the total check above unless partial refunds overlap; complete it the same way.
      update public.care_payments set status = 'refunded', stripe_refund_id = mine->>'id', refund_requested_cents = null,
        refunded_at = clock_timestamp(), updated_at = clock_timestamp()
        where id = payment.id;
      return 'refunded';
    end if;
    if not ((mine is not null and mine->>'status' in ('failed', 'canceled'))
            or (mine is null and p_attempt_not_created and payment.stripe_refund_id is null)) then
      -- The current attempt is still unresolved (pending, requires_action, or not yet visible).
      if mine is not null and payment.stripe_refund_id is null then
        update public.care_payments set stripe_refund_id = mine->>'id', updated_at = clock_timestamp() where id = payment.id;
      end if;
      return 'refunding';
    end if;
    -- The current attempt definitively failed; fall through to whatever else Stripe reports.
  end if;

  -- Any other refund still in progress (a dashboard refund, or a refund this payment is not tracking).
  select r into other_pending from jsonb_array_elements(p_refunds) r
    where r->>'status' in ('pending', 'requires_action') and (current_attempt is null or r->>'attempt' is distinct from current_attempt)
    limit 1;
  if other_pending is not null then
    update public.care_payments set status = 'refunding', refund_source = 'stripe_dashboard', refund_attempt_id = null,
      refund_requested_cents = greatest((other_pending->>'amount')::integer, 1), stripe_refund_id = other_pending->>'id',
      refunded_by = null, refund_reason = 'Refund started directly in the Stripe dashboard',
      updated_at = clock_timestamp()
      where id = payment.id;
    return 'refunding';
  end if;

  -- Nothing in progress: the payment is held, with any partial refund recorded for staff.
  update public.care_payments set status = 'held', refund_source = null, refund_attempt_id = null, refund_requested_cents = null,
    stripe_refund_id = null, refunded_by = null, refund_reason = null,
    partial_refunded_cents = case when succeeded_total > 0 then greatest(coalesce(partial_refunded_cents, 0), succeeded_total) else partial_refunded_cents end,
    partial_refund_noted_at = case when succeeded_total > 0 then coalesce(partial_refund_noted_at, clock_timestamp()) else partial_refund_noted_at end,
    updated_at = clock_timestamp()
    where id = payment.id;
  return case when succeeded_total > 0 then 'partial' else 'held' end;
end;
$$;

drop function public.care_payment_summary(uuid);
create function public.care_payment_summary(p_journey uuid)
returns table(status text, amount_cents integer, currency text, held_at timestamptz, refunded_at timestamptz, refund_reason text,
  partial_refunded_cents integer, refund_source text, refund_requested_cents integer)
language sql
stable
security definer
set search_path = ''
as $$
  select p.status, p.amount_cents, p.currency, p.held_at, p.refunded_at, p.refund_reason, p.partial_refunded_cents, p.refund_source, p.refund_requested_cents
  from public.care_payments p where p.journey_id = p_journey
$$;

-- ---- Payouts ----------------------------------------------------------------------------------------------
alter table public.care_payouts
  add column claim_token uuid,
  add column claimed_at timestamptz,
  add column claim_reconcile boolean not null default false;
alter table public.care_payouts add constraint care_payouts_claim_check check (
  (claim_token is null or status = 'sending') and ((claim_token is null) = (claimed_at is null))
);

-- Claim a payout under the journey lock that refunds also take. Returns one row:
--   ('transferred')                     already paid
--   ('blocked')                         a pending payout whose payment is no longer held
--   ('busy')                            another worker holds a live claim; nothing to do now
--   ('claimed', token, reconcile, may_send)
-- reconcile is true when the payout was already 'sending' (an earlier dispatch may have reached Stripe):
-- the server must look the transfer up before anything else. may_send is false when the payment is no
-- longer held, so a reconcile claim can only record an existing transfer or confirm none was made.
drop function public.care_payout_claim(uuid);
create function public.care_payout_claim(p_payout uuid)
returns table(outcome text, claim_token uuid, reconcile boolean, may_send boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  payout public.care_payouts;
  payment_status text;
  token uuid := gen_random_uuid();
  is_reconcile boolean;
begin
  select * into payout from public.care_payouts where id = p_payout;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  perform 1 from public.care_journeys where id = payout.journey_id for update;
  select * into payout from public.care_payouts where id = p_payout for update;
  if payout.status = 'transferred' then return query select 'transferred'::text, null::uuid, false, false; return; end if;
  select p.status into payment_status from public.care_payments p where p.id = payout.payment_id for update;
  if payout.status = 'sending' and payout.claim_token is not null and payout.claimed_at > clock_timestamp() - interval '5 minutes' then
    return query select 'busy'::text, null::uuid, false, false; return;
  end if;
  is_reconcile := payout.status = 'sending';
  if not is_reconcile and payment_status is distinct from 'held' then
    return query select 'blocked'::text, null::uuid, false, false; return;
  end if;
  update public.care_payouts set status = 'sending', claim_token = token, claimed_at = clock_timestamp(), claim_reconcile = is_reconcile,
    attempts = attempts + 1, last_attempt_at = clock_timestamp()
    where id = p_payout;
  return query select 'claimed'::text, token, is_reconcile, payment_status = 'held';
end;
$$;

-- Record the result of a claim.
--   'transferred' + transfer id: recorded whichever worker found it (it is what Stripe did).
--   'not_sent': the claim holder is certain no transfer exists; the payout returns to 'pending'.
--   'unknown': stays 'sending' (refunds stay blocked) and the lease is released so a retry reconciles now.
-- A worker whose token is no longer current changes nothing except recording a real transfer.
drop function public.care_payout_record_attempt(uuid, text, boolean);
create function public.care_payout_record_attempt(p_payout uuid, p_token uuid, p_transfer text, p_outcome text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  payout public.care_payouts;
begin
  if p_outcome not in ('transferred', 'not_sent', 'unknown') or (p_outcome = 'transferred') = (p_transfer is null) then
    raise exception 'VALIDATION_FAILED' using errcode = 'P0001';
  end if;
  select * into payout from public.care_payouts where id = p_payout for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if payout.status = 'transferred' then
    if p_transfer is not null and p_transfer <> payout.stripe_transfer_id then raise exception 'INVALID_TRANSITION' using errcode = 'P0001'; end if;
    return 'transferred';
  end if;
  if p_outcome = 'transferred' then
    update public.care_payouts set status = 'transferred', stripe_transfer_id = p_transfer, transferred_at = clock_timestamp(),
      claim_token = null, claimed_at = null, claim_reconcile = false
      where id = p_payout;
    return 'transferred';
  end if;
  if payout.claim_token is distinct from p_token then return payout.status; end if;
  if p_outcome = 'not_sent' then
    update public.care_payouts set status = 'pending', claim_token = null, claimed_at = null, claim_reconcile = false where id = p_payout;
    return 'pending';
  end if;
  update public.care_payouts set claim_token = null, claimed_at = null where id = p_payout;
  return 'sending';
end;
$$;

-- Unresolved dispatches are offered for reconciliation whatever the payment's state now.
create or replace function public.care_payout_prepare(p_journey uuid)
returns table(blocked text, payout_id uuid, status text, amount_cents integer, stripe_account_id text,
  stripe_payment_intent_id text, stripe_transfer_id text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  journey public.care_journeys;
  payment public.care_payments;
  quote public.care_reviewed_quotes;
  account public.care_payout_accounts;
  payout public.care_payouts;
  gst integer;
begin
  select * into journey from public.care_journeys where id = p_journey for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  select * into payout from public.care_payouts p where p.journey_id = p_journey;
  -- A payout already transferred, or one whose dispatch is unresolved ('sending'), is always returned so the
  -- server can record or reconcile it, even if the payment has since changed (20261215090000).
  if found and payout.status in ('transferred', 'sending') then
    select * into payment from public.care_payments p where p.id = payout.payment_id;
    return query select null::text, payout.id, payout.status, payout.amount_cents, payout.stripe_account_id,
      payment.stripe_payment_intent_id, payout.stripe_transfer_id;
    return;
  end if;
  -- Both sides: the customer confirmed the work ...
  if journey.state <> 'completed' or journey.completion_review_state is distinct from 'confirmed' then
    return query select 'not_confirmed', null::uuid, null::text, null::integer, null::text, null::text, null::text; return;
  end if;
  select * into payment from public.care_payments p where p.journey_id = p_journey and p.status = 'held';
  if not found then
    return query select 'not_paid', null::uuid, null::text, null::integer, null::text, null::text, null::text; return;
  end if;
  select * into quote from public.care_reviewed_quotes q where q.id = payment.quote_id;
  -- ... and the technician on the paid quote completed the job themselves.
  if not public.care_payout_technician_completed(p_journey, quote.expert_id) then
    return query select 'not_technician_completed', null::uuid, null::text, null::integer, null::text, null::text, null::text; return;
  end if;
  if payout.id is not null then
    -- Pending retry: same payout, eligibility re-checked above.
    return query select null::text, payout.id, payout.status, payout.amount_cents, payout.stripe_account_id,
      payment.stripe_payment_intent_id, payout.stripe_transfer_id;
    return;
  end if;
  if quote.technician_price_cents is null then
    return query select 'no_technician_price', null::uuid, null::text, null::integer, null::text, null::text, null::text; return;
  end if;
  select * into account from public.care_payout_accounts a where a.expert_id = quote.expert_id;
  if not found or not account.payouts_enabled then
    return query select 'payouts_not_ready', null::uuid, null::text, null::integer, null::text, null::text, null::text; return;
  end if;
  gst := case when account.gst_registered then ((quote.technician_price_cents::bigint * 10 + 50) / 100)::integer else 0 end;
  insert into public.care_payouts(payment_id, journey_id, expert_id, stripe_account_id, technician_price_cents, gst_cents, amount_cents)
    values (payment.id, p_journey, quote.expert_id, account.stripe_account_id, quote.technician_price_cents, gst, quote.technician_price_cents + gst)
    returning * into payout;
  return query select null::text, payout.id, payout.status, payout.amount_cents, payout.stripe_account_id,
    payment.stripe_payment_intent_id, payout.stripe_transfer_id;
end;
$$;

do $$
declare fn text;
begin
  foreach fn in array array[
    'public.care_refund_begin(uuid,uuid,text)', 'public.care_refund_apply(uuid,uuid,text,text,integer)',
    'public.care_refund_sync(text,jsonb,boolean)', 'public.care_payment_summary(uuid)',
    'public.care_payout_claim(uuid)', 'public.care_payout_record_attempt(uuid,uuid,text,text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
