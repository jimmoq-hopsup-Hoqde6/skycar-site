begin;

-- Finishing the job on the day (Marcel, 24 December 2026, D-020). Once the technician is done, the customer presses
-- "Finish job" or asks for the technician to come back. If they do neither by the end of that day in Adelaide, the job
-- finishes by itself. The app only calls care_finish_unanswered while AUTO_FINISH_JOBS is switched on.

-- The end of the day the customer has to answer. Work finished from 8 pm gets the next day as well.
create function public.care_answer_due(p_at timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select (((p_at at time zone 'Australia/Adelaide') + interval '4 hours')::date + 1)::timestamp at time zone 'Australia/Adelaide'
$$;
revoke all on function public.care_answer_due(timestamptz) from public, anon, authenticated, service_role;

-- One row while a finished job waits for the customer's answer and may finish by itself.
create table public.care_finish_deadlines (
  journey_id uuid primary key references public.care_journeys(id) on delete cascade,
  due_at timestamptz not null
);
create index care_finish_deadlines_due_idx on public.care_finish_deadlines(due_at);
alter table public.care_finish_deadlines enable row level security;
revoke all on public.care_finish_deadlines from public, anon, authenticated, service_role;
grant select on public.care_finish_deadlines to service_role;

-- Add to whatever these checks allow now, so values from other migrations are kept.
do $$
declare
  item record;
  allowed text;
begin
  for item in select * from (values
    ('care_journey_events', 'care_journey_events_type_check', '(%s) or type = ''completion_auto_confirmed'''),
    ('care_journey_notifications', 'care_journey_notifications_kind_check', '(%s) or kind in (''finish_reminder'', ''finished_automatically'')'),
    -- The reminder isn't about one event, so it doesn't clash with the email that says the work is done.
    ('care_journey_notifications', 'care_journey_notifications_recipient_check', 'case kind when ''finish_reminder'' then expert_id is null and event_id is null else (%s) end')
  ) as v(tab, con, extended) loop
    select pg_get_expr(c.conbin, c.conrelid) into strict allowed from pg_constraint c
      where c.conrelid = format('public.%I', item.tab)::regclass and c.conname = item.con;
    execute format('alter table public.%I drop constraint %I, add constraint %I check (%s)', item.tab, item.con, item.con, format(item.extended, allowed));
  end loop;
end $$;

-- Starts when the technician finishes the job or a fix visit, and stops as soon as the customer answers.
create function public.care_track_finish_answer() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  at_time timestamptz := clock_timestamp();
  due timestamptz := public.care_answer_due(at_time);
begin
  delete from public.care_finish_deadlines where journey_id = new.id;
  update public.care_journey_notifications set status = 'skipped', last_error = 'ANSWERED'
    where journey_id = new.id and kind = 'finish_reminder' and status = 'pending';
  if new.completion_review_state is distinct from 'awaiting_review' then return null; end if;
  -- After Skycar support had to step in, only the customer's own answer finishes the job, and staff follow it up.
  if exists (select 1 from public.care_work_problems where journey_id = new.id and outcome = 'settled') then return null; end if;
  insert into public.care_finish_deadlines(journey_id, due_at) values (new.id, due);
  -- 6 pm, or an hour after the work was done if that is later.
  insert into public.care_journey_notifications(journey_id, kind, available_at)
    values (new.id, 'finish_reminder', greatest(due - interval '6 hours', at_time + interval '1 hour'));
  return null;
end $$;
revoke all on function public.care_track_finish_answer() from public, anon, authenticated, service_role;
create trigger care_track_finish_answer after update on public.care_journeys
  for each row when (new.completion_review_state is distinct from old.completion_review_state)
  execute function public.care_track_finish_answer();

-- A refund ends the wait as well.
create function public.care_refund_ends_finish_answer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.care_journey_notifications set status = 'skipped', last_error = 'REFUNDED'
    where journey_id = new.journey_id and kind = 'finish_reminder' and status = 'pending';
  return null;
end $$;
revoke all on function public.care_refund_ends_finish_answer() from public, anon, authenticated, service_role;
create trigger care_refund_ends_finish_answer after update of status on public.care_payments
  for each row when (new.status in ('refunding', 'refunded') and old.status is distinct from new.status)
  execute function public.care_refund_ends_finish_answer();

-- Jobs whose day has ended. Anything more than two days late stays for the customer or staff, so switching this on
-- never finishes a backlog of old jobs.
create function public.care_unanswered_jobs(p_limit integer) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select d.journey_id from public.care_finish_deadlines d
  where d.due_at <= clock_timestamp() and d.due_at > clock_timestamp() - interval '2 days'
    and exists (select 1 from public.care_payment_summary(d.journey_id) p where p.status = 'held')
  order by d.due_at, d.journey_id limit least(greatest(p_limit, 0), 100)
$$;

-- Finishes one of those jobs, as if the customer had. False when they answered, reported a problem or were refunded.
create function public.care_finish_unanswered(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  journey public.care_journeys;
  at_time timestamptz;
  event_id bigint;
begin
  select * into journey from public.care_journeys where id = p_id for update;
  at_time := clock_timestamp();
  if not found or journey.state <> 'completed' or journey.completion_review_state is distinct from 'awaiting_review'
    or not exists (select 1 from public.care_finish_deadlines d where d.journey_id = p_id and d.due_at <= at_time and d.due_at > at_time - interval '2 days')
    or exists (select 1 from public.care_work_problems w where w.journey_id = p_id and w.status <> 'closed')
    or not exists (select 1 from public.care_payment_summary(p_id) p where p.status = 'held') then
    return false; end if;
  update public.care_journeys set completion_review_state = 'confirmed', revision = revision + 1, updated_at = at_time where id = p_id;
  insert into public.care_journey_events(journey_id, type, occurred_at) values (p_id, 'completion_auto_confirmed', at_time) returning id into event_id;
  insert into public.care_journey_notifications(event_id, journey_id, kind) values (event_id, p_id, 'finished_automatically');
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (null, 'care.finish_unanswered', 'care_journey', p_id::text, '{}'::jsonb);
  return true;
end $$;

revoke all on function public.care_unanswered_jobs(integer), public.care_finish_unanswered(uuid) from public, anon, authenticated;
grant execute on function public.care_unanswered_jobs(integer), public.care_finish_unanswered(uuid) to service_role;

commit;
