begin;

-- Messages between the customer and the technician on a confirmed booking. A message belongs to the technician who had
-- the job when it was sent, so a later technician never sees it. Personal details are refused by the
-- server before anything is saved (src/domain/care/personal-details.mjs).
create table public.care_messages (
  -- Counts up within the booking (care_message_send), so no new sequence (and no sequence grants) is added.
  id bigint not null check (id > 0),
  journey_id uuid not null references public.care_journeys(id) on delete cascade,
  expert_id uuid not null references public.care_experts(id) on delete cascade,
  sender text not null check (sender in ('customer', 'technician')),
  -- Chosen by the sender's browser, so a repeated send is saved once.
  message_key uuid not null,
  body text not null check (length(body) between 1 and 1000 and body = btrim(body)),
  created_at timestamptz not null default clock_timestamp(),
  primary key (journey_id, id),
  unique (journey_id, message_key)
);
create index care_messages_booking_idx on public.care_messages(journey_id, expert_id, id);

-- How far each side has read, and the email about what they haven't: one for each run of unread messages.
create table public.care_message_readers (
  journey_id uuid not null references public.care_journeys(id) on delete cascade,
  expert_id uuid not null references public.care_experts(id) on delete cascade,
  reader text not null check (reader in ('customer', 'technician')),
  read_id bigint not null default 0,
  active_at timestamptz,
  emailed_id bigint not null default 0,
  email_claimed_at timestamptz,
  email_after timestamptz,
  email_attempts integer not null default 0,
  primary key (journey_id, expert_id, reader)
);
alter table public.care_messages enable row level security;
alter table public.care_message_readers enable row level security;
revoke all on public.care_messages, public.care_message_readers from public, anon, authenticated, service_role;
grant select on public.care_messages, public.care_message_readers to service_role;

-- New messages: from the confirmed booking until the job is signed off and its 7-day guarantee is over, and while a
-- problem is open. Not once the payment is being refunded.
create function public.care_messages_open(p_journey uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select j.expert_id is not null
    and (j.state in ('scheduled', 'in_progress')
      or (j.state = 'cancellation_requested' and exists (select 1 from public.care_journey_events e where e.journey_id = j.id and e.type = 'booking_confirmed'))
      or (j.state = 'completed' and (j.completion_review_state is distinct from 'confirmed'
        or coalesce((public.care_aftercare(j.id)->>'guarantee_until')::timestamptz > clock_timestamp(), false)
        or exists (select 1 from public.care_work_problems w where w.journey_id = j.id and w.status <> 'closed'))))
    and not exists (select 1 from public.care_payment_summary(j.id) p where p.status in ('refunding', 'refunded'))
    from public.care_journeys j where j.id = p_journey), false)
$$;

-- The technician on the booking, once this person is shown to be its customer, its technician or Skycar staff.
create function public.care_message_expert(p_role text, p_actor uuid, p_guest_key uuid, p_journey uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  expert uuid;
  allowed boolean;
begin
  select j.expert_id, case p_role
      when 'technician' then exists (select 1 from public.care_technician_accounts a
        join public.care_experts e on e.id = a.expert_id and e.active
        join public.user_roles r on r.user_id = a.user_id and r.role = 'technician'
        where a.user_id = p_actor and a.active and a.expert_id = j.expert_id)
      when 'customer' then case when j.account_request_id is not null
        then p_guest_key is null and exists (select 1 from public.care_requests c where c.id = j.account_request_id and c.customer_id = p_actor)
        else p_actor is null and exists (select 1 from public.care_guest_requests g where g.id = j.guest_request_id and g.idempotency_key = p_guest_key) end
      when 'staff' then exists (select 1 from public.user_roles r where r.user_id = p_actor and r.role = 'admin')
      else false end
    into expert, allowed from public.care_journeys j where j.id = p_journey;
  if not found or allowed is not true then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  return expert;
end $$;

create function public.care_message_send(p_role text, p_actor uuid, p_guest_key uuid, p_journey uuid, p_key uuid, p_body text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  expert uuid;
  prior public.care_messages;
  new_id bigint;
begin
  if p_role is null or p_role not in ('customer', 'technician') or p_key is null or p_body is null
    or p_body <> btrim(p_body) or length(p_body) not between 1 and 1000 then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  -- The booking can't change hands, end or take another message until this one is saved.
  perform 1 from public.care_journeys where id = p_journey for no key update;
  expert := public.care_message_expert(p_role, p_actor, p_guest_key, p_journey);
  select * into prior from public.care_messages where journey_id = p_journey and message_key = p_key;
  if found then
    if prior.sender <> p_role or prior.expert_id is distinct from expert or prior.body <> p_body then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT'; end if;
    return prior.id;
  end if;
  if not public.care_messages_open(p_journey) then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  if (select count(*) from public.care_messages where journey_id = p_journey and sender = p_role
      and created_at > clock_timestamp() - interval '10 minutes') >= 30
    or (select count(*) from public.care_messages where journey_id = p_journey) >= 1000 then
    raise exception using errcode = 'P0001', message = 'MESSAGE_LIMIT'; end if;
  insert into public.care_messages(id, journey_id, expert_id, sender, message_key, body)
    values ((select coalesce(max(id), 0) + 1 from public.care_messages where journey_id = p_journey), p_journey, expert, p_role, p_key, p_body)
    returning id into new_id;
  -- Someone writing is looking at the booking, so an answer isn't emailed straight away.
  insert into public.care_message_readers as r (journey_id, expert_id, reader, active_at) values (p_journey, expert, p_role, clock_timestamp())
    on conflict (journey_id, expert_id, reader) do update set active_at = excluded.active_at;
  return new_id;
end $$;

-- The latest 200 messages with the current technician, oldest first.
create function public.care_message_list(p_role text, p_actor uuid, p_guest_key uuid, p_journey uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  expert uuid := public.care_message_expert(p_role, p_actor, p_guest_key, p_journey);
  seen bigint;
begin
  select r.read_id into seen from public.care_message_readers r where r.journey_id = p_journey and r.expert_id = expert and r.reader = p_role;
  return jsonb_build_object('open', public.care_messages_open(p_journey),
    'unread', case when p_role = 'staff' then 0 else (select count(*) from public.care_messages m
      where m.journey_id = p_journey and m.expert_id = expert and m.sender <> p_role and m.id > coalesce(seen, 0)) end,
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'sender', m.sender, 'body', m.body, 'created_at', m.created_at) order by m.id)
      from (select * from public.care_messages where journey_id = p_journey and expert_id = expert order by id desc limit 200) m), '[]'::jsonb));
end $$;

create function public.care_message_read(p_role text, p_actor uuid, p_guest_key uuid, p_journey uuid, p_up_to bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  expert uuid := public.care_message_expert(p_role, p_actor, p_guest_key, p_journey);
  last_id bigint;
begin
  if p_role not in ('customer', 'technician') or p_up_to is null then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  select max(m.id) into last_id from public.care_messages m where m.journey_id = p_journey and m.expert_id = expert and m.id <= p_up_to;
  if last_id is null then return; end if;
  insert into public.care_message_readers as r (journey_id, expert_id, reader, read_id, active_at) values (p_journey, expert, p_role, last_id, clock_timestamp())
    on conflict (journey_id, expert_id, reader) do update set read_id = greatest(r.read_id, excluded.read_id), active_at = excluded.active_at;
end $$;

-- Which of these bookings have a message this side hasn't read. The server only passes bookings the person may open.
create function public.care_message_unread(p_role text, p_journeys uuid[]) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(j.id), '{}') from public.care_journeys j
  where p_role in ('customer', 'technician') and j.id = any (p_journeys) and exists (
    select 1 from public.care_messages m
    left join public.care_message_readers r on r.journey_id = m.journey_id and r.expert_id = m.expert_id and r.reader = p_role
    where m.journey_id = j.id and m.expert_id = j.expert_id and m.sender <> p_role and m.id > coalesce(r.read_id, 0))
$$;

-- Due emails: unread, not told yet, and the reader hasn't been in the conversation for two minutes. Messages older than a
-- day are left alone, so switching emails on never sends a backlog. first_id stays the same until the reader has read them.
create function public.care_message_emails_claim(p_limit integer, p_journey uuid default null)
returns table(journey_id uuid, expert_id uuid, reader text, first_id bigint, last_id bigint, email text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'VALIDATION_FAILED'; end if;
  insert into public.care_message_readers(journey_id, expert_id, reader)
    select distinct m.journey_id, m.expert_id, case m.sender when 'customer' then 'technician' else 'customer' end
    from public.care_messages m where m.created_at > clock_timestamp() - interval '1 day' and (p_journey is null or m.journey_id = p_journey)
    on conflict do nothing;
  return query
  with due as (
    select r.journey_id, r.expert_id, r.reader, w.first_id, w.last_id
    from public.care_message_readers r
    join public.care_journeys j on j.id = r.journey_id and j.expert_id = r.expert_id and j.state <> 'cancelled'
    cross join lateral (select min(m.id) as first_id, max(m.id) as last_id, max(m.created_at) as last_at from public.care_messages m
      where m.journey_id = r.journey_id and m.expert_id = r.expert_id and m.sender <> r.reader and m.id > r.read_id) w
    where w.last_at > clock_timestamp() - interval '1 day' and r.emailed_id <= r.read_id
      and (p_journey is null or r.journey_id = p_journey)
      and coalesce(r.active_at < clock_timestamp() - interval '2 minutes', true)
      and coalesce(r.email_after <= clock_timestamp(), true)
      and coalesce(r.email_claimed_at < clock_timestamp() - interval '10 minutes', true)
    order by w.last_at limit p_limit
    for update of r skip locked
  ), claimed as (
    update public.care_message_readers r set email_claimed_at = clock_timestamp(), email_attempts = r.email_attempts + 1
    from due d where r.journey_id = d.journey_id and r.expert_id = d.expert_id and r.reader = d.reader
    returning d.journey_id, d.expert_id, d.reader, d.first_id, d.last_id
  )
  select c.journey_id, c.expert_id, c.reader, c.first_id, c.last_id, case c.reader
    when 'technician' then (select u.email::text from public.care_technician_accounts a join auth.users u on u.id = a.user_id
      where a.expert_id = c.expert_id and a.active limit 1)
    else coalesce((select u.email::text from public.care_requests q join auth.users u on u.id = q.customer_id where q.id = j.account_request_id),
      (select g.payload->>'email' from public.care_guest_requests g where g.id = j.guest_request_id)) end
  from claimed c join public.care_journeys j on j.id = c.journey_id;
end $$;

-- 'retry' tries again after 1, 4, 9 and 16 minutes, then stops. Anything else is the end of it.
create function public.care_message_email_finish(p_journey uuid, p_expert uuid, p_reader text, p_last_id bigint, p_outcome text) returns void
language sql security definer set search_path = '' as $$
  update public.care_message_readers set email_claimed_at = null,
    emailed_id = case when p_outcome = 'retry' and email_attempts < 5 then emailed_id else greatest(emailed_id, p_last_id) end,
    email_after = case when p_outcome = 'retry' and email_attempts < 5 then clock_timestamp() + make_interval(mins => email_attempts * email_attempts) end,
    email_attempts = case when p_outcome = 'retry' and email_attempts < 5 then email_attempts else 0 end
  where journey_id = p_journey and expert_id = p_expert and reader = p_reader
$$;

revoke all on function public.care_messages_open(uuid), public.care_message_expert(text, uuid, uuid, uuid),
  public.care_message_send(text, uuid, uuid, uuid, uuid, text), public.care_message_list(text, uuid, uuid, uuid),
  public.care_message_read(text, uuid, uuid, uuid, bigint), public.care_message_unread(text, uuid[]),
  public.care_message_emails_claim(integer, uuid), public.care_message_email_finish(uuid, uuid, text, bigint, text)
  from public, anon, authenticated, service_role;
grant execute on function public.care_message_send(text, uuid, uuid, uuid, uuid, text), public.care_message_list(text, uuid, uuid, uuid),
  public.care_message_read(text, uuid, uuid, uuid, bigint), public.care_message_unread(text, uuid[]),
  public.care_message_emails_claim(integer, uuid), public.care_message_email_finish(uuid, uuid, text, bigint, text) to service_role;

commit;
