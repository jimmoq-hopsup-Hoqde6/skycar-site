begin;

-- Optional: a technician's own Google Calendar (docs/TECHNICIAN_CALENDAR.md). Their busy times become blocked times,
-- and their Skycar jobs are added to a separate "Skycar jobs" calendar. Off until GOOGLE_CALENDAR is set.
-- Only start and finish times are kept: Google never tells Skycar what an event is.
-- New tables and functions only. No existing function, trigger or check is replaced.

create table public.care_google_calendars (
  expert_id uuid primary key references public.care_experts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  -- A new one for each connection, so work begun before a disconnect or reconnect can't be saved after it.
  connection uuid not null default gen_random_uuid(),
  -- Google's key for this technician, encrypted by the app. Null for the practice calendar.
  token text check (length(token) between 20 and 4000),
  practice boolean not null,
  calendar_id text check (length(calendar_id) between 1 and 1024),
  status text not null default 'connected' check (status in ('connected', 'reconnect')),
  connected_at timestamptz not null default clock_timestamp(),
  checked_at timestamptz,   -- last time Google was read
  claimed_at timestamptz,   -- a check is running
  tried_at timestamptz,     -- last check begun, so one that keeps failing waits its turn
  check (practice = (token is null))
);
create table public.care_google_calendar_events (
  expert_id uuid not null references public.care_google_calendars(expert_id) on delete cascade,
  job_id uuid not null references public.care_journeys(id) on delete cascade,
  kind text not null check (kind in ('booking', 'fix')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  primary key (expert_id, job_id, kind)
);
alter table public.care_google_calendars enable row level security;
alter table public.care_google_calendar_events enable row level security;
revoke all on public.care_google_calendars, public.care_google_calendar_events from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.care_google_calendars, public.care_google_calendar_events to service_role;

-- Null when not connected. Never returns the token.
create function public.care_google_calendar_status(p_actor uuid) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare expert uuid := public.care_technician_own_expert(p_actor);
begin
  return (select jsonb_build_object('status', g.status, 'practice', g.practice, 'checked_at', g.checked_at)
    from public.care_google_calendars g where g.expert_id = expert and g.user_id = p_actor);
end $$;

create function public.care_google_calendar_connect(p_actor uuid, p_token text) returns void
language plpgsql volatile security invoker set search_path = '' as $$
declare expert uuid := public.care_technician_own_expert(p_actor);
begin
  insert into public.care_google_calendars(expert_id, user_id, token, practice) values (expert, p_actor, p_token, p_token is null)
    on conflict (expert_id) do update set user_id = excluded.user_id, token = excluded.token, practice = excluded.practice,
      connection = gen_random_uuid(), status = 'connected', connected_at = clock_timestamp(), checked_at = null, claimed_at = null, tried_at = null;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.google_calendar_connected', 'care_expert', expert::text, jsonb_build_object('practice', p_token is null));
end $$;

-- Forgets everything that came from Google, and returns the token so the app can cancel it with Google.
create function public.care_google_calendar_disconnect(p_actor uuid) returns text
language plpgsql volatile security invoker set search_path = '' as $$
declare expert uuid := public.care_technician_own_expert(p_actor); old_token text;
begin
  delete from public.care_google_calendars where expert_id = expert returning token into old_token;
  if not found then return null; end if;
  delete from public.care_technician_busy_times where expert_id = expert and source = 'google';
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.google_calendar_disconnected', 'care_expert', expert::text, '{}'::jsonb);
  return old_token;
end $$;

-- Calendars due a check, oldest first, each to one caller at a time: all those not checked for eight minutes, or
-- the given technician's own right away. With each: which job events to write and which to take away.
create function public.care_google_calendar_claim(p_limit integer, p_actor uuid default null)
returns table (expert_id uuid, user_id uuid, connection uuid, token text, practice boolean, calendar_id text, jobs jsonb)
language plpgsql volatile security invoker set search_path = '' as $$
#variable_conflict use_column
begin
  if current_user <> 'service_role' then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_limit is null or p_limit not between 1 and 50 then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  return query
  with due as (
    select g.expert_id from public.care_google_calendars g
    join public.care_technician_accounts a on a.expert_id = g.expert_id and a.user_id = g.user_id and a.active
    join public.care_experts e on e.id = g.expert_id and e.active
    where g.status = 'connected' and (g.claimed_at is null or g.claimed_at < clock_timestamp() - interval '3 minutes')
      and (g.user_id = p_actor or (p_actor is null and (g.checked_at is null or g.checked_at < clock_timestamp() - interval '8 minutes')))
    order by g.tried_at nulls first, g.expert_id limit p_limit for update of g skip locked
  ), claimed as (
    update public.care_google_calendars g set claimed_at = clock_timestamp(), tried_at = clock_timestamp() from due where g.expert_id = due.expert_id returning g.*
  )
  select c.expert_id, c.user_id, c.connection, c.token, c.practice, c.calendar_id, coalesce((
    select jsonb_agg(jsonb_build_object('id', w.job_id, 'kind', w.kind, 'service', w.service, 'postcode', w.postcode,
      'starts_at', w.starts_at, 'ends_at', w.ends_at, 'action', w.action, 'known', w.known) order by w.starts_at, w.job_id)
    from (
      -- Booked work that isn't in the calendar yet, or has moved.
      select t.job_id, t.kind, t.service, t.postcode, t.starts_at, t.ends_at, 'put' as action, v.job_id is not null as known
      from (
        select j.id as job_id, 'booking' as kind, coalesce(r.service, gr.payload->>'service') as service, j.customer_details->>'postcode' as postcode, j.starts_at, j.ends_at
          from public.care_journeys j left join public.care_requests r on r.id = j.account_request_id left join public.care_guest_requests gr on gr.id = j.guest_request_id
          where j.expert_id = c.expert_id and j.state in ('scheduled', 'in_progress', 'cancellation_requested') and j.ends_at > clock_timestamp()
        union all
        select p.journey_id, 'fix', coalesce(r.service, gr.payload->>'service'), j.customer_details->>'postcode', p.starts_at, p.ends_at
          from public.care_work_problems p join public.care_journeys j on j.id = p.journey_id
          left join public.care_requests r on r.id = j.account_request_id left join public.care_guest_requests gr on gr.id = j.guest_request_id
          where j.expert_id = c.expert_id and p.status = 'booked' and p.ends_at > clock_timestamp()
      ) t left join public.care_google_calendar_events v on v.expert_id = c.expert_id and v.job_id = t.job_id and v.kind = t.kind
      where v.job_id is null or v.starts_at <> t.starts_at or v.ends_at <> t.ends_at
      union all
      -- Work that was called off before it happened.
      select v.job_id, v.kind, null, null, v.starts_at, v.ends_at, 'remove', true
      from public.care_google_calendar_events v join public.care_journeys j on j.id = v.job_id
      where v.expert_id = c.expert_id and v.ends_at > clock_timestamp() and case v.kind
        when 'booking' then j.state = 'cancelled' or j.expert_id is distinct from c.expert_id
        else j.expert_id is distinct from c.expert_id or not exists (select 1 from public.care_work_problems p
          where p.journey_id = v.job_id and (p.status = 'booked' or p.outcome = 'fixed')) end
    ) w), '[]'::jsonb)
  from claimed c;
end $$;

-- Saves one check. p_busy null means Google couldn't be read: the last known busy times stay, so nobody is
-- double-booked by a hiccup. p_jobs are the events that were really written or removed.
create function public.care_google_calendar_save(p_connection uuid, p_status text, p_calendar_id text, p_new_calendar boolean, p_busy jsonb, p_jobs jsonb)
returns boolean
language plpgsql volatile security invoker set search_path = '' as $$
declare expert uuid;
begin
  if current_user <> 'service_role' then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  select expert_id into expert from public.care_google_calendars where connection = p_connection;
  if not found then return false; end if;
  -- As when hours or blocks change: a booking being confirmed sees all of the new times or none.
  perform pg_advisory_xact_lock(hashtextextended('care:technician-availability-schedule:' || expert::text, 0));
  update public.care_google_calendars set status = p_status, calendar_id = coalesce(p_calendar_id, calendar_id), claimed_at = null,
      checked_at = case when p_busy is null then checked_at else clock_timestamp() end
    where connection = p_connection;
  if not found then return false; end if;
  if p_busy is not null then
    delete from public.care_technician_busy_times where expert_id = expert and source = 'google';
    insert into public.care_technician_busy_times(id, expert_id, source, starts_at, ends_at)
      select gen_random_uuid(), expert, 'google', b.starts_at, b.ends_at
      from jsonb_to_recordset(p_busy) as b(starts_at timestamptz, ends_at timestamptz) where b.ends_at > b.starts_at;
  end if;
  if p_new_calendar then delete from public.care_google_calendar_events where expert_id = expert; end if;
  delete from public.care_google_calendar_events v using jsonb_to_recordset(p_jobs) as w(id uuid, kind text, action text)
    where v.expert_id = expert and v.job_id = w.id and v.kind = w.kind and w.action = 'remove';
  insert into public.care_google_calendar_events(expert_id, job_id, kind, starts_at, ends_at)
    select expert, w.id, w.kind, w.starts_at, w.ends_at
    from jsonb_to_recordset(p_jobs) as w(id uuid, kind text, action text, starts_at timestamptz, ends_at timestamptz) where w.action = 'put'
    on conflict (expert_id, job_id, kind) do update set starts_at = excluded.starts_at, ends_at = excluded.ends_at;
  return true;
end $$;

revoke all on function public.care_google_calendar_status(uuid), public.care_google_calendar_connect(uuid, text), public.care_google_calendar_disconnect(uuid),
  public.care_google_calendar_claim(integer, uuid), public.care_google_calendar_save(uuid, text, text, boolean, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.care_google_calendar_status(uuid), public.care_google_calendar_connect(uuid, text), public.care_google_calendar_disconnect(uuid),
  public.care_google_calendar_claim(integer, uuid), public.care_google_calendar_save(uuid, text, text, boolean, jsonb, jsonb) to service_role;

commit;
