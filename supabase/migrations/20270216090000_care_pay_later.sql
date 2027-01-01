begin;

-- Bigger jobs paid over time with Zip (D-049, docs/PAY_LATER.md). The payment itself stays in care_payments, so holding,
-- payouts, refunds and the dashboard's totals work as before. This only remembers which ones were pay-later and what they cost.
-- This script only adds: no existing function, trigger, table or check is changed.
create table public.care_pay_later (
  payment_id uuid primary key references public.care_payments(id) on delete restrict,
  journey_id uuid not null unique references public.care_journeys(id) on delete restrict,
  method text not null check (method in ('afterpay_clearpay', 'klarna', 'zip')),
  -- What Stripe took for it. Null until Stripe has worked it out.
  fee_cents integer check (fee_cents >= 0),
  recorded_at timestamptz not null default clock_timestamp()
);
alter table public.care_pay_later enable row level security;
revoke all on public.care_pay_later from public, anon, authenticated, service_role;
grant select on public.care_pay_later to service_role;

-- Safe to repeat: Stripe can report the same payment more than once. Extra work and unpaid bookings are ignored.
create function public.care_pay_later_record(p_payment uuid, p_method text, p_fee_cents integer) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.care_pay_later as l (payment_id, journey_id, method, fee_cents)
    select p.id, p.journey_id, p_method, p_fee_cents from public.care_payments p where p.id = p_payment and p.held_at is not null
    on conflict (payment_id) do update set fee_cents = coalesce(excluded.fee_cents, l.fee_cents);
  return found;
end $$;

-- For the staff dashboard, over the same periods as care_owner_dashboard. These payments are already in its totals.
create function public.care_pay_later_figures(p_actor uuid, p_period text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  today timestamp := date_trunc('day', clock_timestamp() at time zone 'Australia/Adelaide');
  this_month timestamp := date_trunc('month', today);
  first_day timestamp;
  end_day timestamp := today + interval '1 day';
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  case p_period
    when 'week' then first_day := today - interval '6 days';
    when 'month' then first_day := this_month;
    when 'last_month' then first_day := this_month - interval '1 month'; end_day := this_month;
    when 'all' then first_day := timestamp '2000-01-01';
    else raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
  end case;
  return (select jsonb_build_object('pay_later_cents', coalesce(sum(p.amount_cents), 0), 'pay_later_payments', count(*),
      'pay_later_fees_cents', coalesce(sum(l.fee_cents), 0), 'pay_later_fees_missing', count(*) filter (where l.fee_cents is null))
    from public.care_pay_later l join public.care_payments p on p.id = l.payment_id
    where p.held_at >= first_day at time zone 'Australia/Adelaide' and p.held_at < end_day at time zone 'Australia/Adelaide');
end $$;

-- An invoice says how the job was paid. Its text can't change afterwards, so this is added as it is issued.
create function public.care_invoice_paid_later() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.care_pay_later l where l.journey_id = new.journey_id and l.method = 'zip') then
    new.document := new.document || jsonb_build_object('paid_with', 'zip');
  end if;
  return new;
end $$;
create trigger care_invoice_paid_later before insert on public.care_invoices
  for each row when (new.kind = 'invoice') execute function public.care_invoice_paid_later();

revoke all on function public.care_pay_later_record(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.care_pay_later_figures(uuid, text) from public, anon, authenticated;
revoke all on function public.care_invoice_paid_later() from public, anon, authenticated, service_role;
grant execute on function public.care_pay_later_record(uuid, text, integer) to service_role;
grant execute on function public.care_pay_later_figures(uuid, text) to service_role;

commit;
