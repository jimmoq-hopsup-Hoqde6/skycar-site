begin;

-- Itemised invoices for an insurer, or whoever pays the customer back (docs/INVOICES.md). It explains an invoice that was
-- already issued: the customer's claim number, the technician's split into labour, paint and parts, and who it was emailed
-- to. The invoice itself never changes.
--
-- Only adds: no existing function, table or check is changed.

create table public.care_insurer_invoices (
  journey_id uuid primary key references public.care_journeys(id) on delete cascade,
  -- Typed by the customer.
  claim_number text check (claim_number ~ '^[A-Za-z0-9][A-Za-z0-9 /._-]{0,39}$'),
  registration text check (registration ~ '^[A-Z0-9][A-Z0-9 -]{0,15}$'),
  -- The technician's price before GST and Skycar's fee, as [{source, work, labour_cents, paint_cents, parts_cents}].
  split_asked_at timestamptz,
  split jsonb,
  split_at timestamptz,
  split_version integer not null default 0,
  check ((split is null) = (split_at is null) and (split is null) = (split_version = 0))
);

create table public.care_insurer_invoice_sends (
  -- Chosen by the customer's page, so pressing Send again never sends a second email.
  id uuid primary key,
  journey_id uuid not null references public.care_journeys(id) on delete cascade,
  email text not null check (length(email) between 6 and 254),
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  created_at timestamptz not null default clock_timestamp()
);
create index care_insurer_invoice_sends_journey on public.care_insurer_invoice_sends(journey_id, created_at);

alter table public.care_insurer_invoices enable row level security;
alter table public.care_insurer_invoice_sends enable row level security;
revoke all on public.care_insurer_invoices, public.care_insurer_invoice_sends from public, anon, authenticated, service_role;

-- Each line of the invoice with the technician's own price for it. Empty unless the invoice can be used to claim money
-- back: a repair that is paid in full, with nothing refunded or being refunded.
create function public.care_insurer_lines(p_journey uuid)
returns table(source text, description text, technician_price_cents integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  invoice public.care_invoices;
begin
  select * into invoice from public.care_invoices i where i.journey_id = p_journey and i.kind = 'invoice';
  if not found or invoice.document ->> 'service' is distinct from 'repair'
    or exists (select 1 from public.care_invoices i where i.journey_id = p_journey and i.kind = 'adjustment')
    or not exists (select 1 from public.care_payments p where p.journey_id = p_journey and p.status = 'held' and coalesce(p.partial_refunded_cents, 0) = 0)
    or exists (select 1 from jsonb_array_elements(invoice.document -> 'lines') line
      join public.care_invoice_extras(p_journey) x on x.id::text = line ->> 'source' where x.payment_status <> 'held') then return; end if;
  return query
    select line ->> 'source', line ->> 'description', case when line ->> 'source' = 'booking'
        then (select q.technician_price_cents from public.care_payments p join public.care_reviewed_quotes q on q.id = p.quote_id where p.journey_id = p_journey)
        else (select x.technician_price_cents from public.care_extra_work x where x.id::text = line ->> 'source' and x.journey_id = p_journey) end
    from jsonb_array_elements(invoice.document -> 'lines') with ordinality as t(line, n) order by n;
end $$;

-- Everything the server needs, or null when there is nothing to claim with. The server decides who sees which part.
create function public.care_insurer_invoice(p_journey uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  lines jsonb;
begin
  select jsonb_agg(to_jsonb(l)) into lines from public.care_insurer_lines(p_journey) l;
  if lines is null then return null; end if;
  return (select jsonb_build_object(
      'invoice', jsonb_build_object('id', i.id, 'number', i.number, 'kind', i.kind, 'issued_at', i.issued_at, 'journey_id', i.journey_id, 'document', i.document),
      'lines', lines,
      'claim_number', s.claim_number, 'registration', s.registration,
      'split_asked_at', s.split_asked_at, 'split', s.split, 'split_at', s.split_at, 'split_version', coalesce(s.split_version, 0),
      'areas', coalesce(e.areas, '[]'::jsonb),
      'repairer', q.expert_name,
      'sends', coalesce((select jsonb_agg(jsonb_build_object('email', x.email, 'status', x.status, 'created_at', x.created_at) order by x.created_at, x.id)
        from public.care_insurer_invoice_sends x where x.journey_id = p_journey), '[]'::jsonb))
    from public.care_invoices i
    join public.care_payments p on p.journey_id = i.journey_id
    join public.care_reviewed_quotes q on q.id = p.quote_id
    left join public.care_insurer_invoices s on s.journey_id = i.journey_id
    left join public.care_request_estimates e on e.request_id = i.journey_id
    where i.journey_id = p_journey and i.kind = 'invoice');
end $$;

-- The customer's claim number and number plate. Either can be empty. The server has checked that it is their booking.
create function public.care_insurer_details(p_journey uuid, p_claim text, p_registration text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.care_journeys where id = p_journey for update;
  if not exists (select 1 from public.care_insurer_lines(p_journey)) then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  insert into public.care_insurer_invoices(journey_id, claim_number, registration) values (p_journey, p_claim, p_registration)
    on conflict (journey_id) do update set claim_number = excluded.claim_number, registration = excluded.registration;
exception when check_violation then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
end $$;

-- The customer asks the technician to split the price. True only the first time, so the technician gets one email.
create function public.care_insurer_split_ask(p_journey uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.care_journeys where id = p_journey for update;
  if not exists (select 1 from public.care_insurer_lines(p_journey))
    or exists (select 1 from public.care_insurer_lines(p_journey) l where l.technician_price_cents is null) then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  insert into public.care_insurer_invoices(journey_id, split_asked_at) values (p_journey, clock_timestamp())
    on conflict (journey_id) do update set split_asked_at = excluded.split_asked_at where public.care_insurer_invoices.split_asked_at is null;
  return found;
end $$;

-- The technician on the job splits their own price. Every line must add up to exactly what they quoted, so the split can
-- never change what the job cost. They can correct it: the version goes up and is printed on the document.
create function public.care_insurer_split_save(p_actor uuid, p_journey uuid, p_split jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  journey public.care_journeys;
  saved public.care_insurer_invoices;
  item jsonb;
begin
  select * into journey from public.care_journeys where id = p_journey for update;
  if not found or p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician')
    or not exists (select 1 from public.care_technician_accounts a where a.user_id = p_actor and a.active and a.expert_id = journey.expert_id) then
    raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  select * into saved from public.care_insurer_invoices where journey_id = p_journey;
  if saved.split_asked_at is null or not exists (select 1 from public.care_insurer_lines(p_journey)) then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  if p_split is null or jsonb_typeof(p_split) <> 'array' or jsonb_array_length(p_split) not between 1 and 30 then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  for item in select value from jsonb_array_elements(p_split) loop
    if jsonb_typeof(item) <> 'object' or not item ?& array['source', 'work', 'labour_cents', 'paint_cents', 'parts_cents']
      or item - array['source', 'work', 'labour_cents', 'paint_cents', 'parts_cents'] <> '{}'::jsonb
      or jsonb_typeof(item -> 'source') <> 'string' or jsonb_typeof(item -> 'work') <> 'string'
      or length(btrim(item ->> 'work')) not between 3 and 200
      or exists (select 1 from unnest(array['labour_cents', 'paint_cents', 'parts_cents']) k where (item -> k)::text !~ '^[0-9]{1,8}$') then
      raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  end loop;
  if exists (
    select 1 from public.care_insurer_lines(p_journey) l
    full join (select i ->> 'source' as source, sum((i ->> 'labour_cents')::bigint + (i ->> 'paint_cents')::bigint + (i ->> 'parts_cents')::bigint) as cents
      from jsonb_array_elements(p_split) i group by 1) given on given.source = l.source
    where given.cents is distinct from l.technician_price_cents or l.source is null) then
    raise exception using errcode = 'P0001', message = 'SPLIT_TOTAL'; end if;
  if saved.split is distinct from p_split then
    update public.care_insurer_invoices set split = p_split, split_at = clock_timestamp(), split_version = split_version + 1
      where journey_id = p_journey returning * into saved;
    insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
      values (p_actor, 'care.invoice_itemised', 'care_journey', p_journey::text, jsonb_build_object('version', saved.split_version, 'split', p_split));
  end if;
  return saved.split_version;
end $$;

-- Before an email goes out. Returns 'sent' when this one already went, otherwise 'sending'.
create function public.care_insurer_send_begin(p_id uuid, p_journey uuid, p_email text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  earlier public.care_insurer_invoice_sends;
begin
  perform 1 from public.care_journeys where id = p_journey for update;
  if p_id is null or p_email is null or length(p_email) not between 6 and 254 then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  if not exists (select 1 from public.care_insurer_lines(p_journey)) then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  select * into earlier from public.care_insurer_invoice_sends where id = p_id;
  if found then
    if earlier.journey_id <> p_journey or earlier.email <> p_email then raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT'; end if;
    if earlier.status = 'failed' then update public.care_insurer_invoice_sends set status = 'sending' where id = p_id; end if;
    return case when earlier.status = 'sent' then 'sent' else 'sending' end;
  end if;
  -- Enough for an insurer, an assessor and a corrected copy, and too few to be any use for spam.
  if (select count(*) from public.care_insurer_invoice_sends where journey_id = p_journey) >= 10 then
    raise exception using errcode = 'P0001', message = 'SEND_LIMIT'; end if;
  insert into public.care_insurer_invoice_sends(id, journey_id, email) values (p_id, p_journey, p_email);
  return 'sending';
end $$;

create function public.care_insurer_send_finish(p_id uuid, p_sent boolean) returns void
language sql security definer set search_path = '' as $$
  update public.care_insurer_invoice_sends set status = case when p_sent then 'sent' else 'failed' end where id = p_id and status = 'sending'
$$;

do $$
declare fn text;
begin
  foreach fn in array array['public.care_insurer_lines(uuid)', 'public.care_insurer_invoice(uuid)', 'public.care_insurer_details(uuid,text,text)',
    'public.care_insurer_split_ask(uuid)', 'public.care_insurer_split_save(uuid,uuid,jsonb)', 'public.care_insurer_send_begin(uuid,uuid,text)',
    'public.care_insurer_send_finish(uuid,boolean)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
    if fn <> 'public.care_insurer_lines(uuid)' then execute format('grant execute on function %s to service_role', fn); end if;
  end loop;
end $$;

commit;
