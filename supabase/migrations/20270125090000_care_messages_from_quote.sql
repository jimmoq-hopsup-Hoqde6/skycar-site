begin;

-- The chat opens with a technician's first quote (D-026), so the customer can discuss the repair, the day and the time before
-- choosing. Each technician has their own conversation. Only the chat's own functions from 20270122090000 are replaced.

-- A technician and a customer who hasn't chosen yet: while that technician's quote can still be booked.
create function public.care_messages_open_with(p_journey uuid, p_expert uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select case when j.expert_id is not null then j.expert_id = p_expert and public.care_messages_open(j.id)
    else j.state = 'quotes_ready'
      and exists (select 1 from public.care_reviewed_quotes q where q.journey_id = j.id and q.expert_id = p_expert
        and q.status = 'issued' and q.expires_at > clock_timestamp())
      and exists (select 1 from public.care_technician_invitations i
        join public.care_technician_accounts a on a.expert_id = i.expert_id and a.active
        where i.journey_id = j.id and i.expert_id = p_expert and i.active) end
    from public.care_journeys j where j.id = p_journey), false)
$$;

-- Once a technician is chosen: also while Skycar confirms the time, so the conversation doesn't stop.
create or replace function public.care_messages_open(p_journey uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select j.expert_id is not null
    and (j.state in ('booking_requested', 'scheduled', 'in_progress')
      or (j.state = 'cancellation_requested' and exists (select 1 from public.care_journey_events e where e.journey_id = j.id and e.type = 'booking_confirmed'))
      or (j.state = 'completed' and (j.completion_review_state is distinct from 'confirmed'
        or coalesce((public.care_aftercare(j.id)->>'guarantee_until')::timestamptz > clock_timestamp(), false)
        or exists (select 1 from public.care_work_problems w where w.journey_id = j.id and w.status <> 'closed'))))
    and not exists (select 1 from public.care_payment_summary(j.id) p where p.status in ('refunding', 'refunded'))
    from public.care_journeys j where j.id = p_journey), false)
$$;

drop function public.care_message_expert(text, uuid, uuid, uuid), public.care_message_send(text, uuid, uuid, uuid, uuid, text),
  public.care_message_list(text, uuid, uuid, uuid), public.care_message_read(text, uuid, uuid, uuid, bigint), public.care_message_unread(text, uuid[]);

-- Whose conversation this is, once the person is shown to be the booking's customer or its technician. Before the customer
-- chooses, they name one of the technicians who sent a quote. A technician only ever gets their own.
create function public.care_message_expert(p_role text, p_actor uuid, p_guest_key uuid, p_journey uuid, p_expert uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  journey public.care_journeys;
  expert uuid;
begin
  select * into journey from public.care_journeys where id = p_journey;
  if p_role = 'technician' then
    select a.expert_id into expert from public.care_technician_accounts a
      join public.care_experts e on e.id = a.expert_id and e.active
      join public.user_roles r on r.user_id = a.user_id and r.role = 'technician'
      where a.user_id = p_actor and a.active and (a.expert_id = journey.expert_id
        or (journey.expert_id is null and journey.state in ('review', 'quotes_ready') and exists (select 1 from public.care_technician_invitations i
          where i.journey_id = p_journey and i.expert_id = a.expert_id and i.active)));
  elsif p_role = 'customer' and (case when journey.account_request_id is not null
      then p_guest_key is null and exists (select 1 from public.care_requests c where c.id = journey.account_request_id and c.customer_id = p_actor)
      else p_actor is null and exists (select 1 from public.care_guest_requests g where g.id = journey.guest_request_id and g.idempotency_key = p_guest_key) end) then
    expert := coalesce(journey.expert_id, (select q.expert_id from public.care_reviewed_quotes q
      where q.journey_id = p_journey and q.expert_id = p_expert limit 1));
  end if;
  if expert is null or expert <> coalesce(p_expert, expert) then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  return expert;
end $$;

create function public.care_message_send(p_role text, p_actor uuid, p_guest_key uuid, p_journey uuid, p_key uuid, p_body text, p_expert uuid default null) returns bigint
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
  expert := public.care_message_expert(p_role, p_actor, p_guest_key, p_journey, p_expert);
  select * into prior from public.care_messages where journey_id = p_journey and message_key = p_key;
  if found then
    if prior.sender <> p_role or prior.expert_id is distinct from expert or prior.body <> p_body then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT'; end if;
    return prior.id;
  end if;
  if not public.care_messages_open_with(p_journey, expert) then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  if (select count(*) from public.care_messages where journey_id = p_journey and expert_id = expert and sender = p_role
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

-- The latest 200 messages, oldest first. Staff read every conversation on the booking, with the technician's name.
-- quote_id is the quote the customer can book now, so an open page notices a new price or time.
create function public.care_message_list(p_role text, p_actor uuid, p_guest_key uuid, p_journey uuid, p_expert uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  expert uuid;
  seen bigint;
begin
  if p_role = 'staff' then
    if not exists (select 1 from public.user_roles r where r.user_id = p_actor and r.role = 'admin')
      or not exists (select 1 from public.care_journeys j where j.id = p_journey) then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
    return jsonb_build_object('open', exists (select 1 from public.care_journeys j where j.id = p_journey and j.expert_id is not null) and public.care_messages_open(p_journey),
      'unread', 0, 'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'sender', m.sender, 'body', m.body, 'created_at', m.created_at, 'technician', e.business_name) order by m.id)
        from (select * from public.care_messages where journey_id = p_journey order by id desc limit 200) m join public.care_experts e on e.id = m.expert_id), '[]'::jsonb));
  end if;
  expert := public.care_message_expert(p_role, p_actor, p_guest_key, p_journey, p_expert);
  select r.read_id into seen from public.care_message_readers r where r.journey_id = p_journey and r.expert_id = expert and r.reader = p_role;
  return jsonb_build_object('open', public.care_messages_open_with(p_journey, expert),
    'unread', (select count(*) from public.care_messages m
      where m.journey_id = p_journey and m.expert_id = expert and m.sender <> p_role and m.id > coalesce(seen, 0)),
    'quote_id', (select q.id from public.care_reviewed_quotes q join public.care_journeys j on j.id = q.journey_id and j.expert_id is null
      where q.journey_id = p_journey and q.expert_id = expert and q.status = 'issued' and q.expires_at > clock_timestamp() order by q.created_at desc limit 1),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'sender', m.sender, 'body', m.body, 'created_at', m.created_at) order by m.id)
      from (select * from public.care_messages where journey_id = p_journey and expert_id = expert order by id desc limit 200) m), '[]'::jsonb));
end $$;

create function public.care_message_read(p_role text, p_actor uuid, p_guest_key uuid, p_journey uuid, p_up_to bigint, p_expert uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  expert uuid := public.care_message_expert(p_role, p_actor, p_guest_key, p_journey, p_expert);
  last_id bigint;
begin
  if p_role not in ('customer', 'technician') or p_up_to is null then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  select max(m.id) into last_id from public.care_messages m where m.journey_id = p_journey and m.expert_id = expert and m.id <= p_up_to;
  if last_id is null then return; end if;
  insert into public.care_message_readers as r (journey_id, expert_id, reader, read_id, active_at) values (p_journey, expert, p_role, last_id, clock_timestamp())
    on conflict (journey_id, expert_id, reader) do update set read_id = greatest(r.read_id, excluded.read_id), active_at = excluded.active_at;
end $$;

-- Which of these bookings have a message this side hasn't read. The server only passes bookings the person may open, and for a
-- technician their own account, so they are never told about another technician's conversation.
create function public.care_message_unread(p_role text, p_journeys uuid[], p_actor uuid default null) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(j.id), '{}') from public.care_journeys j
  where p_role in ('customer', 'technician') and j.id = any (p_journeys) and exists (
    select 1 from public.care_messages m
    left join public.care_message_readers r on r.journey_id = m.journey_id and r.expert_id = m.expert_id and r.reader = p_role
    where m.journey_id = j.id and m.sender <> p_role and m.id > coalesce(r.read_id, 0)
      and case when j.expert_id is null then public.care_messages_open_with(j.id, m.expert_id) else m.expert_id = j.expert_id end
      and (p_role = 'customer' or exists (select 1 from public.care_technician_accounts a where a.user_id = p_actor and a.active and a.expert_id = m.expert_id)))
$$;

-- As before, and also for a technician the customer hasn't chosen yet, while their conversation is open.
create or replace function public.care_message_emails_claim(p_limit integer, p_journey uuid default null)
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
    join public.care_journeys j on j.id = r.journey_id and j.state <> 'cancelled'
      and case when j.expert_id is null then public.care_messages_open_with(j.id, r.expert_id) else j.expert_id = r.expert_id end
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

revoke all on function public.care_messages_open_with(uuid, uuid), public.care_message_expert(text, uuid, uuid, uuid, uuid),
  public.care_message_send(text, uuid, uuid, uuid, uuid, text, uuid), public.care_message_list(text, uuid, uuid, uuid, uuid),
  public.care_message_read(text, uuid, uuid, uuid, bigint, uuid), public.care_message_unread(text, uuid[], uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.care_message_send(text, uuid, uuid, uuid, uuid, text, uuid), public.care_message_list(text, uuid, uuid, uuid, uuid),
  public.care_message_read(text, uuid, uuid, uuid, bigint, uuid), public.care_message_unread(text, uuid[], uuid) to service_role;

commit;
