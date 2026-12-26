begin;

-- How long a customer waits, and what happens when nobody answers (docs/WAITING.md, D-030).
--
-- 1. care_waits: one row while a request waits for its first quote, and one while a chosen quote waits for its booking to be
--    confirmed. due_at is the time shown to the customer. It counts only from 8 am to 6 pm, Adelaide time.
-- 2. The first wait queues an email that says the request is saved and the page can be closed.
-- 3. A saved technician now has 2 of those hours alone with the job, not 24.
-- 4. The scheduled call reminds technicians halfway, and tells staff and the customer when a wait is over its time.
-- This script only adds: no existing function or trigger is replaced. It extends two checks on care_journey_notifications.

create function public.care_daytime_add(p_from timestamptz, p_minutes integer) returns timestamptz
language plpgsql stable security invoker set search_path = '' as $$
declare
  opens constant time := '08:00';
  closes constant time := '18:00';
  at_time timestamp := p_from at time zone 'Australia/Adelaide';
  remaining interval := make_interval(mins => p_minutes);
begin
  if p_minutes is null or p_minutes not between 0 and 6000 or p_from is null then raise exception 'VALIDATION_FAILED'; end if;
  loop
    if at_time::time < opens then at_time := at_time::date + opens;
    elsif at_time::time >= closes then at_time := at_time::date + 1 + opens; end if;
    if at_time + remaining <= at_time::date + closes then
      return (at_time + remaining) at time zone 'Australia/Adelaide';
    end if;
    remaining := remaining - ((at_time::date + closes) - at_time);
    at_time := at_time::date + 1 + opens;
  end loop;
end $$;

create table public.care_waits (
  journey_id uuid not null references public.care_journeys(id) on delete cascade,
  kind text not null check (kind in ('quote', 'booking')),
  -- Only the customer's saved technician has been asked so far.
  asked_first boolean not null default false,
  started_at timestamptz not null default clock_timestamp(),
  remind_at timestamptz not null,
  due_at timestamptz not null,
  reminded_at timestamptz,
  -- Set once Skycar staff have been told that it is late.
  chased_at timestamptz,
  primary key (journey_id, kind)
);
create index care_waits_open_idx on public.care_waits(started_at) where chased_at is null;
alter table public.care_waits enable row level security;
revoke all on public.care_waits from public, anon, authenticated, service_role;
grant select on public.care_waits to service_role;

-- Add to whatever these checks allow now, so values from other migrations are kept.
do $$
declare
  item record;
  allowed text;
begin
  for item in select * from (values
    ('care_journey_notifications_kind_check', '(%s) or kind in (''request_sent'', ''quote_late'', ''booking_late'')'),
    ('care_journey_notifications_recipient_check', 'case when kind in (''request_sent'', ''quote_late'', ''booking_late'') then expert_id is null and event_id is null else (%s) end')
  ) as v(con, extended) loop
    select pg_get_expr(c.conbin, c.conrelid) into strict allowed from pg_constraint c
      where c.conrelid = 'public.care_journey_notifications'::regclass and c.conname = item.con;
    execute format('alter table public.care_journey_notifications drop constraint %I, add constraint %I check (%s)', item.con, item.con, format(item.extended, allowed));
  end loop;
end $$;

create function public.care_saved_technician_time() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.asked_first_until := public.care_daytime_add(clock_timestamp(), 120);
  return new;
end $$;
create trigger care_saved_technician_time before update of asked_first_until on public.care_job_dispatches
  for each row when (old.asked_first_until is null and new.asked_first_until is not null)
  execute function public.care_saved_technician_time();

-- The wait for a quote starts when the job goes out. It starts again only when a saved technician's turn ends.
create function public.care_start_quote_wait() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  at_time timestamptz := clock_timestamp();
  first boolean := new.status = 'first';
  minutes integer := case when first then 120 else 60 end;
begin
  insert into public.care_waits(journey_id, kind, asked_first, started_at, remind_at, due_at)
    values (new.request_id, 'quote', first, at_time, public.care_daytime_add(at_time, minutes / 2),
      case when first then new.asked_first_until else public.care_daytime_add(at_time, minutes) end)
    on conflict (journey_id, kind) do nothing;
  if found then
    insert into public.care_journey_notifications(journey_id, kind) values (new.request_id, 'request_sent');
  elsif not first then
    update public.care_waits set asked_first = false, started_at = at_time, remind_at = public.care_daytime_add(at_time, minutes / 2),
      due_at = public.care_daytime_add(at_time, minutes), reminded_at = null, chased_at = null
      where journey_id = new.request_id and kind = 'quote' and asked_first;
  end if;
  return null;
end $$;
create trigger care_start_quote_wait after update of status on public.care_job_dispatches
  for each row when (new.status in ('first', 'sent', 'short') and old.status is distinct from new.status)
  execute function public.care_start_quote_wait();

-- Cleaning prices can be ready at once (20270121090000). That customer isn't told to wait for a quote.
create function public.care_prices_end_quote_wait() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.care_journey_notifications n where n.journey_id = new.journey_id and n.kind = 'request_sent' and n.status = 'pending';
  return null;
end $$;
create trigger care_prices_end_quote_wait after insert on public.care_journey_events
  for each row when (new.type = 'prices_ready') execute function public.care_prices_end_quote_wait();

create function public.care_start_booking_wait() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  at_time timestamptz := clock_timestamp();
  due timestamptz := public.care_daytime_add(at_time, 60);
begin
  insert into public.care_waits(journey_id, kind, started_at, remind_at, due_at) values (new.id, 'booking', at_time, due, due)
    on conflict (journey_id, kind) do update set started_at = excluded.started_at, remind_at = excluded.remind_at,
      due_at = excluded.due_at, reminded_at = null, chased_at = null;
  return null;
end $$;
create trigger care_start_booking_wait after update of state on public.care_journeys
  for each row when (new.state = 'booking_requested' and old.state is distinct from new.state)
  execute function public.care_start_booking_wait();

-- Technicians who haven't answered a job that is halfway to its time and has no quote. Each job is returned once.
create function public.care_quote_reminders(p_limit integer) returns table (journey_id uuid, expert_id uuid, email text, service text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'VALIDATION_FAILED'; end if;
  return query
  with due as (
    select w.journey_id from public.care_waits w join public.care_journeys j on j.id = w.journey_id
    where w.kind = 'quote' and w.reminded_at is null and w.chased_at is null and w.remind_at <= clock_timestamp()
      and w.started_at > clock_timestamp() - interval '2 days' and j.state = 'review' and j.expert_id is null
    order by w.remind_at limit p_limit for update of w skip locked
  ), marked as (
    update public.care_waits w set reminded_at = clock_timestamp() from due
      where w.journey_id = due.journey_id and w.kind = 'quote' returning w.journey_id
  )
  select m.journey_id, i.expert_id, u.email::text, coalesce(r.service, g.payload->>'service')
  from marked m
  join public.care_technician_invitations i on i.journey_id = m.journey_id and i.active
  join public.care_experts e on e.id = i.expert_id and e.active
  join public.care_technician_accounts a on a.expert_id = i.expert_id and a.active
  join auth.users u on u.id = a.user_id
  left join public.care_requests r on r.id = m.journey_id
  left join public.care_guest_requests g on g.id = m.journey_id
  where u.email is not null;
end $$;

-- Waits that are over their time, or have no technician at all, and that staff haven't been told about.
create function public.care_overdue_waits(p_limit integer) returns table (journey_id uuid, kind text, started_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select w.journey_id, w.kind, w.started_at
  from public.care_waits w
  join public.care_journeys j on j.id = w.journey_id
  left join public.care_job_dispatches d on d.request_id = w.journey_id
  where w.chased_at is null and w.started_at > clock_timestamp() - interval '14 days' and (
    (w.kind = 'booking' and j.state = 'booking_requested' and w.due_at <= clock_timestamp())
    or (w.kind = 'quote' and j.state = 'review' and d.status in ('sent', 'short') and (w.due_at <= clock_timestamp()
      or (public.care_daytime_add(w.started_at, 0) <= clock_timestamp() and not exists (
        select 1 from public.care_technician_invitations i where i.journey_id = w.journey_id and i.active)))))
  order by w.started_at limit least(greatest(coalesce(p_limit, 25), 1), 50);
$$;

-- Staff have been told, so tell the customer too. started_at stops an answer about an earlier wait.
create function public.care_wait_chased(p_journey uuid, p_kind text, p_started_at timestamptz) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.care_waits w set chased_at = clock_timestamp()
    where w.journey_id = p_journey and w.kind = p_kind and w.started_at = p_started_at and w.chased_at is null
      and exists (select 1 from public.care_journeys j where j.id = p_journey
        and j.state = case p_kind when 'quote' then 'review' else 'booking_requested' end);
  if not found then return false; end if;
  insert into public.care_journey_notifications(journey_id, kind) values (p_journey, p_kind || '_late');
  return true;
end $$;

revoke all on function public.care_saved_technician_time(), public.care_start_quote_wait(), public.care_start_booking_wait(), public.care_prices_end_quote_wait()
  from public, anon, authenticated, service_role;
revoke all on function public.care_daytime_add(timestamptz, integer), public.care_quote_reminders(integer),
  public.care_overdue_waits(integer), public.care_wait_chased(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.care_daytime_add(timestamptz, integer), public.care_quote_reminders(integer),
  public.care_overdue_waits(integer), public.care_wait_chased(uuid, text, timestamptz) to service_role;
commit;
