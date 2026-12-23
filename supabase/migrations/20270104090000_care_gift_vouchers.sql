begin;

-- Gift vouchers (docs/GIFT_VOUCHERS.md): buying, emailing, using and refunding them. A paid voucher is a
-- 'voucher' credit from 20261229100000: that table holds its balance and expiry, and takes it off a booking.
-- Only the trusted server can use anything here.

create table public.care_vouchers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[2-9A-HJKMNP-TV-Z]{12}$'),
  view_token text not null unique check (view_token ~ '^[0-9a-f]{64}$'),
  amount_cents integer not null check (amount_cents between 2000 and 100000 and amount_cents % 100 = 0),
  status text not null default 'awaiting_payment' check (status in ('awaiting_payment', 'paid', 'refunding', 'refunded')),
  recipient_name text not null check (length(recipient_name) between 1 and 60),
  buyer_name text not null check (length(buyer_name) between 1 and 60),
  buyer_email text not null check (length(buyer_email) between 3 and 254),
  recipient_email text check (length(recipient_email) between 3 and 254),
  message text check (length(message) between 1 and 300),
  credit_id uuid unique references public.care_credits(id) on delete restrict,
  stripe_checkout_session_id text unique check (stripe_checkout_session_id ~ '^cs_(test|live)_[A-Za-z0-9]{1,250}$'),
  stripe_payment_intent_id text unique check (stripe_payment_intent_id ~ '^pi_[A-Za-z0-9]{1,250}$'),
  paid_at timestamptz,
  refunded_cents integer check (refunded_cents > 0),
  refunded_by uuid references auth.users(id) on delete set null,
  refund_reason text check (length(refund_reason) between 10 and 500),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check ((status = 'awaiting_payment') = (paid_at is null and credit_id is null and stripe_payment_intent_id is null)),
  check ((status = 'refunded') = (refunded_cents is not null))
);
create index care_vouchers_unpaid_idx on public.care_vouchers(created_at) where status = 'awaiting_payment';
create index care_vouchers_paid_idx on public.care_vouchers(paid_at desc) where status <> 'awaiting_payment';

create table public.care_voucher_emails (
  id uuid primary key default gen_random_uuid(),
  voucher_id uuid not null references public.care_vouchers(id) on delete cascade,
  kind text not null check (kind in ('buyer', 'recipient')),
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0 check (attempts between 0 and 20),
  available_at timestamptz not null default clock_timestamp(),
  claimed_at timestamptz,
  last_error text check (last_error ~ '^[A-Z0-9_]{1,64}$'),
  unique (voucher_id, kind)
);
create index care_voucher_emails_due_idx on public.care_voucher_emails(available_at) where status in ('pending', 'sending');

alter table public.care_vouchers enable row level security;
alter table public.care_voucher_emails enable row level security;
revoke all on public.care_vouchers, public.care_voucher_emails from public, anon, authenticated, service_role;

-- An order that has not been paid yet. Unpaid orders hold names and emails, so they are dropped after a week:
-- longer than Stripe keeps a checkout open (a day) and retries a missed webhook (three days).
create function public.care_voucher_create(p_code text, p_token text, p_order jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid;
begin
  delete from public.care_vouchers where status = 'awaiting_payment' and created_at < clock_timestamp() - interval '7 days';
  if (select count(*) from public.care_vouchers where created_at > clock_timestamp() - interval '1 hour'
        and status = 'awaiting_payment' and buyer_email = p_order->>'buyer_email') >= 10
    or (select count(*) from public.care_vouchers where created_at > clock_timestamp() - interval '1 hour' and status = 'awaiting_payment') >= 200 then
    raise exception 'RATE_LIMITED' using errcode = 'P0001';
  end if;
  insert into public.care_vouchers(code, view_token, amount_cents, recipient_name, buyer_name, buyer_email, recipient_email, message)
    values (p_code, p_token, (p_order->>'amount_cents')::integer, p_order->>'recipient_name', p_order->>'buyer_name',
      p_order->>'buyer_email', p_order->>'recipient_email', p_order->>'message')
    returning id into new_id;
  return new_id;
end;
$$;

-- Stripe reports the order paid: the voucher starts working. Once only for each voucher. Returns
-- 'paid', or 'duplicate', 'mismatch' or 'unknown' when Skycar must refund that Stripe payment.
-- The voucher works to the end of the same date three years on, in Adelaide: Australian law asks for at
-- least three years after the day it was bought.
create function public.care_voucher_mark_paid(p_voucher uuid, p_session text, p_payment_intent text, p_amount_cents integer, p_currency text, p_send_emails boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare
  voucher public.care_vouchers;
  credit uuid;
begin
  select * into voucher from public.care_vouchers where id = p_voucher for update;
  if not found then return 'unknown'; end if;
  if voucher.status <> 'awaiting_payment' then
    return case when voucher.stripe_checkout_session_id = p_session then 'paid' else 'duplicate' end;
  end if;
  if p_amount_cents is distinct from voucher.amount_cents or upper(p_currency) is distinct from 'AUD' then return 'mismatch'; end if;
  insert into public.care_credits(kind, amount_cents, expires_at)
    values ('voucher', voucher.amount_cents,
      ((((clock_timestamp() at time zone 'Australia/Adelaide')::date + 1 + interval '3 years')::timestamp) at time zone 'Australia/Adelaide'))
    returning id into credit;
  update public.care_vouchers set status = 'paid', credit_id = credit, stripe_checkout_session_id = p_session,
    stripe_payment_intent_id = p_payment_intent, paid_at = clock_timestamp(), updated_at = clock_timestamp()
    where id = p_voucher;
  if p_send_emails then
    insert into public.care_voucher_emails(voucher_id, kind)
      select p_voucher, k from unnest(array['buyer', 'recipient']) k where k = 'buyer' or voucher.recipient_email is not null;
  end if;
  return 'paid';
end;
$$;

create function public.care_voucher_json(p_voucher public.care_vouchers)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('status', p_voucher.status, 'code', p_voucher.code, 'amount_cents', p_voucher.amount_cents,
    'balance_cents', public.care_credit_available(c.id, null), 'expires_at', c.expires_at,
    'recipient_name', p_voucher.recipient_name, 'buyer_name', p_voucher.buyer_name, 'message', p_voucher.message)
  from public.care_credits c where c.id = p_voucher.credit_id
$$;

-- The voucher page, for whoever holds its private link.
create function public.care_voucher_view(p_token text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.care_voucher_json(v) from public.care_vouchers v where v.view_token = p_token and v.status <> 'awaiting_payment'
$$;

-- The private link for the person coming back from paying. Stripe's session id is the proof.
create function public.care_voucher_token(p_session text)
returns text language sql stable security definer set search_path = '' as $$
  select v.view_token from public.care_vouchers v where v.stripe_checkout_session_id = p_session and v.status <> 'awaiting_payment'
$$;

-- Put a voucher on a booking by its code.
create function public.care_voucher_apply(p_journey uuid, p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  voucher public.care_vouchers;
begin
  select * into voucher from public.care_vouchers where code = p_code and status <> 'awaiting_payment';
  if not found or voucher.status <> 'paid' then raise exception 'VOUCHER_NOT_FOUND' using errcode = 'P0001'; end if;
  if exists (select 1 from public.care_credits c where c.id = voucher.credit_id and c.expires_at <= clock_timestamp()) then
    raise exception 'VOUCHER_EXPIRED' using errcode = 'P0001';
  end if;
  if public.care_credit_available(voucher.credit_id, p_journey) <= 0 then raise exception 'VOUCHER_EMPTY' using errcode = 'P0001'; end if;
  perform public.care_credit_apply(p_journey, voucher.credit_id);
end;
$$;

create function public.care_voucher_remove(p_journey uuid, p_credit uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.care_vouchers where credit_id = p_credit) then raise exception 'VOUCHER_NOT_FOUND' using errcode = 'P0001'; end if;
  perform public.care_credit_remove(p_journey, p_credit);
end;
$$;

-- ---- Bookings a voucher pays for in full ------------------------------------------------------------------
-- As in 20261229100000, except that vouchers may cover the whole price, so the card pays nothing. Otherwise it
-- pays at least 50 cents, the smallest amount Stripe takes. A refunded voucher never comes off again.
create or replace function public.care_credit_plan(p_journey uuid, p_total integer)
returns table(credit_id uuid, kind text, amount_cents integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  item record;
  remaining integer := p_total;
  referral_used boolean := false;
begin
  for item in
    select c.id, c.kind, public.care_credit_available(c.id, p_journey) as available
    from public.care_credits c
    left join public.care_booking_credits b on b.credit_id = c.id and b.journey_id = p_journey
    left join public.care_requests r on r.id = p_journey
    where (b.journey_id is not null or (c.kind = 'referral_reward' and c.owner_user_id = r.customer_id))
      and b.status is distinct from 'returned'
      and c.min_total_cents <= p_total
      and (c.kind <> 'voucher' or c.voided_at is null)
      -- A checkout already opened with this credit can still be paid, so it keeps it.
      and ((b.status = 'reserved' and b.reserved_at > clock_timestamp() - public.care_credit_hold())
        or (c.voided_at is null and c.expires_at > clock_timestamp()))
    order by case c.kind when 'referral_friend' then 1 when 'referral_reward' then 2 else 3 end, c.expires_at, c.id
  loop
    exit when remaining <= 0;
    continue when item.available <= 0 or (item.kind <> 'voucher' and referral_used);
    continue when not public.care_credit_allowed(item.id, p_journey);
    amount_cents := case when item.kind = 'voucher' and item.available >= remaining then remaining else least(item.available, remaining - 50) end;
    continue when amount_cents <= 0;
    credit_id := item.id; kind := item.kind;
    remaining := remaining - amount_cents;
    referral_used := referral_used or item.kind <> 'voucher';
    return next;
  end loop;
end;
$$;

-- With nothing to pay by card there is no Stripe payment, and no Stripe refund.
alter table public.care_payments drop constraint care_payments_amount_cents_check;
alter table public.care_payments add constraint care_payments_amount_cents_check
  check (amount_cents between 0 and 100000000 and (amount_cents > 0 or credit_cents > 0));
alter table public.care_payments drop constraint care_payments_held_check;
alter table public.care_payments add constraint care_payments_held_check check (
  (status = 'awaiting_payment' and held_at is null and stripe_payment_intent_id is null)
  or (status <> 'awaiting_payment' and held_at is not null and (stripe_payment_intent_id is not null) = (amount_cents > 0)
    and (stripe_checkout_session_id is not null) = (amount_cents > 0))
);
alter table public.care_payments drop constraint care_payments_refund_check;
alter table public.care_payments add constraint care_payments_refund_check check (
  (status = 'refunded') = ((stripe_refund_id is not null or amount_cents = 0) and refunded_at is not null and refund_reason is not null)
  and (status in ('refunding', 'refunded') or (refund_reason is null and refunded_by is null and refunded_at is null))
);

-- Hold a booking its credit pays for in full. An earlier checkout is forgotten, so if its card payment still
-- arrives, care_payment_mark_held reports it as one to refund.
create function public.care_payment_hold_without_card(p_payment uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.care_payments set status = 'held', stripe_checkout_session_id = null, held_at = clock_timestamp(), updated_at = clock_timestamp()
    where id = p_payment and status = 'awaiting_payment' and amount_cents = 0;
  if not found and not exists (select 1 from public.care_payments where id = p_payment and status = 'held') then
    raise exception 'INVALID_TRANSITION' using errcode = 'P0001';
  end if;
end;
$$;

-- Staff refund a booking that had no card payment: the credit goes back, by the same trigger as any refund.
-- Returns null when there was a card payment, which care_refund_begin refunds through Stripe.
create function public.care_refund_without_card(p_journey uuid, p_actor uuid, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  payment public.care_payments;
begin
  perform 1 from public.care_journeys where id = p_journey for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  select * into payment from public.care_payments p where p.journey_id = p_journey for update;
  if not found or payment.amount_cents > 0 then return null; end if;
  if payment.status = 'refunded' then return 'refunded'; end if;
  if payment.status <> 'held' then raise exception 'INVALID_TRANSITION' using errcode = 'P0001'; end if;
  if p_reason is null or length(btrim(p_reason)) not between 10 and 500 then raise exception 'VALIDATION_FAILED' using errcode = 'P0001'; end if;
  if exists (select 1 from public.care_payouts o where o.payment_id = payment.id and o.status = 'transferred') then
    raise exception 'TECHNICIAN_PAID' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.care_payouts o where o.payment_id = payment.id and o.status = 'sending') then
    raise exception 'PAYOUT_IN_FLIGHT' using errcode = 'P0001';
  end if;
  update public.care_payments set status = 'refunded', refund_source = 'skycar', refund_attempt_id = gen_random_uuid(),
    refunded_by = p_actor, refund_reason = btrim(p_reason), refunded_at = clock_timestamp(), updated_at = clock_timestamp()
    where id = payment.id;
  return 'refunded';
end;
$$;

-- ---- Payouts larger than the card payment ------------------------------------------------------------------
-- A transfer drawn on a card charge can't be larger than the charge, so with a voucher the technician may be
-- paid from Skycar's Stripe balance instead. Stripe can refuse that while the balance is low, and repeats a
-- refusal for a day to the same idempotency key, so each certain "nothing was sent" moves on to a new key.
alter table public.care_payouts add column refusals integer not null default 0 check (refusals >= 0);
create function public.care_payout_count_refusal()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.refusals := old.refusals + 1;
  return new;
end;
$$;
create trigger care_payout_count_refusal before update of status on public.care_payouts
  for each row when (old.status = 'sending' and new.status = 'pending') execute function public.care_payout_count_refusal();

create function public.care_payout_funding(p_payout uuid)
returns table(card_cents integer, refusals integer) language sql stable security definer set search_path = '' as $$
  select p.amount_cents, o.refusals from public.care_payouts o join public.care_payments p on p.id = o.payment_id where o.id = p_payout
$$;

-- ---- Emails ------------------------------------------------------------------------------------------------
create function public.care_claim_voucher_emails(p_limit integer)
returns setof jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'VALIDATION_FAILED' using errcode = 'P0001'; end if;
  update public.care_voucher_emails e set status = 'skipped', claimed_at = null
    from public.care_vouchers v where v.id = e.voucher_id and v.status <> 'paid' and e.status = 'pending';
  return query
  with due as (
    select e.id from public.care_voucher_emails e
    where (e.status = 'pending' and e.available_at <= clock_timestamp())
       or (e.status = 'sending' and e.claimed_at < clock_timestamp() - interval '10 minutes')
    order by e.available_at, e.id limit p_limit for update skip locked
  ), claimed as (
    update public.care_voucher_emails e set status = 'sending', claimed_at = clock_timestamp(), attempts = least(e.attempts + 1, 20)
    from due where e.id = due.id returning e.id, e.kind, e.voucher_id
  )
  select jsonb_build_object('email_id', k.id, 'kind', k.kind, 'to', case k.kind when 'buyer' then v.buyer_email else v.recipient_email end,
    'code', v.code, 'view_token', v.view_token, 'amount_cents', v.amount_cents, 'expires_at', c.expires_at,
    'recipient_name', v.recipient_name, 'buyer_name', v.buyer_name, 'recipient_email', v.recipient_email, 'message', v.message)
  from claimed k join public.care_vouchers v on v.id = k.voucher_id join public.care_credits c on c.id = v.credit_id;
end;
$$;

create function public.care_finish_voucher_email(p_id uuid, p_outcome text, p_error text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  tries integer;
  final_status text;
begin
  if p_outcome is null or p_outcome not in ('sent', 'retry', 'failed', 'skipped') then raise exception 'VALIDATION_FAILED' using errcode = 'P0001'; end if;
  select attempts into tries from public.care_voucher_emails where id = p_id and status = 'sending' for update;
  if not found then raise exception 'INVALID_TRANSITION' using errcode = 'P0001'; end if;
  final_status := case when p_outcome = 'retry' then case when tries >= 5 then 'failed' else 'pending' end else p_outcome end;
  update public.care_voucher_emails set status = final_status, claimed_at = null, last_error = case when final_status = 'sent' then null else p_error end,
    -- Back off 1, 4, 9, 16 minutes.
    available_at = case when final_status = 'pending' then clock_timestamp() + make_interval(mins => tries * tries) else available_at end
    where id = p_id;
  return final_status;
end;
$$;

-- ---- Staff -------------------------------------------------------------------------------------------------
-- Never spent, or given back since, and not set aside by an open checkout.
create function public.care_voucher_unused(p_credit uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.care_credit_available(c.id, null) = c.amount_cents from public.care_credits c where c.id = p_credit
$$;

create function public.care_list_vouchers(p_actor uuid, p_search text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  term text := lower(btrim(coalesce(p_search, '')));
  code_term text := regexp_replace(regexp_replace(upper(coalesce(p_search, '')), '[^0-9A-Z]', '', 'g'), '^SKY', '');
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then raise exception 'FORBIDDEN' using errcode = 'P0001'; end if;
  return coalesce((select jsonb_agg(item order by paid_at desc) from (
    select v.paid_at, public.care_voucher_json(v) || jsonb_build_object('id', v.id, 'view_token', v.view_token, 'buyer_email', v.buyer_email,
      'recipient_email', v.recipient_email, 'paid_at', v.paid_at,
      'refundable', v.status = 'refunding' or (v.status = 'paid' and public.care_voucher_unused(v.credit_id)),
      'emails', (select case when bool_or(e.status = 'failed') then 'failed' when bool_and(e.status = 'sent') then 'sent' else 'waiting' end
        from public.care_voucher_emails e where e.voucher_id = v.id)) as item
    from public.care_vouchers v
    where v.status <> 'awaiting_payment' and (term = '' or strpos(lower(v.buyer_email), term) > 0 or strpos(lower(coalesce(v.recipient_email, '')), term) > 0
      or strpos(lower(v.buyer_name), term) > 0 or strpos(lower(v.recipient_name), term) > 0 or v.code = code_term)
    order by v.paid_at desc limit 100) listed), '[]'::jsonb);
end;
$$;

-- Start refunding an unused voucher, or carry on with a refund already started. It stops working straight away.
create function public.care_voucher_refund_begin(p_voucher uuid, p_actor uuid, p_reason text)
returns table(payment_intent text, status text) language plpgsql security definer set search_path = '' as $$
declare
  voucher public.care_vouchers;
begin
  if p_actor is null or not exists (select 1 from public.user_roles r where r.user_id = p_actor and r.role = 'admin') then raise exception 'FORBIDDEN' using errcode = 'P0001'; end if;
  select * into voucher from public.care_vouchers v where v.id = p_voucher and v.status <> 'awaiting_payment' for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if voucher.status = 'paid' then
    if p_reason is null or length(btrim(p_reason)) not between 10 and 500 then raise exception 'VALIDATION_FAILED' using errcode = 'P0001'; end if;
    -- Checkouts take this lock before setting credit aside, so the voucher can't be spent at the same moment.
    perform pg_advisory_xact_lock(hashtextextended('care_credits', 0));
    if not public.care_voucher_unused(voucher.credit_id) then raise exception 'VOUCHER_USED' using errcode = 'P0001'; end if;
    update public.care_credits c set voided_at = clock_timestamp() where c.id = voucher.credit_id;
    update public.care_vouchers v set status = 'refunding', refunded_by = p_actor, refund_reason = btrim(p_reason), updated_at = clock_timestamp() where v.id = p_voucher;
    insert into public.audit_events(actor_user_id, action, resource_type, resource_id) values (p_actor, 'care.voucher_refund', 'care_voucher', p_voucher::text);
  end if;
  return query select v.stripe_payment_intent_id, v.status from public.care_vouchers v where v.id = p_voucher;
end;
$$;

-- Settle a voucher against Stripe's refund list (staff refunds and webhooks, including refunds made in the
-- Stripe dashboard). Any refund, even part of the price, stops the voucher. It only starts working again when
-- no refund went through: p_not_created is Stripe's refusal, p_failed a refund that failed.
create function public.care_voucher_refund_sync(p_payment_intent text, p_succeeded integer, p_pending integer, p_failed boolean, p_not_created boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare
  voucher public.care_vouchers;
  next_status text;
begin
  if p_succeeded is null or p_pending is null or p_succeeded < 0 or p_pending < 0 then raise exception 'VALIDATION_FAILED' using errcode = 'P0001'; end if;
  select * into voucher from public.care_vouchers where stripe_payment_intent_id = p_payment_intent for update;
  if not found then return 'unknown'; end if;
  next_status := case when p_pending > 0 then 'refunding' when p_succeeded > 0 then 'refunded'
    when p_failed or p_not_created then 'paid' else voucher.status end;
  if next_status = 'refunded' and voucher.status = 'refunded' and voucher.refunded_cents = p_succeeded then return 'refunded'; end if;
  update public.care_vouchers set status = next_status, refunded_cents = case when next_status = 'refunded' then p_succeeded end,
    refunded_by = case when next_status = 'paid' then null else refunded_by end,
    refund_reason = case when next_status = 'paid' then null else coalesce(refund_reason, 'Refunded directly in the Stripe dashboard') end,
    updated_at = clock_timestamp() where id = voucher.id;
  update public.care_credits set voided_at = case when next_status = 'paid' then null else coalesce(voided_at, clock_timestamp()) end where id = voucher.credit_id;
  return next_status;
end;
$$;

do $$
declare fn text;
begin
  foreach fn in array array[
    'public.care_voucher_create(text,text,jsonb)', 'public.care_voucher_mark_paid(uuid,text,text,integer,text,boolean)',
    'public.care_voucher_view(text)', 'public.care_voucher_token(text)', 'public.care_voucher_apply(uuid,text)',
    'public.care_voucher_remove(uuid,uuid)', 'public.care_payment_hold_without_card(uuid)',
    'public.care_refund_without_card(uuid,uuid,text)', 'public.care_payout_funding(uuid)',
    'public.care_claim_voucher_emails(integer)', 'public.care_finish_voucher_email(uuid,text,text)',
    'public.care_list_vouchers(uuid,text)', 'public.care_voucher_refund_begin(uuid,uuid,text)',
    'public.care_voucher_refund_sync(text,integer,integer,boolean,boolean)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
revoke all on function public.care_voucher_json(public.care_vouchers), public.care_voucher_unused(uuid),
  public.care_payout_count_refusal(), public.care_credit_plan(uuid,integer) from public, anon, authenticated, service_role;

commit;
