-- D-011: Care job pricing. Technicians (and operations, on their behalf) enter the technician's price
-- before GST. Skycar adds a 15% service fee and GST (10%) on the whole supply; the customer sees one
-- total. This mirrors src/domain/care/pricing.mjs exactly (integer cents, each step rounds half up).
--
-- The quote commands keep writing the entered amount into total_price_cents. A BEFORE INSERT trigger
-- moves it to technician_price_cents and replaces total_price_cents with the customer total, so the
-- existing command functions, idempotency records and availability rules stay unchanged. Quotes created
-- before this migration keep a null breakdown and their original total.

alter table public.care_reviewed_quotes
  add column technician_price_cents integer,
  add column service_fee_cents integer,
  add column gst_cents integer;

create function public.care_job_price(
  p_technician_price_cents integer,
  out service_fee_cents integer,
  out gst_cents integer,
  out total_cents integer
)
language sql
immutable
strict
set search_path = ''
as $$
  select fee, gst, p_technician_price_cents + fee + gst
  from (select ((p_technician_price_cents::bigint * 15 + 50) / 100)::integer as fee) f,
  lateral (select (((p_technician_price_cents + fee)::bigint * 10 + 50) / 100)::integer as gst) g
$$;

alter table public.care_reviewed_quotes add constraint care_reviewed_quotes_d011_pricing check (
  (technician_price_cents is null and service_fee_cents is null and gst_cents is null)
  or (
    technician_price_cents between 1 and 79000000
    and service_fee_cents = ((technician_price_cents::bigint * 15 + 50) / 100)
    and gst_cents = (((technician_price_cents + service_fee_cents)::bigint * 10 + 50) / 100)
    and total_price_cents = technician_price_cents + service_fee_cents + gst_cents
  )
);

-- Security definer: quote commands run as service_role, which has no direct access to care_job_price.
create function public.care_reviewed_quote_apply_pricing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  price record;
begin
  -- The breakdown is always derived here; callers may only supply the technician's price.
  if new.technician_price_cents is not null or new.service_fee_cents is not null or new.gst_cents is not null
    or new.total_price_cents is null or new.total_price_cents not between 1 and 79000000 then
    raise exception 'VALIDATION_FAILED' using errcode = 'P0001';
  end if;
  select * into price from public.care_job_price(new.total_price_cents);
  new.technician_price_cents := new.total_price_cents;
  new.service_fee_cents := price.service_fee_cents;
  new.gst_cents := price.gst_cents;
  new.total_price_cents := price.total_cents;
  return new;
end;
$$;

create function public.care_reviewed_quote_lock_pricing()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.total_price_cents, new.technician_price_cents, new.service_fee_cents, new.gst_cents)
    is distinct from (old.total_price_cents, old.technician_price_cents, old.service_fee_cents, old.gst_cents) then
    raise exception 'INVALID_TRANSITION' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger care_reviewed_quote_apply_pricing
  before insert on public.care_reviewed_quotes
  for each row execute function public.care_reviewed_quote_apply_pricing();

create trigger care_reviewed_quote_lock_pricing
  before update on public.care_reviewed_quotes
  for each row execute function public.care_reviewed_quote_lock_pricing();

revoke all on function public.care_job_price(integer) from public, anon, authenticated, service_role;
revoke all on function public.care_reviewed_quote_apply_pricing() from public, anon, authenticated, service_role;
revoke all on function public.care_reviewed_quote_lock_pricing() from public, anon, authenticated, service_role;
