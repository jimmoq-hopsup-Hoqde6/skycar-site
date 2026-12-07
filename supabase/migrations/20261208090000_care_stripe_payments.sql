-- Customer card payments with Stripe Connect (#54).
--
-- The customer pays the accepted quote inside Skycar (Stripe embedded Checkout). The money is held in
-- Skycar's Stripe balance. Only after the technician completes the job AND the customer reviews and
-- confirms the work does Skycar transfer the technician's share to their own connected Stripe account
-- (separate charge and transfer, tied to the original charge). Skycar never sees card or bank details.
--
-- Written only by the server with the service role; no API role can read or change these tables.
-- Random ids, so no new sequence. Nothing here changes journey, quote or booking state.

create table public.care_expert_payout_accounts (
  expert_id uuid primary key references public.care_experts(id),
  stripe_account_id text not null unique check (stripe_account_id ~ '^acct_[A-Za-z0-9]{6,64}$'),
  details_submitted boolean not null default false,
  charges_enabled boolean not null default false,
  payouts_enabled boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);

create table public.care_journey_payments (
  id uuid primary key default gen_random_uuid(),
  journey_id uuid not null references public.care_journeys(id),
  quote_id uuid not null references public.care_reviewed_quotes(id),
  expert_id uuid not null references public.care_experts(id),
  stripe_account_id text not null check (stripe_account_id ~ '^acct_[A-Za-z0-9]{6,64}$'),
  amount_cents integer not null check (amount_cents between 50 and 100000000),
  platform_fee_cents integer not null check (platform_fee_cents >= 0 and platform_fee_cents < amount_cents),
  technician_cents integer not null check (technician_cents > 0 and technician_cents <= amount_cents),
  currency text not null default 'aud' check (currency = 'aud'),
  -- open: checkout started; paid: money held by Skycar; released: technician paid after the customer
  -- confirmed the work; refunded: returned to the customer; expired: checkout abandoned.
  status text not null default 'open' check (status in ('open','paid','released','expired','refunded')),
  stripe_checkout_session_id text not null unique check (stripe_checkout_session_id ~ '^cs_[A-Za-z0-9_]{6,255}$'),
  stripe_payment_intent_id text unique check (stripe_payment_intent_id is null or stripe_payment_intent_id ~ '^pi_[A-Za-z0-9_]{6,255}$'),
  stripe_charge_id text check (stripe_charge_id is null or stripe_charge_id ~ '^(ch|py)_[A-Za-z0-9_]{6,255}$'),
  stripe_transfer_id text unique check (stripe_transfer_id is null or stripe_transfer_id ~ '^tr_[A-Za-z0-9_]{6,255}$'),
  released_at timestamptz,
  session_expires_at timestamptz not null,
  paid_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check (platform_fee_cents + technician_cents <= amount_cents),
  check ((status in ('paid','released','refunded')) = (paid_at is not null)),
  check (status = 'open' or status = 'expired' or stripe_payment_intent_id is not null),
  check ((status = 'released') = (stripe_transfer_id is not null and released_at is not null))
);
-- At most one paid (held, released or refunded) payment and one open checkout per journey.
create unique index care_journey_payments_one_paid_idx on public.care_journey_payments(journey_id) where status in ('paid','released','refunded');
create index care_journey_payments_held_idx on public.care_journey_payments(journey_id) where status = 'paid';
create unique index care_journey_payments_one_open_idx on public.care_journey_payments(journey_id) where status = 'open';

-- Every Stripe webhook event is recorded once, so a redelivered event is never applied twice.
create table public.care_stripe_events (
  id text primary key check (id ~ '^evt_[A-Za-z0-9_]{6,255}$'),
  type text not null check (length(type) between 3 and 100),
  received_at timestamptz not null default clock_timestamp()
);

alter table public.care_expert_payout_accounts enable row level security;
alter table public.care_journey_payments enable row level security;
alter table public.care_stripe_events enable row level security;
revoke all on public.care_expert_payout_accounts, public.care_journey_payments, public.care_stripe_events from public, anon, authenticated;
grant select, insert, update on public.care_expert_payout_accounts, public.care_journey_payments to service_role;
grant select, insert on public.care_stripe_events to service_role;
