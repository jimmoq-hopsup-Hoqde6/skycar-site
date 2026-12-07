-- Customer email updates for the connected journey (#52).
--
-- Every customer-facing journey event (quote issued, booking confirmed, work completed, booking
-- cancelled) queues one email row here, inside the same transaction as the event. A server worker
-- claims due rows, sends them through the email provider and records the outcome.
--
-- Privacy: the outbox stores no address, name or message text. The recipient address is resolved
-- only at claim time (auth.users for account requests, the guest payload for guest requests), so a
-- changed or removed address is never sent from a stale copy.
-- Random ids, so no new sequence (and no sequence grants) is added.
-- Duplicates: one row per (event, channel); a burst of quotes for one journey queues one email per
-- 30 minutes; the provider call carries the row id as its idempotency key.
-- Nothing here changes booking, quote or payment state. care_journey_command is not re-created.

create table public.care_journey_notifications (
  id uuid primary key default gen_random_uuid(),
  event_id bigint not null references public.care_journey_events(id),
  journey_id uuid not null references public.care_journeys(id),
  kind text not null check (kind in ('quote_ready','booking_confirmed','job_completed','booking_cancelled')),
  channel text not null default 'email' check (channel = 'email'),
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','skipped')),
  attempts integer not null default 0 check (attempts between 0 and 20),
  available_at timestamptz not null default clock_timestamp(),
  claimed_at timestamptz,
  sent_at timestamptz,
  provider_message_id text check (provider_message_id is null or length(provider_message_id) <= 200),
  last_error text check (last_error is null or last_error ~ '^[A-Z0-9_]{1,64}$'),
  created_at timestamptz not null default clock_timestamp(),
  unique (event_id, channel),
  check ((status = 'sent') = (sent_at is not null)),
  check ((status = 'sending') = (claimed_at is not null))
);
create index care_journey_notifications_due_idx on public.care_journey_notifications(available_at)
  where status in ('pending','sending');
create index care_journey_notifications_journey_idx on public.care_journey_notifications(journey_id, kind, created_at);

alter table public.care_journey_notifications enable row level security;
revoke all on public.care_journey_notifications from public, anon, authenticated;
grant select on public.care_journey_notifications to service_role;

-- Queue on event insert. Runs as the table owner so every journey writer queues the same way.
create function public.care_journey_queue_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  notification_kind text := case new.type
    when 'quote_issued' then 'quote_ready'
    when 'booking_confirmed' then 'booking_confirmed'
    when 'work_completed' then 'job_completed'
    when 'booking_cancelled' then 'booking_cancelled'
  end;
begin
  if notification_kind is null then return new; end if;
  if notification_kind = 'quote_ready' and exists (
    select 1 from public.care_journey_notifications n
    where n.journey_id = new.journey_id and n.kind = 'quote_ready'
      and n.created_at > clock_timestamp() - interval '30 minutes'
  ) then return new; end if;
  insert into public.care_journey_notifications(event_id, journey_id, kind)
  values (new.id, new.journey_id, notification_kind)
  on conflict (event_id, channel) do nothing;
  return new;
end $$;
revoke all on function public.care_journey_queue_notification() from public, anon, authenticated, service_role;

create trigger care_journey_queue_notification
after insert on public.care_journey_events
for each row execute function public.care_journey_queue_notification();

-- Claim up to p_limit due rows for sending. A row stuck in 'sending' for 10 minutes (worker died)
-- becomes due again. Returns only what the email needs.
create function public.care_claim_journey_notifications(p_limit integer)
returns table (
  id uuid, kind text, journey_id uuid, attempts integer, email text,
  service text, starts_at timestamptz, ends_at timestamptz
)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'VALIDATION_FAILED'; end if;
  return query
  with due as (
    select n.id from public.care_journey_notifications n
    where (n.status = 'pending' and n.available_at <= clock_timestamp())
       or (n.status = 'sending' and n.claimed_at < clock_timestamp() - interval '10 minutes')
    order by n.available_at, n.id
    limit p_limit
    for update skip locked
  ), claimed as (
    update public.care_journey_notifications n
    set status = 'sending', claimed_at = clock_timestamp(), attempts = least(n.attempts + 1, 20)
    from due where n.id = due.id
    returning n.id, n.kind, n.journey_id, n.attempts, n.created_at
  )
  select c.id, c.kind, c.journey_id, c.attempts,
    coalesce(u.email::text, g.payload->>'email') as email,
    coalesce(r.service, g.payload->>'service') as service,
    j.starts_at, j.ends_at
  from claimed c
  join public.care_journeys j on j.id = c.journey_id
  left join public.care_requests r on r.id = j.account_request_id
  left join auth.users u on u.id = r.customer_id
  left join public.care_guest_requests g on g.id = j.guest_request_id
  order by c.created_at, c.id;
end $$;
revoke all on function public.care_claim_journey_notifications(integer) from public, anon, authenticated;
grant execute on function public.care_claim_journey_notifications(integer) to service_role;

-- Record the outcome of one claimed row. p_outcome: 'sent', 'retry' (back off), 'failed' (give up)
-- or 'skipped' (nothing to send, e.g. no address). Error codes only, never provider text or PII.
create function public.care_finish_journey_notification(
  p_id uuid, p_outcome text, p_provider_message_id text, p_error text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  row_attempts integer;
  final_status text;
begin
  if p_outcome is null or p_outcome not in ('sent','retry','failed','skipped')
    or (p_error is not null and p_error !~ '^[A-Z0-9_]{1,64}$')
    or (p_provider_message_id is not null and length(p_provider_message_id) > 200)
  then raise exception 'VALIDATION_FAILED'; end if;
  select n.attempts into row_attempts from public.care_journey_notifications n
  where n.id = p_id and n.status = 'sending' for update;
  if not found then raise exception 'INVALID_TRANSITION'; end if;
  final_status := case
    when p_outcome = 'retry' and row_attempts >= 5 then 'failed'
    when p_outcome = 'retry' then 'pending'
    else p_outcome end;
  update public.care_journey_notifications n set
    status = final_status,
    claimed_at = null,
    sent_at = case when final_status = 'sent' then clock_timestamp() end,
    provider_message_id = case when final_status = 'sent' then p_provider_message_id else n.provider_message_id end,
    last_error = case when final_status = 'sent' then null else p_error end,
    -- Back off 1, 4, 9, 16 minutes.
    available_at = case when final_status = 'pending'
      then clock_timestamp() + make_interval(mins => row_attempts * row_attempts) else n.available_at end
  where n.id = p_id;
  return final_status;
end $$;
revoke all on function public.care_finish_journey_notification(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.care_finish_journey_notification(uuid,text,text,text) to service_role;
