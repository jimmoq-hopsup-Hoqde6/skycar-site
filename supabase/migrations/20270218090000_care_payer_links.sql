begin;

-- Someone else is paying (docs/PAYER_LINKS.md, D-052). The customer books and agrees on the time, then sends a private link
-- to the person who pays. That person pays the booking's one payment through the same checkout, so holding the money,
-- refunds and payouts work exactly as before. Only adds: no existing function, trigger or table is replaced.

create table public.care_payer_links (
  id uuid primary key default gen_random_uuid(),
  journey_id uuid not null references public.care_journeys(id) on delete cascade,
  quote_id uuid not null references public.care_reviewed_quotes(id) on delete cascade,
  -- What the customer calls them: "Dad", "the other driver".
  payer_name text not null check (payer_name = btrim(payer_name) and length(payer_name) between 1 and 40),
  token text not null unique check (token ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  opened_at timestamptz,
  -- The checkout this person opened last. It tells their payment apart from the customer's own.
  session_id text,
  ended_at timestamptz,
  paid_at timestamptz,
  check (paid_at is null or ended_at is null)
);
create unique index care_payer_links_one_open on public.care_payer_links(journey_id) where ended_at is null and paid_at is null;
create index care_payer_links_journey on public.care_payer_links(journey_id, created_at desc);
create index care_payer_links_session on public.care_payer_links(session_id) where session_id is not null;
alter table public.care_payer_links enable row level security;
revoke all on public.care_payer_links from public, anon, authenticated, service_role;
-- For the note "Dad paid for your booking". Never the token.
grant select (id, journey_id, payer_name, paid_at) on public.care_payer_links to service_role;

-- payer_paid: to the customer, straight after the payment. payer_expired: waits in the queue until the link runs out.
do $$
declare
  item record;
  allowed text;
begin
  for item in select * from (values
    ('care_journey_notifications_kind_check', '(%s) or kind in (''payer_paid'', ''payer_expired'')'),
    ('care_journey_notifications_recipient_check', 'case when kind in (''payer_paid'', ''payer_expired'') then expert_id is null and event_id is null else (%s) end')
  ) as v(con, extended) loop
    select pg_get_expr(c.conbin, c.conrelid) into strict allowed from pg_constraint c
      where c.conrelid = 'public.care_journey_notifications'::regclass and c.conname = item.con;
    execute format('alter table public.care_journey_notifications drop constraint %I, add constraint %I check (%s)', item.con, item.con, format(item.extended, allowed));
  end loop;
end $$;

-- A booking that can still be paid, locked. Otherwise INVALID_TRANSITION.
create function public.care_payer_lock_unpaid(p_journey uuid) returns public.care_journeys
language plpgsql security definer set search_path = '' as $$
declare journey public.care_journeys;
begin
  select * into journey from public.care_journeys where id = p_journey for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  if journey.state <> 'scheduled' or journey.selected_quote_id is null or journey.starts_at is null
    or exists (select 1 from public.care_payments p where p.journey_id = p_journey and p.status <> 'awaiting_payment') then
    raise exception 'INVALID_TRANSITION' using errcode = 'P0001';
  end if;
  return journey;
end $$;

create function public.care_payer_close(p_journey uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.care_payer_links set ended_at = clock_timestamp() where journey_id = p_journey and ended_at is null and paid_at is null;
  delete from public.care_journey_notifications where journey_id = p_journey and kind = 'payer_expired' and status = 'pending';
end $$;

-- A new link replaces the last one. It works for 48 hours, and never into the last 2 hours before the appointment. A time
-- booked from a price list isn't agreed with the technician by hand, so it is held for 24 hours at most, however many links are sent.
create function public.care_payer_link_create(p_journey uuid, p_name text, p_token text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  journey public.care_journeys := public.care_payer_lock_unpaid(p_journey);
  at_time timestamptz := clock_timestamp();
  price_list boolean;
  deadline timestamptz;
begin
  if (select count(*) from public.care_payer_links where journey_id = p_journey and created_at > at_time - interval '1 day') >= 10 then
    raise exception 'PAYER_LIMIT' using errcode = 'P0001';
  end if;
  price_list := exists (select 1 from public.care_cleaning_bookings where journey_id = p_journey and closed_at is null);
  deadline := case when price_list then coalesce((select min(created_at) from public.care_payer_links
      where journey_id = p_journey and quote_id = journey.selected_quote_id), at_time) + interval '24 hours'
    else at_time + interval '48 hours' end;
  deadline := least(deadline, journey.starts_at - interval '2 hours');
  if deadline < at_time + interval '30 minutes' then raise exception 'PAYER_TOO_LATE' using errcode = 'P0001'; end if;
  perform public.care_payer_close(p_journey);
  insert into public.care_payer_links(journey_id, quote_id, payer_name, token, expires_at)
    values (p_journey, journey.selected_quote_id, p_name, p_token, deadline);
  if price_list then
    -- care_cleaning_unpaid lets a time go one hour after booked_at, and sends its own email then.
    update public.care_cleaning_bookings set booked_at = deadline - interval '1 hour' where journey_id = p_journey;
  else
    insert into public.care_journey_notifications(journey_id, kind, available_at) values (p_journey, 'payer_expired', deadline);
  end if;
end $$;

-- "I'll pay it myself". Returns the checkout the other person had open, so the server can close it.
create function public.care_payer_link_end(p_journey uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare session text;
begin
  perform public.care_payer_lock_unpaid(p_journey);
  select session_id into session from public.care_payer_links where journey_id = p_journey and ended_at is null and paid_at is null;
  perform public.care_payer_close(p_journey);
  -- From now the customer has the usual hour to pay for a time from a price list.
  update public.care_cleaning_bookings set booked_at = clock_timestamp()
    where journey_id = p_journey and closed_at is null and booked_at > clock_timestamp();
  return session;
end $$;

-- What the customer sees. Null when nobody else was asked, or the customer took it back.
create function public.care_payer_link_state(p_journey uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when l.ended_at is null then jsonb_build_object('name', l.payer_name, 'token', l.token, 'expires_at', l.expires_at,
    'opened', l.opened_at is not null,
    'status', case when l.paid_at is not null then 'paid' when l.expires_at <= clock_timestamp() then 'expired' else 'waiting' end) end
  from public.care_payer_links l where l.journey_id = p_journey order by l.created_at desc, l.id limit 1
$$;

-- What the person who pays sees: a first name, the car, the work, who does it, when and the price. Never the customer's
-- surname, phone, email, address, photos or messages. Once it is paid or over, only what they paid for.
create function public.care_payer_link_view(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  link public.care_payer_links;
  journey public.care_journeys;
  quote public.care_reviewed_quotes;
  payment public.care_payments;
  cents integer;
  shown text;
  result jsonb;
begin
  select * into link from public.care_payer_links where token = p_token;
  if not found then return null; end if;
  select * into journey from public.care_journeys where id = link.journey_id;
  select * into payment from public.care_payments where journey_id = link.journey_id;
  cents := (public.care_credit_summary(link.journey_id) ->> 'card_cents')::integer;
  shown := case
    when link.paid_at is not null then case payment.status when 'refunding' then 'refunding' when 'refunded' then 'refunded' else 'paid' end
    when link.ended_at is not null or journey.state <> 'scheduled' or journey.selected_quote_id is distinct from link.quote_id
      or coalesce(payment.status, 'awaiting_payment') <> 'awaiting_payment' or coalesce(cents, 0) < 1 then 'closed'
    when link.expires_at <= clock_timestamp() then 'expired' else 'ready' end;
  select jsonb_build_object('status', shown, 'customer', coalesce(nullif(split_part(btrim(coalesce(journey.customer_details ->> 'name', g.payload ->> 'name', '')), ' ', 1), ''), 'Your contact'),
      'service', coalesce(r.service, g.payload ->> 'service'),
      'vehicle', coalesce(nullif(btrim(concat_ws(' ', v.make, v.model, v.year)), ''), g.payload ->> 'vehicle', 'Car'))
    into result
    from public.care_journeys j
    left join public.care_requests r on r.id = j.account_request_id left join public.vehicles v on v.id = r.vehicle_id
    left join public.care_guest_requests g on g.id = j.guest_request_id
    where j.id = link.journey_id;
  if shown in ('paid', 'refunding', 'refunded') then return result || jsonb_build_object('amount_cents', payment.amount_cents); end if;
  if shown <> 'ready' then return result; end if;
  update public.care_payer_links set opened_at = clock_timestamp() where id = link.id and opened_at is null;
  select * into quote from public.care_reviewed_quotes where id = link.quote_id;
  return result || jsonb_build_object('amount_cents', cents, 'work', quote.scope_summary, 'technician', quote.expert_name,
    'starts_at', journey.starts_at, 'ends_at', journey.ends_at, 'expires_at', link.expires_at);
end $$;

-- The booking a working link pays for.
create function public.care_payer_link_open(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare view jsonb := public.care_payer_link_view(p_token);
begin
  if view is null then raise exception 'PAYER_LINK_UNKNOWN' using errcode = 'P0001'; end if;
  if view ->> 'status' <> 'ready' then raise exception 'PAYER_LINK_CLOSED' using errcode = 'P0001'; end if;
  return jsonb_build_object('journey_id', (select journey_id from public.care_payer_links where token = p_token), 'service', view ->> 'service', 'vehicle', view ->> 'vehicle');
end $$;

-- Saved before the payment form is shown.
create function public.care_payer_link_session(p_token text, p_session text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.care_payer_links set session_id = p_session
    where token = p_token and ended_at is null and paid_at is null and expires_at > clock_timestamp();
  if not found then raise exception 'PAYER_LINK_CLOSED' using errcode = 'P0001'; end if;
end $$;

create function public.care_payer_link_by_session(p_session text) returns text
language sql stable security definer set search_path = '' as $$ select token from public.care_payer_links where session_id = p_session limit 1 $$;

-- Paid: say who paid and tell the customer. Paid some other way: the link is over.
create function public.care_payer_follow_payment() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Also a link the customer took back a moment before this payment went through.
  update public.care_payer_links set paid_at = clock_timestamp(), ended_at = null
    where journey_id = new.journey_id and session_id = new.stripe_checkout_session_id and paid_at is null;
  if found then
    insert into public.care_journey_notifications(journey_id, kind) values (new.journey_id, 'payer_paid');
  end if;
  perform public.care_payer_close(new.journey_id);
  return null;
end $$;
create trigger care_payer_follow_payment after update of status on public.care_payments
  for each row when (new.status = 'held' and old.status = 'awaiting_payment') execute function public.care_payer_follow_payment();

-- Cancelled, or the time was let go: the link stops working.
create function public.care_payer_follow_journey() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.care_payer_close(new.id);
  return null;
end $$;
create trigger care_payer_follow_journey after update of state on public.care_journeys
  for each row when (old.state = 'scheduled' and new.state <> 'scheduled') execute function public.care_payer_follow_journey();

revoke all on function public.care_payer_lock_unpaid(uuid), public.care_payer_close(uuid), public.care_payer_link_create(uuid, text, text),
  public.care_payer_link_end(uuid), public.care_payer_link_state(uuid), public.care_payer_link_view(text), public.care_payer_link_open(text),
  public.care_payer_link_session(text, text), public.care_payer_link_by_session(text), public.care_payer_follow_payment(),
  public.care_payer_follow_journey() from public, anon, authenticated, service_role;
grant execute on function public.care_payer_link_create(uuid, text, text), public.care_payer_link_end(uuid), public.care_payer_link_state(uuid),
  public.care_payer_link_view(text), public.care_payer_link_open(text), public.care_payer_link_session(text, text),
  public.care_payer_link_by_session(text) to service_role;

commit;
