-- Problems with completed work (#183). Owner's rule (7 Dec 2026):
--   1st report on a job -> the customer and the same technician rebook a visit to fix the work.
--   2nd report          -> a support ticket for the Skycar support team, handled in person.
-- Money stays held the whole time; it is released only when both sides have confirmed the work.
--
-- Each report is tracked automatically from the existing 'completion_issue_reported' event, so the
-- customer review command (care_customer_completion_review_command) is not re-created.
-- Service role only. Random ids, so no new sequence.

create table public.care_completion_followups (
  id uuid primary key default gen_random_uuid(),
  journey_id uuid not null references public.care_journeys(id),
  event_id bigint not null unique references public.care_journey_events(id),
  round integer not null check (round between 1 and 20),
  kind text not null check (kind in ('fix_visit','support_ticket')),
  status text not null default 'open' check (status in ('open','resolved')),
  issue_details text not null check (length(issue_details) between 10 and 2000),
  resolution_note text check (resolution_note is null or length(btrim(resolution_note)) between 3 and 2000),
  created_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz,
  unique (journey_id, round),
  check ((status = 'resolved') = (resolved_at is not null and resolution_note is not null)),
  check ((round = 1) = (kind = 'fix_visit'))
);
create index care_completion_followups_open_idx on public.care_completion_followups(created_at) where status = 'open';

alter table public.care_completion_followups enable row level security;
revoke all on public.care_completion_followups from public, anon, authenticated;
grant select, update on public.care_completion_followups to service_role;

create function public.care_completion_followup_record()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  previous integer;
  details text;
begin
  if new.type <> 'completion_issue_reported' then return new; end if;
  -- The journey row is already locked by the review command that inserted this event.
  select count(*) into previous from public.care_completion_followups where journey_id = new.journey_id;
  select completion_issue_details into details from public.care_journeys where id = new.journey_id;
  if details is null or length(details) < 10 then details := 'The customer reported a problem with the completed work.'; end if;
  insert into public.care_completion_followups(journey_id, event_id, round, kind, issue_details)
  values (new.journey_id, new.id, previous + 1, case when previous = 0 then 'fix_visit' else 'support_ticket' end, left(details, 2000))
  on conflict (event_id) do nothing;
  return new;
end $$;
revoke all on function public.care_completion_followup_record() from public, anon, authenticated, service_role;

create trigger care_completion_followup_record
after insert on public.care_journey_events
for each row execute function public.care_completion_followup_record();

-- Operations marks a follow-up resolved, with a short note of what was agreed.
-- Security invoker (like the other journey commands): it runs as the calling service role, so the
-- current_user check is meaningful.
create function public.care_completion_followup_resolve(p_actor uuid, p_id uuid, p_note text)
returns text language plpgsql security invoker set search_path = '' as $$
begin
  if current_user <> 'service_role' then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_note is null or length(btrim(p_note)) not between 3 and 2000 then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  update public.care_completion_followups set status = 'resolved', resolved_at = clock_timestamp(), resolution_note = btrim(p_note)
  where id = p_id and status = 'open';
  if not found then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
  values (p_actor, 'care.completion_followup_resolved', 'care_completion_followup', p_id::text, '{}'::jsonb);
  return 'resolved';
end $$;
revoke all on function public.care_completion_followup_resolve(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.care_completion_followup_resolve(uuid, uuid, text) to service_role;
