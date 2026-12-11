-- Refunds for Skycar staff (#54, D-014). Only Skycar operations can refund, only in full, and only
-- while the technician has not been paid. Every refund records who approved it and why. While a refund
-- is being sent the payment is 'refunding', which blocks payouts and work start; it becomes 'refunded'
-- once Stripe confirms, or returns to 'held' if Stripe refuses. Refunds made directly in the Stripe
-- dashboard are recorded from the charge.refunded webhook.

alter table public.care_payments
  add column stripe_refund_id text unique check (stripe_refund_id ~ '^(re|pyr)_[A-Za-z0-9]{1,250}$'),
  add column refunded_at timestamptz,
  add column refunded_by uuid references auth.users(id),
  add column refund_reason text check (refund_reason is null or length(btrim(refund_reason)) between 10 and 500);

alter table public.care_payments drop constraint care_payments_status_check;
alter table public.care_payments add constraint care_payments_status_check
  check (status in ('awaiting_payment','held','refunding','refunded'));
alter table public.care_payments drop constraint care_payments_check;
alter table public.care_payments add constraint care_payments_held_check check (
  (status = 'awaiting_payment' and held_at is null and stripe_payment_intent_id is null)
  or (status <> 'awaiting_payment' and held_at is not null and stripe_payment_intent_id is not null and stripe_checkout_session_id is not null)
);
alter table public.care_payments add constraint care_payments_refund_check check (
  (status = 'refunded') = (stripe_refund_id is not null and refunded_at is not null and refund_reason is not null)
  and (status in ('refunding','refunded') or (refund_reason is null and refunded_by is null and refunded_at is null))
);

-- Starting checkout never reopens a refunded payment (replaces 20261211090000).
create or replace function public.care_payment_start(p_journey uuid)
returns table(payment_id uuid, status text, amount_cents integer, currency text, previous_checkout_session_id text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  journey public.care_journeys;
  total integer;
  payment public.care_payments;
begin
  select * into journey from public.care_journeys where id = p_journey for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  select * into payment from public.care_payments p where p.journey_id = p_journey;
  if found and payment.status = 'held' then
    return query select payment.id, payment.status, payment.amount_cents, payment.currency, null::text;
    return;
  end if;
  if found and payment.status in ('refunding','refunded') then
    raise exception 'INVALID_TRANSITION' using errcode = 'P0001';
  end if;
  if journey.state <> 'scheduled' or journey.selected_quote_id is null then
    raise exception 'INVALID_TRANSITION' using errcode = 'P0001';
  end if;
  select q.total_price_cents into total from public.care_reviewed_quotes q
    where q.id = journey.selected_quote_id and q.journey_id = p_journey and q.status = 'selected';
  if total is null then raise exception 'INVALID_TRANSITION' using errcode = 'P0001'; end if;
  if payment.id is null then
    insert into public.care_payments(journey_id, quote_id, amount_cents)
      values (p_journey, journey.selected_quote_id, total) returning * into payment;
  elsif payment.quote_id <> journey.selected_quote_id or payment.amount_cents <> total then
    update public.care_payments set quote_id = journey.selected_quote_id, amount_cents = total,
      stripe_checkout_session_id = null, updated_at = clock_timestamp()
      where id = payment.id returning * into payment;
  end if;
  return query select payment.id, payment.status, payment.amount_cents, payment.currency, payment.stripe_checkout_session_id;
end;
$$;

-- A session paid after a refund is never held again: it is a 'duplicate' for Skycar to refund
-- (replaces 20261211090000).
create or replace function public.care_payment_mark_held(
  p_payment uuid, p_session text, p_payment_intent text, p_amount_cents integer, p_currency text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  payment public.care_payments;
begin
  select * into payment from public.care_payments where id = p_payment for update;
  if not found then return 'unknown'; end if;
  if payment.status <> 'awaiting_payment' then
    return case when payment.status = 'held' and payment.stripe_checkout_session_id = p_session then 'held' else 'duplicate' end;
  end if;
  if p_amount_cents is distinct from payment.amount_cents or upper(p_currency) is distinct from payment.currency then
    return 'mismatch';
  end if;
  update public.care_payments set status = 'held', stripe_checkout_session_id = p_session,
    stripe_payment_intent_id = p_payment_intent, held_at = clock_timestamp(), updated_at = clock_timestamp()
    where id = payment.id;
  return 'held';
end;
$$;

-- An existing payout is only returned for sending while its payment is still held (replaces 20261212090000).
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
  if found then
    select * into payment from public.care_payments p where p.id = payout.payment_id;
    if payout.status <> 'transferred' and payment.status <> 'held' then
      return query select 'not_paid', null::uuid, null::text, null::integer, null::text, null::text, null::text; return;
    end if;
    return query select null::text, payout.id, payout.status, payout.amount_cents, payout.stripe_account_id,
      payment.stripe_payment_intent_id, payout.stripe_transfer_id;
    return;
  end if;
  if journey.state <> 'completed' or journey.completion_review_state is distinct from 'confirmed' then
    return query select 'not_confirmed', null::uuid, null::text, null::integer, null::text, null::text, null::text; return;
  end if;
  select * into payment from public.care_payments p where p.journey_id = p_journey and p.status = 'held';
  if not found then
    return query select 'not_paid', null::uuid, null::text, null::integer, null::text, null::text, null::text; return;
  end if;
  select * into quote from public.care_reviewed_quotes q where q.id = payment.quote_id;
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

-- Begin a full refund. Refused once the technician has been paid (Skycar would have to reverse that
-- transfer in Stripe first). Returns the payment to refund through Stripe.
create function public.care_refund_begin(p_journey uuid, p_actor uuid, p_reason text)
returns table(payment_id uuid, stripe_payment_intent_id text, amount_cents integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  payment public.care_payments;
begin
  if p_reason is null or length(btrim(p_reason)) not between 10 and 500 then
    raise exception 'VALIDATION_FAILED' using errcode = 'P0001';
  end if;
  perform 1 from public.care_journeys where id = p_journey for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  select * into payment from public.care_payments p where p.journey_id = p_journey for update;
  if not found or payment.status <> 'held' then raise exception 'INVALID_TRANSITION' using errcode = 'P0001'; end if;
  if exists (select 1 from public.care_payouts o where o.payment_id = payment.id and o.status = 'transferred') then
    raise exception 'TECHNICIAN_PAID' using errcode = 'P0001';
  end if;
  update public.care_payments set status = 'refunding', refunded_by = p_actor, refund_reason = btrim(p_reason), updated_at = clock_timestamp()
    where id = payment.id;
  return query select payment.id, payment.stripe_payment_intent_id, payment.amount_cents;
end;
$$;

-- Finish a refund: with Stripe's refund id it is recorded; without one (Stripe refused) the payment is held again.
create function public.care_refund_finish(p_payment uuid, p_refund text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  payment public.care_payments;
begin
  select * into payment from public.care_payments where id = p_payment for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if payment.status = 'refunded' then return 'refunded'; end if;
  if payment.status <> 'refunding' then raise exception 'INVALID_TRANSITION' using errcode = 'P0001'; end if;
  if p_refund is null then
    update public.care_payments set status = 'held', refunded_by = null, refund_reason = null, updated_at = clock_timestamp() where id = p_payment;
    return 'held';
  end if;
  update public.care_payments set status = 'refunded', stripe_refund_id = p_refund, refunded_at = clock_timestamp(), updated_at = clock_timestamp()
    where id = p_payment;
  return 'refunded';
end;
$$;

-- A full refund made directly in the Stripe dashboard (charge.refunded webhook).
create function public.care_refund_record_external(p_payment_intent text, p_refund text, p_amount_refunded integer)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  payment public.care_payments;
begin
  select * into payment from public.care_payments where stripe_payment_intent_id = p_payment_intent for update;
  if not found then return 'unknown'; end if;
  if payment.status = 'refunded' then return 'refunded'; end if;
  if p_amount_refunded is distinct from payment.amount_cents then return 'partial'; end if;
  update public.care_payments set status = 'refunded', stripe_refund_id = p_refund, refunded_at = clock_timestamp(),
    refund_reason = coalesce(refund_reason, 'Refunded directly in the Stripe dashboard'), updated_at = clock_timestamp()
    where id = payment.id;
  return 'refunded';
end;
$$;

-- Payment state for the journey snapshot (replaces 20261211090000; adds refund details).
drop function public.care_payment_summary(uuid);
create function public.care_payment_summary(p_journey uuid)
returns table(status text, amount_cents integer, currency text, held_at timestamptz, refunded_at timestamptz, refund_reason text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.status, p.amount_cents, p.currency, p.held_at, p.refunded_at, p.refund_reason from public.care_payments p where p.journey_id = p_journey
$$;

do $$
declare fn text;
begin
  foreach fn in array array[
    'public.care_payment_summary(uuid)', 'public.care_refund_begin(uuid,uuid,text)', 'public.care_refund_finish(uuid,text)',
    'public.care_refund_record_external(text,text,integer)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
