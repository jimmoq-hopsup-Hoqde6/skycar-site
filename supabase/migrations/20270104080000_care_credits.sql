begin;

-- Credit that takes money off what a customer pays by card: referral rewards now, gift vouchers later
-- (docs/CREDITS.md). Skycar covers it. The quote, the technician's price and the payout never change.
--
--   job total (the quote) = care_payments.amount_cents (paid by card) + care_payments.credit_cents
--
-- amount_cents keeps its meaning, so checkout, refunds and Stripe checks still compare card money with card money.
-- Only the trusted server can use any of this. With no credits saved, payments work exactly as before.

create table public.care_credits (
  id uuid primary key default gen_random_uuid(),
  -- referral_friend: a new customer's discount on one booking. referral_reward: earned by the person who referred them.
  -- voucher: money already paid to Skycar.
  kind text not null check (kind in ('referral_friend', 'referral_reward', 'voucher')),
  -- Whose bookings use it by themselves. Null when it is only used where someone adds it.
  owner_user_id uuid references auth.users(id),
  amount_cents integer not null check (amount_cents between 1 and 100000000),
  -- The smallest job total it can be used on.
  min_total_cents integer not null default 0 check (min_total_cents >= 0),
  expires_at timestamptz not null,
  voided_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check (kind <> 'referral_reward' or owner_user_id is not null)
);
create index care_credits_owner on public.care_credits(owner_user_id) where owner_user_id is not null;

-- One row per booking and credit.
--   added     someone put it on the booking; nothing is set aside yet
--   reserved  set aside by the open checkout
--   used      the payment went through
--   returned  given back after a full refund
create table public.care_booking_credits (
  journey_id uuid not null references public.care_journeys(id) on delete restrict,
  credit_id uuid not null references public.care_credits(id) on delete restrict,
  status text not null default 'added' check (status in ('added', 'reserved', 'used', 'returned')),
  amount_cents integer check (amount_cents > 0),
  reserved_at timestamptz,
  added_at timestamptz not null default clock_timestamp(),
  primary key (journey_id, credit_id),
  check ((status = 'added') = (amount_cents is null)),
  check ((status = 'added') = (reserved_at is null))
);
create index care_booking_credits_credit on public.care_booking_credits(credit_id);

alter table public.care_credits enable row level security;
alter table public.care_booking_credits enable row level security;
revoke all on public.care_credits, public.care_booking_credits from public, anon, authenticated, service_role;

alter table public.care_payments add column credit_cents integer not null default 0 check (credit_cents >= 0);

-- A Stripe checkout can be paid for up to 24 hours. An abandoned one stops holding its credit an hour later.
create function public.care_credit_hold() returns interval
language sql immutable security invoker set search_path = '' as $$ select interval '25 hours' $$;

-- What is left on a credit for this booking: its value, less what other bookings used or have set aside.
create function public.care_credit_available(p_credit uuid, p_journey uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select greatest(c.amount_cents - coalesce((
    select sum(b.amount_cents) from public.care_booking_credits b
    where b.credit_id = c.id and b.journey_id is distinct from p_journey
      and (b.status = 'used' or (b.status = 'reserved' and b.reserved_at > clock_timestamp() - public.care_credit_hold()))
  ), 0), 0)::integer
  from public.care_credits c where c.id = p_credit
$$;

-- Extra rules for one kind of credit on one booking. The next migration replaces this for referrals.
create function public.care_credit_allowed(p_credit uuid, p_journey uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select true $$;

-- What comes off a booking, in order: one referral credit at most, then vouchers. The card always pays at least
-- 50 cents, the smallest amount Stripe takes.
create function public.care_credit_plan(p_journey uuid, p_total integer)
returns table(credit_id uuid, kind text, amount_cents integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  item record;
  remaining integer := p_total - 50;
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
      -- A checkout already opened with this credit can still be paid, so it keeps it.
      and ((b.status = 'reserved' and b.reserved_at > clock_timestamp() - public.care_credit_hold())
        or (c.voided_at is null and c.expires_at > clock_timestamp()))
    order by case c.kind when 'referral_friend' then 1 when 'referral_reward' then 2 else 3 end, c.expires_at, c.id
  loop
    exit when remaining <= 0;
    continue when item.available <= 0 or (item.kind <> 'voucher' and referral_used);
    continue when not public.care_credit_allowed(item.id, p_journey);
    credit_id := item.id; kind := item.kind; amount_cents := least(item.available, remaining);
    remaining := remaining - amount_cents;
    referral_used := referral_used or item.kind <> 'voucher';
    return next;
  end loop;
end;
$$;

-- Lock a booking whose credit can still change: not paid, refunded, finished or cancelled.
create function public.care_credit_lock_booking(p_journey uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  journey_state text;
begin
  select state into journey_state from public.care_journeys where id = p_journey for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if journey_state not in ('review', 'quotes_ready', 'booking_requested', 'scheduled')
    or exists (select 1 from public.care_payments p where p.journey_id = p_journey and p.status <> 'awaiting_payment') then
    raise exception 'INVALID_TRANSITION' using errcode = 'P0001';
  end if;
end;
$$;

-- Put a credit on a booking. The caller has already checked that this customer may use it.
create function public.care_credit_apply(p_journey uuid, p_credit uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.care_credit_lock_booking(p_journey);
  if not exists (select 1 from public.care_credits c where c.id = p_credit and c.voided_at is null and c.expires_at > clock_timestamp())
    or public.care_credit_available(p_credit, p_journey) <= 0 then
    raise exception 'CREDIT_UNAVAILABLE' using errcode = 'P0001';
  end if;
  insert into public.care_booking_credits(journey_id, credit_id) values (p_journey, p_credit) on conflict do nothing;
end;
$$;

create function public.care_credit_remove(p_journey uuid, p_credit uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  reserved integer;
begin
  perform public.care_credit_lock_booking(p_journey);
  delete from public.care_booking_credits where journey_id = p_journey and credit_id = p_credit returning amount_cents into reserved;
  -- An open checkout still asks for the lower price. If it is paid now, care_payment_mark_held refuses its amount.
  if reserved is not null then
    update public.care_payments set amount_cents = amount_cents + reserved, credit_cents = credit_cents - reserved, updated_at = clock_timestamp()
      where journey_id = p_journey and status = 'awaiting_payment';
  end if;
end;
$$;

-- Start (or resume) payment, now taking credit off first. Otherwise as in 20261213090000.
create or replace function public.care_payment_start(p_journey uuid)
returns table(payment_id uuid, status text, amount_cents integer, currency text, previous_checkout_session_id text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  journey public.care_journeys;
  total integer;
  credit integer;
  credit_ids uuid[];
  credit_amounts integer[];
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

  -- Checkouts that could share a credit take turns, so it can't be set aside twice.
  if exists (select 1 from public.care_credit_plan(p_journey, total)) then
    perform pg_advisory_xact_lock(hashtextextended('care_credits', 0));
  end if;
  select array_agg(p.credit_id), array_agg(p.amount_cents), coalesce(sum(p.amount_cents), 0)
    into credit_ids, credit_amounts, credit from public.care_credit_plan(p_journey, total) p;
  update public.care_booking_credits b set status = 'added', amount_cents = null, reserved_at = null
    where b.journey_id = p_journey and b.status = 'reserved';
  insert into public.care_booking_credits as b (journey_id, credit_id, status, amount_cents, reserved_at)
    select p_journey, c.id, 'reserved', c.cents, clock_timestamp() from unnest(credit_ids, credit_amounts) c(id, cents)
    on conflict (journey_id, credit_id) do update
      set status = 'reserved', amount_cents = excluded.amount_cents, reserved_at = excluded.reserved_at;

  if payment.id is null then
    insert into public.care_payments(journey_id, quote_id, amount_cents, credit_cents)
      values (p_journey, journey.selected_quote_id, total - credit, credit) returning * into payment;
  elsif payment.quote_id <> journey.selected_quote_id or payment.amount_cents <> total - credit or payment.credit_cents <> credit then
    -- The booked quote or the credit changed before payment. The earlier checkout is still returned, so the server
    -- closes it; if it was paid anyway, care_payment_mark_held refuses its amount.
    update public.care_payments set quote_id = journey.selected_quote_id, amount_cents = total - credit, credit_cents = credit,
      updated_at = clock_timestamp()
      where id = payment.id returning * into payment;
  end if;
  return query select payment.id, payment.status, payment.amount_cents, payment.currency, payment.stripe_checkout_session_id;
end;
$$;

-- Paid: the credit set aside is spent. Fully refunded: it is given back once, with at least 90 days left to use it.
create function public.care_credit_follow_payment() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'held' then
    update public.care_booking_credits set status = 'used' where journey_id = new.journey_id and status = 'reserved';
  else
    with returned as (
      update public.care_booking_credits set status = 'returned' where journey_id = new.journey_id and status = 'used' returning credit_id
    )
    update public.care_credits c set expires_at = greatest(c.expires_at, clock_timestamp() + interval '90 days')
      from returned where c.id = returned.credit_id;
  end if;
  return null;
end;
$$;
create trigger care_credit_follow_payment after update of status on public.care_payments
  for each row when (new.status in ('held', 'refunded') and old.status is distinct from new.status)
  execute function public.care_credit_follow_payment();

-- What the customer sees: the job total, what comes off and what the card pays. Null until a quote is chosen.
create function public.care_credit_summary(p_journey uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  payment public.care_payments;
  total integer;
  credits jsonb;
begin
  select * into payment from public.care_payments p where p.journey_id = p_journey;
  if payment.status in ('held', 'refunding', 'refunded') then
    total := payment.amount_cents + payment.credit_cents;
    select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'amount_cents', b.amount_cents) order by c.kind, c.id) into credits
      from public.care_booking_credits b join public.care_credits c on c.id = b.credit_id
      where b.journey_id = p_journey and b.status in ('used', 'returned');
  else
    select q.total_price_cents into total from public.care_journeys j
      join public.care_reviewed_quotes q on q.id = j.selected_quote_id and q.journey_id = j.id where j.id = p_journey;
    if total is null then return null; end if;
    select jsonb_agg(jsonb_build_object('id', p.credit_id, 'kind', p.kind, 'amount_cents', p.amount_cents)) into credits
      from public.care_credit_plan(p_journey, total) p;
  end if;
  return jsonb_build_object('total_cents', total, 'credits', coalesce(credits, '[]'::jsonb),
    'card_cents', total - coalesce((select sum((c ->> 'amount_cents')::integer) from jsonb_array_elements(credits) c), 0));
end;
$$;

-- The quoting AI learns what a job was worth, so credit counts as part of the price. Otherwise as in 20261225090000.
create or replace function public.care_quoting_lessons(p_after text, p_limit integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  with jobs as (
    select left(encode(sha256(convert_to('skycar-lesson:' || j.id::text, 'UTF8')), 'hex'), 32) as lesson_id, j.*
    from public.care_journeys j
    left join public.care_requests r on r.id = j.account_request_id
    left join public.care_guest_requests g on g.id = j.guest_request_id
    where coalesce(r.service, g.payload ->> 'service') = 'repair'
      and (exists (select 1 from public.care_request_estimates e where e.request_id = j.id)
        or exists (select 1 from public.care_reviewed_quotes q where q.journey_id = j.id))
  ), page as (
    select * from jobs where p_after is null or lesson_id > p_after
    order by lesson_id limit least(greatest(coalesce(p_limit, 100), 1), 200)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'lesson_id', page.lesson_id,
    'month', to_char(page.created_at at time zone 'Australia/Adelaide', 'YYYY-MM'),
    'areas', coalesce((select jsonb_agg(jsonb_build_object('panel', a -> 'panel', 'parts', a -> 'parts', 'damage', a -> 'damage', 'photos', a -> 'photos') order by n)
      from jsonb_array_elements(saved.areas) with ordinality as t(a, n)), '[]'),
    'estimate', case when saved.estimate is not null then jsonb_build_object(
      'source', saved.estimate -> 'source', 'status', saved.estimate -> 'status', 'pricing_version', saved.estimate -> 'pricing_version',
      'low_cents', saved.estimate -> 'low_cents', 'high_cents', saved.estimate -> 'high_cents') end,
    'quotes', coalesce((select jsonb_agg(jsonb_build_object(
        'price_cents', q.technician_price_cents, 'answer', d.decision, 'reason', d.reason_code,
        'picked', q.id is not distinct from page.selected_quote_id,
        -- The same technician sent a newer price for this job.
        'replaced', exists (select 1 from public.care_reviewed_quotes later where later.journey_id = q.journey_id
          and later.expert_id = q.expert_id and (later.created_at, later.id) > (q.created_at, q.id)))
        order by q.technician_price_cents, q.id)
      from public.care_reviewed_quotes q left join public.care_quote_estimate_decisions d on d.quote_id = q.id
      where q.journey_id = page.id and q.technician_price_cents is not null), '[]'),
    'onsite', case when onsite.journey_id is not null then jsonb_build_object('price_cents', onsite.price_cents, 'reason', onsite.reason_code) end,
    'outcome', case when paid.status = 'refunded' then 'refunded' when page.state in ('completed', 'cancelled') then page.state
      when page.selected_quote_id is not null then 'booked' else 'open' end,
    'customer_confirmed', page.completion_review_state is not distinct from 'confirmed',
    -- What the job cost in the end, including GST and Skycar's fee, however much of it was paid with credit.
    'customer_paid_cents', case when paid.status = 'refunded' then 0
      when paid.status in ('held', 'refunding') then paid.amount_cents + paid.credit_cents - coalesce(paid.partial_refunded_cents, 0) end
  ) order by page.lesson_id), '[]')
  from page
  left join public.care_request_estimates saved on saved.request_id = page.id
  left join public.care_onsite_prices onsite on onsite.journey_id = page.id
  left join public.care_payments paid on paid.journey_id = page.id
$$;

do $$
declare fn text;
begin
  foreach fn in array array[
    'public.care_credit_hold()', 'public.care_credit_available(uuid,uuid)', 'public.care_credit_allowed(uuid,uuid)',
    'public.care_credit_plan(uuid,integer)', 'public.care_credit_lock_booking(uuid)', 'public.care_credit_apply(uuid,uuid)',
    'public.care_credit_remove(uuid,uuid)', 'public.care_credit_follow_payment()', 'public.care_credit_summary(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
  end loop;
end;
$$;
grant execute on function public.care_credit_available(uuid, uuid) to service_role;
grant execute on function public.care_credit_apply(uuid, uuid) to service_role;
grant execute on function public.care_credit_remove(uuid, uuid) to service_role;
grant execute on function public.care_credit_summary(uuid) to service_role;

commit;
