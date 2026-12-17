-- Review of #197 (D-014). Forward migration on top of 20261213090000, which is installed on staging.
--
-- 1. Refund outcomes. A refund is 'refunded' only once Stripe reports it succeeded for the full amount.
--    Pending, requires_action or unknown (timeout) outcomes keep the payment 'refunding' with the original
--    approver and reason; only a definitive failure or cancellation restores 'held'. Staff retry with the
--    same Stripe idempotency key, and refund events reconcile later results.
-- 2. Dashboard refunds are recorded from refund details (refund events, or refunds retrieved for a
--    charge.refunded event), never from the charge's optional refunds list. Partial refunds are stored on
--    the payment for staff follow-up.
-- 3. Transfers and refunds are serialised. A payout is claimed ('sending') under the journey lock before
--    the transfer is sent; refunds are refused while a payout is sending or transferred. A sending payout
--    returns to 'pending' only on a definitive Stripe failure; otherwise it is retried with the same key.
-- 4. Work start re-checks payment inside the start transaction: a journey with a payment that is not held
--    (awaiting, refunding or refunded) cannot move to in_progress. Missing payments are still refused by the
--    server before the start command (#194), so together the payment must be held.

-- ---- 1 + 2. Payments --------------------------------------------------------------------------------------
alter table public.care_payments
  add column partial_refunded_cents integer check (partial_refunded_cents is null or partial_refunded_cents > 0),
  add column partial_refund_noted_at timestamptz;
alter table public.care_payments add constraint care_payments_partial_refund_check
  check ((partial_refunded_cents is null) = (partial_refund_noted_at is null) and (partial_refunded_cents is null or partial_refunded_cents < amount_cents));

-- Begin, or resume, a full refund. Resuming keeps the original approver and reason and returns the Stripe
-- refund id already known, so the server retries with the same idempotency key.
drop function public.care_refund_begin(uuid, uuid, text);
create function public.care_refund_begin(p_journey uuid, p_actor uuid, p_reason text)
returns table(payment_id uuid, stripe_payment_intent_id text, amount_cents integer, stripe_refund_id text, resumed boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  payment public.care_payments;
begin
  perform 1 from public.care_journeys where id = p_journey for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  select * into payment from public.care_payments p where p.journey_id = p_journey for update;
  if found and payment.status = 'refunding' then
    return query select payment.id, payment.stripe_payment_intent_id, payment.amount_cents, payment.stripe_refund_id, true;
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
  update public.care_payments set status = 'refunding', refunded_by = p_actor, refund_reason = btrim(p_reason), updated_at = clock_timestamp()
    where id = payment.id;
  return query select payment.id, payment.stripe_payment_intent_id, payment.amount_cents, null::text, false;
end;
$$;

-- Apply Stripe's refund result. p_status is Stripe's refund status, or null when the outcome is unknown.
--   succeeded for the full amount            -> refunded
--   pending / requires_action / unknown     -> stays refunding (refund id kept when known)
--   failed / canceled (definitive)          -> held again, approver and reason cleared
--   not_created (Stripe refused and lists no refund for the payment) -> held again
-- Returns the resulting payment status. A result for a different refund than the one recorded is ignored.
drop function public.care_refund_finish(uuid, text);
create function public.care_refund_apply(p_payment uuid, p_refund text, p_status text, p_amount integer)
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
  if payment.status <> 'refunding' then return payment.status; end if;
  if p_refund is not null and payment.stripe_refund_id is not null and p_refund <> payment.stripe_refund_id then
    return payment.status;
  end if;
  if p_status = 'succeeded' and p_refund is not null and p_amount = payment.amount_cents then
    update public.care_payments set status = 'refunded', stripe_refund_id = p_refund, refunded_at = clock_timestamp(), updated_at = clock_timestamp()
      where id = p_payment;
    return 'refunded';
  end if;
  -- Stripe confirmed no refund exists for this payment (the create request was refused and none is listed).
  if p_status = 'not_created' and p_refund is null and payment.stripe_refund_id is null then
    update public.care_payments set status = 'held', refunded_by = null, refund_reason = null, updated_at = clock_timestamp()
      where id = p_payment;
    return 'held';
  end if;
  if p_status in ('failed', 'canceled') and p_refund is not null then
    update public.care_payments set status = 'held', stripe_refund_id = null, refunded_by = null, refund_reason = null, updated_at = clock_timestamp()
      where id = p_payment;
    return 'held';
  end if;
  if p_refund is not null and payment.stripe_refund_id is null then
    update public.care_payments set stripe_refund_id = p_refund, updated_at = clock_timestamp() where id = p_payment;
  end if;
  return 'refunding';
end;
$$;

-- A refund reported by Stripe for a payment (refund events, or refunds retrieved for charge.refunded),
-- including refunds made in the Stripe dashboard. p_total_refunded is the charge's cumulative refunded
-- amount. Returns 'refunded', 'refunding', 'held', 'partial' or 'unknown'.
drop function public.care_refund_record_external(text, text, integer);
create function public.care_refund_record_external(p_payment_intent text, p_refund text, p_status text, p_total_refunded integer)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  payment public.care_payments;
begin
  if p_payment_intent is null or p_refund is null or p_total_refunded is null or p_total_refunded < 0 then
    raise exception 'VALIDATION_FAILED' using errcode = 'P0001';
  end if;
  select * into payment from public.care_payments where stripe_payment_intent_id = p_payment_intent for update;
  if not found then return 'unknown'; end if;
  if payment.status = 'refunded' then return 'refunded'; end if;
  if payment.status = 'refunding' and (payment.stripe_refund_id is null or payment.stripe_refund_id = p_refund) then
    -- Skycar's own refund (or one Stripe created for it): apply its status.
    return public.care_refund_apply(payment.id, p_refund, p_status, case when p_status = 'succeeded' then least(p_total_refunded, payment.amount_cents) end);
  end if;
  if p_status <> 'succeeded' then return payment.status; end if;
  if p_total_refunded >= payment.amount_cents and payment.status in ('held', 'refunding') then
    update public.care_payments set status = 'refunded', stripe_refund_id = p_refund, refunded_at = clock_timestamp(),
      refund_reason = coalesce(refund_reason, 'Refunded directly in the Stripe dashboard'), updated_at = clock_timestamp()
      where id = payment.id;
    return 'refunded';
  end if;
  if p_total_refunded > 0 and p_total_refunded < payment.amount_cents then
    update public.care_payments set partial_refunded_cents = greatest(coalesce(partial_refunded_cents, 0), p_total_refunded),
      partial_refund_noted_at = coalesce(partial_refund_noted_at, clock_timestamp()), updated_at = clock_timestamp()
      where id = payment.id;
    return 'partial';
  end if;
  return payment.status;
end;
$$;

drop function public.care_payment_summary(uuid);
create function public.care_payment_summary(p_journey uuid)
returns table(status text, amount_cents integer, currency text, held_at timestamptz, refunded_at timestamptz, refund_reason text, partial_refunded_cents integer)
language sql
stable
security definer
set search_path = ''
as $$
  select p.status, p.amount_cents, p.currency, p.held_at, p.refunded_at, p.refund_reason, p.partial_refunded_cents
  from public.care_payments p where p.journey_id = p_journey
$$;

-- ---- 3. Payout claims --------------------------------------------------------------------------------------
alter table public.care_payouts drop constraint care_payouts_status_check;
alter table public.care_payouts add constraint care_payouts_status_check check (status in ('pending','sending','transferred'));

-- Claim a payout for sending, under the same journey lock that refunds take. Returns 'claimed' (send now,
-- including a retry of an unresolved 'sending' payout with the same idempotency key), 'transferred', or
-- 'blocked' when its payment is no longer held.
create function public.care_payout_claim(p_payout uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  payout public.care_payouts;
  payment_status text;
begin
  select * into payout from public.care_payouts where id = p_payout;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  perform 1 from public.care_journeys where id = payout.journey_id for update;
  select * into payout from public.care_payouts where id = p_payout for update;
  if payout.status = 'transferred' then return 'transferred'; end if;
  select p.status into payment_status from public.care_payments p where p.id = payout.payment_id for update;
  if payment_status is distinct from 'held' then return 'blocked'; end if;
  update public.care_payouts set status = 'sending', attempts = attempts + 1, last_attempt_at = clock_timestamp() where id = p_payout;
  return 'claimed';
end;
$$;

-- Record the result of a claimed send. With a transfer id it is transferred. p_definitive_failure true
-- (Stripe refused the transfer) returns it to 'pending'; otherwise (unknown outcome) it stays 'sending' and
-- blocks refunds until a retry with the same idempotency key resolves it.
drop function public.care_payout_record_attempt(uuid, text);
create function public.care_payout_record_attempt(p_payout uuid, p_transfer text, p_definitive_failure boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  payout public.care_payouts;
begin
  select * into payout from public.care_payouts where id = p_payout for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if payout.status = 'transferred' then
    if p_transfer is not null and p_transfer <> payout.stripe_transfer_id then raise exception 'INVALID_TRANSITION' using errcode = 'P0001'; end if;
    return 'transferred';
  end if;
  if p_transfer is not null then
    update public.care_payouts set status = 'transferred', stripe_transfer_id = p_transfer, transferred_at = clock_timestamp() where id = p_payout;
    return 'transferred';
  end if;
  if p_definitive_failure then
    update public.care_payouts set status = 'pending' where id = p_payout;
    return 'pending';
  end if;
  return payout.status;
end;
$$;

-- ---- 4. Work start ----------------------------------------------------------------------------------------
create function public.care_journey_start_requires_held_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.state = 'scheduled' and new.state = 'in_progress' and exists (
    select 1 from public.care_payments p where p.journey_id = new.id and p.status <> 'held'
  ) then
    raise exception 'PAYMENT_REQUIRED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger care_journey_start_requires_held_payment
  before update of state on public.care_journeys
  for each row execute function public.care_journey_start_requires_held_payment();

do $$
declare fn text;
begin
  foreach fn in array array[
    'public.care_refund_begin(uuid,uuid,text)', 'public.care_refund_apply(uuid,text,text,integer)',
    'public.care_refund_record_external(text,text,text,integer)', 'public.care_payment_summary(uuid)',
    'public.care_payout_claim(uuid)', 'public.care_payout_record_attempt(uuid,text,boolean)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
revoke all on function public.care_journey_start_requires_held_payment() from public, anon, authenticated, service_role;
