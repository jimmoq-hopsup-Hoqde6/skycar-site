begin;

-- Instant payouts (Marcel, 1 January 2027, D-054). Stripe's normal payout to the technician's bank stays free. A technician who
-- doesn't want to wait can have the money within minutes for a small fee. Top technicians get one free each week.
-- The app only uses this while INSTANT_PAYOUTS is on. This script only adds: nothing existing is changed.

create table public.care_instant_payouts (
  -- Chosen by the page, so sending the same tap twice pays once.
  id uuid primary key,
  expert_id uuid not null references public.care_experts(id) on delete restrict,
  stripe_account_id text not null,
  -- What leaves the technician's Stripe balance, and the part of it that is Skycar's fee.
  gross_cents integer not null check (gross_cents between 50 and 999900),
  fee_cents integer not null check (fee_cents >= 0 and gross_cents - fee_cents >= 50),
  -- free: a top technician's one for the week. redo: the fee was already paid on an instant payout the bank sent back.
  kind text not null check (kind in ('paid', 'free', 'redo')),
  redo_of uuid references public.care_instant_payouts(id),
  -- sending: Stripe may have it. not_sent: Stripe certainly has none. failed: the bank sent it back.
  status text not null default 'sending' check (status in ('sending', 'sent', 'not_sent', 'failed')),
  stripe_payout_id text unique check (stripe_payout_id ~ '^po_[A-Za-z0-9]{1,250}$'),
  fee_payment_id text unique,
  created_at timestamptz not null default clock_timestamp(),
  fee_collected_at timestamptz,
  check ((kind = 'paid') = (fee_cents > 0)),
  check ((kind = 'redo') = (redo_of is not null)),
  check (status <> 'sent' or stripe_payout_id is not null),
  check ((fee_payment_id is null) = (fee_collected_at is null))
);
create index care_instant_payouts_expert_idx on public.care_instant_payouts(expert_id, created_at desc);
-- One at a time, so two phones can't both use the week's free one.
create unique index care_instant_payouts_one_sending on public.care_instant_payouts(expert_id) where status = 'sending';
create unique index care_instant_payouts_one_redo on public.care_instant_payouts(redo_of) where status in ('sending', 'sent');

alter table public.care_instant_payouts enable row level security;
revoke all on public.care_instant_payouts from public, anon, authenticated, service_role;

-- The top level is the one 20270213090000 already uses (care_top_technicians). Without that script nobody is top yet.
create function public.care_instant_payout_top(p_expert uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare top boolean := false;
begin
  if to_regprocedure('public.care_top_technicians(uuid[])') is null then return false; end if;
  execute 'select exists (select 1 from public.care_top_technicians(array[$1]) as t(id) where t.id = $1)' into top using p_expert;
  return top;
end $$;

-- What an instant payout of this much costs the technician now. Weeks run Monday to Sunday in Adelaide.
create function public.care_instant_payout_terms(p_expert uuid, p_gross integer, p_fee_bps integer)
returns table(kind text, fee_cents integer, redo_of uuid, top boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  week_start timestamptz := date_trunc('week', clock_timestamp() at time zone 'Australia/Adelaide') at time zone 'Australia/Adelaide';
begin
  if p_gross is null or p_gross < 0 or p_fee_bps is null or p_fee_bps not between 1 and 1000 then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  top := public.care_instant_payout_top(p_expert);
  select i.id into redo_of from public.care_instant_payouts i
    where i.expert_id = p_expert and i.status = 'failed' and i.kind in ('paid', 'redo')
      and (i.kind = 'redo' or i.fee_payment_id is not null)
      and not exists (select 1 from public.care_instant_payouts r where r.redo_of = i.id and r.status <> 'not_sent')
    order by i.created_at limit 1;
  if redo_of is not null then kind := 'redo'; fee_cents := 0;
  elsif top and not exists (select 1 from public.care_instant_payouts i where i.expert_id = p_expert and i.kind = 'free'
      and i.status in ('sending', 'sent') and i.created_at >= week_start) then kind := 'free'; fee_cents := 0;
  else kind := 'paid'; fee_cents := greatest(round(p_gross::numeric * p_fee_bps / 10000), 1)::integer; end if;
  return next;
end $$;

-- Starts one instant payout with the fee the technician agreed to. If anything changed since they saw it, nothing starts.
-- Answers new (send it now), busy (another one is on its way), changed, or the status of this same tap when it was already handled.
create function public.care_instant_payout_start(p_expert uuid, p_id uuid, p_gross integer, p_fee integer, p_fee_bps integer) returns text
language plpgsql security definer set search_path = '' as $$
declare
  account public.care_payout_accounts;
  saved public.care_instant_payouts;
  terms record;
begin
  if p_id is null or p_gross is null or p_gross not between 50 and 999900 or p_fee is null then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  select * into account from public.care_payout_accounts where expert_id = p_expert for update;
  if not found or not account.payouts_enabled then raise exception using errcode = 'P0001', message = 'NOT_READY'; end if;
  select * into saved from public.care_instant_payouts where id = p_id;
  if found then
    if (saved.expert_id, saved.gross_cents, saved.fee_cents) is distinct from (p_expert, p_gross, p_fee) then
      raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
    return saved.status;
  end if;
  if exists (select 1 from public.care_instant_payouts where expert_id = p_expert and status = 'sending') then return 'busy'; end if;
  select * into terms from public.care_instant_payout_terms(p_expert, p_gross, p_fee_bps);
  if terms.fee_cents <> p_fee or p_gross - p_fee < 50 then return 'changed'; end if;
  insert into public.care_instant_payouts(id, expert_id, stripe_account_id, gross_cents, fee_cents, kind, redo_of)
    values (p_id, p_expert, account.stripe_account_id, p_gross, p_fee, terms.kind, terms.redo_of);
  return 'new';
end $$;

-- Stripe's answer. Only 'sending' can change here, so a late answer never undoes a known one.
create function public.care_instant_payout_record(p_id uuid, p_payout text, p_sent boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare now_status text;
begin
  if p_sent is null or p_sent <> (p_payout is not null) then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  update public.care_instant_payouts set status = case when p_sent then 'sent' else 'not_sent' end, stripe_payout_id = p_payout
    where id = p_id and status = 'sending';
  select status into now_status from public.care_instant_payouts where id = p_id;
  if now_status is null then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  return now_status;
end $$;

-- The bank sent it back, so the money is in the technician's Stripe balance again. Found by our own id, because Stripe can
-- say so before the payout id is saved.
create function public.care_instant_payout_failed(p_id uuid, p_stripe_account text, p_payout text) returns void
language sql security definer set search_path = '' as $$
  update public.care_instant_payouts set status = 'failed', stripe_payout_id = p_payout
    where id = p_id and stripe_account_id = p_stripe_account and status in ('sending', 'sent') and coalesce(stripe_payout_id, p_payout) = p_payout
$$;

create function public.care_instant_payout_fee_collected(p_id uuid, p_payment text) returns void
language sql security definer set search_path = '' as $$
  update public.care_instant_payouts set fee_payment_id = p_payment, fee_collected_at = clock_timestamp()
    where id = p_id and fee_payment_id is null
$$;

-- Payouts Stripe hasn't confirmed, and fees still to collect.
create function public.care_instant_payouts_open(p_expert uuid)
returns table(id uuid, stripe_account_id text, status text, gross_cents integer, fee_cents integer, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, i.stripe_account_id, i.status, i.gross_cents, i.fee_cents, i.created_at from public.care_instant_payouts i
  where i.expert_id = p_expert and (i.status = 'sending' or i.status = 'sent' and i.fee_cents > 0 and i.fee_payment_id is null)
  order by i.created_at
$$;

create function public.care_instant_payouts_recent(p_expert uuid)
returns table(id uuid, amount_cents integer, fee_cents integer, status text, at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, i.gross_cents - i.fee_cents, i.fee_cents, i.status, i.created_at from public.care_instant_payouts i
  where i.expert_id = p_expert and i.status <> 'not_sent' order by i.created_at desc limit 5
$$;

-- Fees collected, for the staff dashboard. The same periods as care_owner_dashboard.
create function public.care_instant_fees(p_period text) returns bigint
language sql stable security definer set search_path = '' as $$
  with days as (select date_trunc('day', clock_timestamp() at time zone 'Australia/Adelaide') as today),
  period as (select case p_period when 'week' then today - interval '6 days' when 'month' then date_trunc('month', today)
      when 'last_month' then date_trunc('month', today) - interval '1 month' when 'all' then timestamp '2000-01-01' end as first_day,
    case when p_period = 'last_month' then date_trunc('month', today) else today + interval '1 day' end as end_day from days)
  select coalesce(sum(i.fee_cents), 0)::bigint from public.care_instant_payouts i, period
  where i.fee_collected_at >= first_day at time zone 'Australia/Adelaide' and i.fee_collected_at < end_day at time zone 'Australia/Adelaide'
$$;

do $$
declare fn text;
begin
  foreach fn in array array['care_instant_payout_top(uuid)', 'care_instant_payout_terms(uuid,integer,integer)',
    'care_instant_payout_start(uuid,uuid,integer,integer,integer)', 'care_instant_payout_record(uuid,text,boolean)',
    'care_instant_payout_failed(uuid,text,text)', 'care_instant_payout_fee_collected(uuid,text)',
    'care_instant_payouts_open(uuid)', 'care_instant_payouts_recent(uuid)', 'care_instant_fees(text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', fn);
    if fn <> 'care_instant_payout_top(uuid)' then execute format('grant execute on function public.%s to service_role', fn); end if;
  end loop;
end $$;

commit;
