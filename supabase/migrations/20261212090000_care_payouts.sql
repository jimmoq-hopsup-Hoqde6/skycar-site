-- Technician payouts (#54, D-011, D-013). Each technician (expert) connects a Stripe Express account.
-- Once the technician has completed the job AND the customer has confirmed the work, Skycar pays the
-- technician automatically from the held customer payment: their full pre-GST price, plus GST on it when
-- they are GST-registered (careTechnicianPayout in src/domain/care/pricing.mjs). Skycar keeps the fee.
-- Only the trusted server (service_role) can use these functions.

create table public.care_payout_accounts (
  expert_id uuid primary key references public.care_experts(id) on delete restrict,
  stripe_account_id text not null unique check (stripe_account_id ~ '^acct_[A-Za-z0-9]{1,250}$'),
  gst_registered boolean not null,
  payouts_enabled boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);

create table public.care_payouts (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null unique references public.care_payments(id) on delete restrict,
  journey_id uuid not null unique references public.care_journeys(id) on delete restrict,
  expert_id uuid not null references public.care_experts(id) on delete restrict,
  stripe_account_id text not null check (stripe_account_id ~ '^acct_[A-Za-z0-9]{1,250}$'),
  technician_price_cents integer not null check (technician_price_cents between 1 and 79000000),
  gst_cents integer not null check (gst_cents >= 0),
  amount_cents integer not null check (amount_cents = technician_price_cents + gst_cents),
  status text not null default 'pending' check (status in ('pending','transferred')),
  stripe_transfer_id text unique check (stripe_transfer_id ~ '^tr_[A-Za-z0-9]{1,250}$'),
  attempts integer not null default 0 check (attempts >= 0),
  last_attempt_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  transferred_at timestamptz,
  check ((status = 'transferred') = (stripe_transfer_id is not null and transferred_at is not null))
);

alter table public.care_payout_accounts enable row level security;
alter table public.care_payouts enable row level security;
revoke all on public.care_payout_accounts, public.care_payouts from public, anon, authenticated, service_role;

-- Save (or update) a technician's Stripe account and GST status. The account id never changes once set.
create function public.care_payout_account_save(p_expert uuid, p_stripe_account text, p_gst_registered boolean)
returns table(stripe_account_id text, gst_registered boolean, payouts_enabled boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.care_payout_accounts;
begin
  if p_gst_registered is null then raise exception 'VALIDATION_FAILED' using errcode = 'P0001'; end if;
  insert into public.care_payout_accounts(expert_id, stripe_account_id, gst_registered)
    values (p_expert, p_stripe_account, p_gst_registered)
    on conflict (expert_id) do update set gst_registered = excluded.gst_registered, updated_at = clock_timestamp()
      where public.care_payout_accounts.stripe_account_id = excluded.stripe_account_id
    returning * into account;
  if account.expert_id is null then raise exception 'LINK_CONFLICT' using errcode = 'P0001'; end if;
  return query select account.stripe_account_id, account.gst_registered, account.payouts_enabled;
end;
$$;

-- The expert an active technician login belongs to, for the technician's own payout setup.
create function public.care_payout_expert_for_user(p_user uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select t.expert_id from public.care_technician_accounts t where t.user_id = p_user and t.active
$$;

-- Record whether Stripe reports the account ready to receive transfers.
create function public.care_payout_account_set_enabled(p_stripe_account text, p_enabled boolean)
returns boolean
language sql
security definer
set search_path = ''
as $$
  with updated as (
    update public.care_payout_accounts set payouts_enabled = p_enabled, updated_at = clock_timestamp()
    where stripe_account_id = p_stripe_account returning 1
  ) select exists(select 1 from updated)
$$;

create function public.care_payout_account_read(p_expert uuid)
returns table(stripe_account_id text, gst_registered boolean, payouts_enabled boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select a.stripe_account_id, a.gst_registered, a.payouts_enabled from public.care_payout_accounts a where a.expert_id = p_expert
$$;

-- Prepare the payout for a journey once both sides have confirmed. Returns the payout (creating it the
-- first time) plus the held payment's Stripe payment intent, or a single 'blocked' reason row:
--   not_confirmed       the work is not both completed by the technician and confirmed by the customer
--   not_paid            the customer's payment is not held
--   no_technician_price the quote predates D-011 pricing, so Skycar must pay it manually
--   payouts_not_ready   the technician has not finished Stripe payout setup
create function public.care_payout_prepare(p_journey uuid)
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
  -- careTechnicianPayout: GST on the technician's price, half up, only when GST-registered.
  gst := case when account.gst_registered then ((quote.technician_price_cents::bigint * 10 + 50) / 100)::integer else 0 end;
  insert into public.care_payouts(payment_id, journey_id, expert_id, stripe_account_id, technician_price_cents, gst_cents, amount_cents)
    values (payment.id, p_journey, quote.expert_id, account.stripe_account_id, quote.technician_price_cents, gst, quote.technician_price_cents + gst)
    returning * into payout;
  return query select null::text, payout.id, payout.status, payout.amount_cents, payout.stripe_account_id,
    payment.stripe_payment_intent_id, payout.stripe_transfer_id;
end;
$$;

-- Record a transfer attempt, and its Stripe transfer id once it succeeds. Idempotent for the same transfer.
create function public.care_payout_record_attempt(p_payout uuid, p_transfer text)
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
  if p_transfer is null then
    update public.care_payouts set attempts = attempts + 1, last_attempt_at = clock_timestamp() where id = p_payout;
    return 'pending';
  end if;
  update public.care_payouts set status = 'transferred', stripe_transfer_id = p_transfer, transferred_at = clock_timestamp(),
    attempts = attempts + 1, last_attempt_at = clock_timestamp() where id = p_payout;
  return 'transferred';
end;
$$;

-- Payout state for operations and the technician.
create function public.care_payout_summary(p_journey uuid)
returns table(status text, amount_cents integer, gst_cents integer, attempts integer, transferred_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select p.status, p.amount_cents, p.gst_cents, p.attempts, p.transferred_at from public.care_payouts p where p.journey_id = p_journey
$$;

do $$
declare fn text;
begin
  foreach fn in array array[
    'public.care_payout_account_save(uuid,text,boolean)', 'public.care_payout_account_set_enabled(text,boolean)',
    'public.care_payout_account_read(uuid)', 'public.care_payout_expert_for_user(uuid)', 'public.care_payout_prepare(uuid)',
    'public.care_payout_record_attempt(uuid,text)', 'public.care_payout_summary(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
