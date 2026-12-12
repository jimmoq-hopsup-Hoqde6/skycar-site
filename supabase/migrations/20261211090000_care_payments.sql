-- Phase A payments (#54, D-011, D-012). The customer pays once Skycar has confirmed the booking
-- (journey state 'scheduled'). Stripe collects the money into Skycar's account and it stays held there;
-- it is only released to the technician after the job is done and both sides confirm (a later change).
--
-- One payment row per journey. The amount is always the selected quote's customer total, copied here
-- when payment starts. Stripe identifiers are recorded so the webhook and the customer's return can mark
-- the payment held exactly once. Only the trusted server (service_role) can use these functions.

create table public.care_payments (
  id uuid primary key default gen_random_uuid(),
  journey_id uuid not null unique references public.care_journeys(id) on delete restrict,
  quote_id uuid not null,
  amount_cents integer not null check (amount_cents between 1 and 100000000),
  currency text not null default 'AUD' check (currency = 'AUD'),
  status text not null default 'awaiting_payment' check (status in ('awaiting_payment','held')),
  stripe_checkout_session_id text unique check (stripe_checkout_session_id ~ '^cs_(test|live)_[A-Za-z0-9]{1,250}$'),
  stripe_payment_intent_id text unique check (stripe_payment_intent_id ~ '^pi_[A-Za-z0-9]{1,250}$'),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  held_at timestamptz,
  foreign key (quote_id, journey_id) references public.care_reviewed_quotes(id, journey_id),
  check ((status = 'held') = (held_at is not null and stripe_payment_intent_id is not null and stripe_checkout_session_id is not null))
);

alter table public.care_payments enable row level security;
revoke all on public.care_payments from public, anon, authenticated, service_role;

-- Start (or resume) payment for a confirmed booking. Returns the payment and, while awaiting payment,
-- the previous Checkout Session id so the server can expire it before creating a new one.
create function public.care_payment_start(p_journey uuid)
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
    -- The booked quote changed before payment; restart against the current one.
    update public.care_payments set quote_id = journey.selected_quote_id, amount_cents = total,
      stripe_checkout_session_id = null, updated_at = clock_timestamp()
      where id = payment.id returning * into payment;
  end if;
  return query select payment.id, payment.status, payment.amount_cents, payment.currency, payment.stripe_checkout_session_id;
end;
$$;

-- Record the Checkout Session created for an awaiting payment.
create function public.care_payment_attach_session(p_payment uuid, p_session text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.care_payments set stripe_checkout_session_id = p_session, updated_at = clock_timestamp()
    where id = p_payment and status = 'awaiting_payment';
  if not found then raise exception 'INVALID_TRANSITION' using errcode = 'P0001'; end if;
end;
$$;

-- Mark a payment held after Stripe reports a Checkout Session for it paid. Idempotent for the same session.
-- Returns 'held' (newly or already held by this session), 'duplicate' (another session paid after this
-- payment was already held), 'mismatch' (the paid amount or currency is not the payment's), or 'unknown'
-- (no such payment). 'duplicate' and 'mismatch' mean Skycar must refund that Stripe payment.
create function public.care_payment_mark_held(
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
  if payment.status = 'held' then
    return case when payment.stripe_checkout_session_id = p_session then 'held' else 'duplicate' end;
  end if;
  if p_amount_cents is distinct from payment.amount_cents or upper(p_currency) is distinct from payment.currency then
    return 'mismatch';
  end if;
  -- The session may be an earlier one the customer completed in another tab; it is still this payment.
  update public.care_payments set status = 'held', stripe_checkout_session_id = p_session,
    stripe_payment_intent_id = p_payment_intent, held_at = clock_timestamp(), updated_at = clock_timestamp()
    where id = payment.id;
  return 'held';
end;
$$;

-- Payment state for the journey snapshot.
create function public.care_payment_summary(p_journey uuid)
returns table(status text, amount_cents integer, currency text, held_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select p.status, p.amount_cents, p.currency, p.held_at from public.care_payments p where p.journey_id = p_journey
$$;

revoke all on function public.care_payment_start(uuid) from public, anon, authenticated;
revoke all on function public.care_payment_attach_session(uuid, text) from public, anon, authenticated;
revoke all on function public.care_payment_mark_held(uuid, text, text, integer, text) from public, anon, authenticated;
revoke all on function public.care_payment_summary(uuid) from public, anon, authenticated;
grant execute on function public.care_payment_start(uuid) to service_role;
grant execute on function public.care_payment_attach_session(uuid, text) to service_role;
grant execute on function public.care_payment_mark_held(uuid, text, text, integer, text) to service_role;
grant execute on function public.care_payment_summary(uuid) to service_role;
