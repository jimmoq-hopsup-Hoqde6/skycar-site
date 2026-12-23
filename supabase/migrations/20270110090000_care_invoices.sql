begin;

-- Invoices (docs/INVOICES.md). One is issued for each paid job once the work is completed, and an adjustment note for
-- each refund after that. The server passes in Skycar's name, ABN and GST status from its settings, and calls nothing
-- here until they are set.
--
-- A document is a saved copy: later changes to the booking never alter an invoice that was already sent.

create table public.care_invoices (
  id uuid primary key default gen_random_uuid(),
  number integer not null unique check (number > 1000),
  journey_id uuid not null references public.care_journeys(id) on delete restrict,
  kind text not null check (kind in ('invoice', 'adjustment')),
  -- What an adjustment refunds: 'booking', or the id of the extra work.
  refund_of text,
  issued_at timestamptz not null default clock_timestamp(),
  document jsonb not null,
  -- Whose Garage it is in. A guest's invoice has nobody until they save it.
  owner_user_id uuid references auth.users(id) on delete set null,
  vehicle_id uuid references public.vehicles(id) on delete set null,
  email_status text not null default 'pending' check (email_status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  email_attempts integer not null default 0,
  email_due_at timestamptz not null default clock_timestamp(),
  email_error text check (email_error ~ '^[A-Z0-9_]{1,64}$'),
  check ((kind = 'adjustment') = (refund_of is not null))
);
create unique index care_invoices_one_per_job on public.care_invoices(journey_id) where kind = 'invoice';
create unique index care_invoices_one_per_refund on public.care_invoices(journey_id, refund_of) where kind = 'adjustment';
create index care_invoices_owner on public.care_invoices(owner_user_id, number desc) where owner_user_id is not null;
create index care_invoices_email_due on public.care_invoices(email_due_at) where email_status in ('pending', 'sending');
alter table public.care_invoices enable row level security;
revoke all on public.care_invoices from public, anon, authenticated, service_role;
grant select on public.care_invoices to service_role;

create function public.care_invoice_lock() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.id, new.number, new.journey_id, new.kind, new.refund_of, new.issued_at, new.document)
    is distinct from (old.id, old.number, old.journey_id, old.kind, old.refund_of, old.issued_at, old.document) then
    raise exception 'INVALID_TRANSITION' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger care_invoice_lock before update on public.care_invoices
  for each row execute function public.care_invoice_lock();

-- Extra work the customer approved on the job (20270109). Read by name when called, so this works with or without it.
create function public.care_invoice_extras(p_journey uuid)
returns table(id uuid, description text, amount_cents integer, payment_status text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if to_regclass('public.care_extra_work') is null then return; end if;
  return query execute 'select x.id, x.description::text, x.total_price_cents::integer,
      case when x.payment_status = ''held'' and to_jsonb(x) ->> ''partial_refunded_cents'' is not null then ''partial'' else x.payment_status::text end
    from public.care_extra_work x where x.journey_id = $1 and x.status = ''approved'' order by x.paid_at, x.id' using p_journey;
end $$;

-- Credit used on the booking (20270104). A referral lowers the price; a gift voucher is a way of paying it.
create function public.care_invoice_credit(p_journey uuid, out discount_cents integer, out voucher_cents integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  discount_cents := 0; voucher_cents := 0;
  if to_regclass('public.care_booking_credits') is null then return; end if;
  execute 'select coalesce(sum(b.amount_cents) filter (where c.kind <> ''voucher''), 0)::integer,
      coalesce(sum(b.amount_cents) filter (where c.kind = ''voucher''), 0)::integer
    from public.care_booking_credits b join public.care_credits c on c.id = b.credit_id
    where b.journey_id = $1 and b.status = ''used''' into discount_cents, voucher_cents using p_journey;
end $$;

-- An approved dealer or fleet's name (20270103), so the business can claim the GST back.
create function public.care_invoice_business(p_user uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  business text;
begin
  if p_user is null or to_regclass('public.business_accounts') is null then return null; end if;
  execute 'select btrim(b.business_name) from public.business_accounts b where b.user_id = $1 and b.status = ''approved''' into business using p_user;
  return business;
end $$;

-- GST inside a GST-inclusive price: one eleventh, to the nearest cent.
create function public.care_gst_within(p_total_cents integer) returns integer
language sql immutable strict set search_path = '' as $$ select ((p_total_cents::bigint * 2 + 11) / 22)::integer $$;

create function public.care_issue_invoices(p_seller text, p_abn text, p_gst boolean, p_limit integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  job record;
  refund record;
  credit record;
  extras jsonb;
  extra_cents integer;
  total integer;
  adjusted integer;
  next_number integer;
  issued integer := 0;
begin
  if p_seller is null or length(btrim(p_seller)) not between 2 and 120 or p_abn is null or p_abn !~ '^\d{2} \d{3} \d{3} \d{3}$'
    or p_gst is null or p_limit is null or p_limit not between 1 and 200 then
    raise exception 'VALIDATION_FAILED' using errcode = 'P0001';
  end if;
  -- One at a time, so numbers run in order without gaps.
  perform pg_advisory_xact_lock(hashtextextended('care_invoices', 0));
  select coalesce(max(number), 1000) into next_number from public.care_invoices;

  for job in
    select j.id, j.customer_details, r.customer_id, r.vehicle_id, q.scope_summary,
      p.amount_cents, coalesce((to_jsonb(p) ->> 'credit_cents')::integer, 0) as credit_cents, p.held_at,
      coalesce(r.service, g.payload ->> 'service') as service,
      coalesce(nullif(btrim(concat_ws(' ', v.make, v.model, v.year)), ''), g.payload ->> 'vehicle') as vehicle,
      coalesce(public.care_invoice_business(r.customer_id), nullif(btrim(j.customer_details ->> 'name'), ''), g.payload ->> 'name') as buyer,
      (select max(e.occurred_at) from public.care_journey_events e where e.journey_id = j.id and e.type = 'work_completed') as completed_at
    from public.care_journeys j
    join public.care_payments p on p.journey_id = j.id
    join public.care_reviewed_quotes q on q.id = p.quote_id
    left join public.care_requests r on r.id = j.account_request_id
    left join public.vehicles v on v.id = r.vehicle_id
    left join public.care_guest_requests g on g.id = j.guest_request_id
    where j.state = 'completed' and p.status = 'held' and coalesce(p.partial_refunded_cents, 0) = 0
      and not exists (select 1 from public.care_invoices i where i.journey_id = j.id and i.kind = 'invoice')
      -- A refund still on its way decides whether that work is on the invoice. Staff handle a part refund by hand.
      and not exists (select 1 from public.care_invoice_extras(j.id) x where x.payment_status in ('refunding', 'partial'))
    order by j.updated_at, j.id limit p_limit
  loop
    select coalesce(jsonb_agg(jsonb_build_object('source', x.id::text, 'description', left(btrim(x.description), 300), 'amount_cents', x.amount_cents)), '[]'),
      coalesce(sum(x.amount_cents), 0)::integer
      into extras, extra_cents from public.care_invoice_extras(job.id) x where x.payment_status = 'held';
    select * into credit from public.care_invoice_credit(job.id);
    total := job.amount_cents + job.credit_cents - credit.discount_cents + extra_cents;
    next_number := next_number + 1;
    insert into public.care_invoices(number, journey_id, kind, owner_user_id, vehicle_id, document)
    values (next_number, job.id, 'invoice', job.customer_id, job.vehicle_id, jsonb_build_object(
      'seller', btrim(p_seller), 'abn', p_abn, 'gst', p_gst, 'buyer', job.buyer, 'vehicle', job.vehicle, 'service', job.service,
      'completed_at', coalesce(job.completed_at, job.held_at),
      'lines', jsonb_build_array(jsonb_build_object('source', 'booking', 'description', left(btrim(job.scope_summary), 300),
        'amount_cents', job.amount_cents + job.credit_cents)) || extras,
      'discount_cents', credit.discount_cents, 'total_cents', total,
      'gst_cents', case when p_gst then public.care_gst_within(total) end,
      'voucher_cents', credit.voucher_cents, 'card_cents', total - credit.voucher_cents));
    issued := issued + 1;
  end loop;

  for refund in
    select i.*, line ->> 'source' as source, line ->> 'description' as description,
      (line ->> 'amount_cents')::integer - case when line ->> 'source' = 'booking' then (i.document ->> 'discount_cents')::integer else 0 end as amount
    from public.care_invoices i cross join lateral jsonb_array_elements(i.document -> 'lines') line
    where i.kind = 'invoice'
      and not exists (select 1 from public.care_invoices a where a.journey_id = i.journey_id and a.kind = 'adjustment' and a.refund_of = line ->> 'source')
      and case when line ->> 'source' = 'booking'
        then exists (select 1 from public.care_payments p where p.journey_id = i.journey_id and p.status = 'refunded')
        else exists (select 1 from public.care_invoice_extras(i.journey_id) x where x.id::text = line ->> 'source' and x.payment_status = 'refunded') end
    order by i.number, source limit p_limit
  loop
    select coalesce(sum((a.document ->> 'total_cents')::integer), 0) into adjusted
      from public.care_invoices a where a.journey_id = refund.journey_id and a.kind = 'adjustment';
    total := (refund.document ->> 'total_cents')::integer - adjusted;
    next_number := next_number + 1;
    insert into public.care_invoices(number, journey_id, kind, refund_of, owner_user_id, vehicle_id, document)
    values (next_number, refund.journey_id, 'adjustment', refund.source, refund.owner_user_id, refund.vehicle_id,
      (refund.document - 'voucher_cents' - 'card_cents') || jsonb_build_object(
        'lines', jsonb_build_array(jsonb_build_object('source', refund.source, 'description', refund.description, 'amount_cents', refund.amount)),
        'discount_cents', 0, 'total_cents', refund.amount, 'invoice_number', refund.number, 'invoice_issued_at', refund.issued_at,
        -- The difference in GST on what is left, so several refunds always add up to the invoice's GST.
        'gst_cents', case when (refund.document ->> 'gst')::boolean
          then public.care_gst_within(total) - public.care_gst_within(total - refund.amount) end));
    issued := issued + 1;
  end loop;
  return issued;
end $$;

-- A guest who later signs in can keep the invoice in their Garage. The caller has checked they may open the booking.
create function public.care_invoice_save(p_journey uuid, p_user uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.user_roles where user_id = p_user and role = 'customer') then
    raise exception 'FORBIDDEN' using errcode = 'P0001'; end if;
  perform 1 from public.care_invoices where journey_id = p_journey order by number for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if exists (select 1 from public.care_invoices where journey_id = p_journey and owner_user_id <> p_user) then
    raise exception 'INVALID_TRANSITION' using errcode = 'P0001'; end if;
  update public.care_invoices set owner_user_id = p_user where journey_id = p_journey and owner_user_id is null;
  return true;
end $$;

-- Emails, with the same retries as journey emails (docs/NOTIFICATIONS.md). The address is looked up when sending, never stored.
create function public.care_claim_invoice_emails(p_limit integer)
returns table(id uuid, number integer, kind text, journey_id uuid, issued_at timestamptz, document jsonb, email text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'VALIDATION_FAILED' using errcode = 'P0001'; end if;
  return query
  with due as (
    select i.id from public.care_invoices i
    where i.email_status in ('pending', 'sending') and i.email_due_at <= clock_timestamp()
    order by i.number limit p_limit for update skip locked
  ), claimed as (
    -- If the server stops half way, the row is due again in 10 minutes.
    update public.care_invoices i set email_status = 'sending', email_attempts = i.email_attempts + 1,
      email_due_at = clock_timestamp() + interval '10 minutes'
    from due where i.id = due.id returning i.*
  )
  select c.id, c.number, c.kind, c.journey_id, c.issued_at, c.document, coalesce(u.email::text, g.payload ->> 'email')
  from claimed c join public.care_journeys j on j.id = c.journey_id
  left join public.care_requests r on r.id = j.account_request_id
  left join auth.users u on u.id = r.customer_id
  left join public.care_guest_requests g on g.id = j.guest_request_id
  order by c.number;
end $$;

create function public.care_finish_invoice_email(p_id uuid, p_outcome text, p_error text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  result text;
begin
  if p_outcome is null or p_outcome not in ('sent', 'retry', 'failed', 'skipped') then raise exception 'VALIDATION_FAILED' using errcode = 'P0001'; end if;
  update public.care_invoices i set
    email_status = case when p_outcome <> 'retry' then p_outcome when i.email_attempts >= 5 then 'failed' else 'pending' end,
    email_error = case when p_outcome = 'sent' then null else p_error end,
    email_due_at = clock_timestamp() + make_interval(mins => i.email_attempts * i.email_attempts)
    where i.id = p_id and i.email_status = 'sending' returning i.email_status into result;
  if result is null then raise exception 'INVALID_TRANSITION' using errcode = 'P0001'; end if;
  return result;
end $$;

do $$
declare fn text;
begin
  foreach fn in array array[
    'public.care_invoice_lock()', 'public.care_invoice_extras(uuid)', 'public.care_invoice_credit(uuid)', 'public.care_invoice_business(uuid)',
    'public.care_gst_within(integer)',
    'public.care_issue_invoices(text,text,boolean,integer)', 'public.care_invoice_save(uuid,uuid)',
    'public.care_claim_invoice_emails(integer)', 'public.care_finish_invoice_email(uuid,text,text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
  end loop;
end $$;
grant execute on function public.care_issue_invoices(text, text, boolean, integer) to service_role;
grant execute on function public.care_invoice_save(uuid, uuid) to service_role;
grant execute on function public.care_claim_invoice_emails(integer) to service_role;
grant execute on function public.care_finish_invoice_email(uuid, text, text) to service_role;

commit;
