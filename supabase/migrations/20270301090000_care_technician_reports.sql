begin;

-- A customer reports their technician to Skycar (D-065). Kept apart from the journey on purpose: no event, no revision, no notification
-- and no message, so nothing a technician can open changes. This script only adds: no existing function, trigger, table or check is changed.
create table public.care_technician_reports (
  id uuid primary key,
  journey_id uuid not null references public.care_journeys(id) on delete restrict,
  expert_id uuid not null references public.care_experts(id) on delete restrict,
  reason text not null check (reason in ('behaviour', 'sexual', 'discrimination', 'safety', 'contact', 'payment', 'other')),
  details text not null check (length(details) <= 2000 and (reason <> 'other' or length(details) >= 3)),
  created_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz,
  closed_by uuid references auth.users(id) on delete restrict,
  -- What Skycar did about it. Only staff see it.
  note text check (length(note) between 3 and 2000),
  check ((closed_at is null) = (closed_by is null) and (closed_at is null) = (note is null))
);
create index care_technician_reports_open_idx on public.care_technician_reports(created_at) where closed_at is null;
create index care_technician_reports_expert_idx on public.care_technician_reports(expert_id);
create index care_technician_reports_journey_idx on public.care_technician_reports(journey_id, created_at);
alter table public.care_technician_reports enable row level security;
revoke all on public.care_technician_reports from public, anon, authenticated, service_role;

-- The customer of this booking, signed in (p_actor) or in the browser the booking was made in (p_guest_key), about a technician who
-- priced it. Sending the same report again (same p_key) saves it once.
create function public.care_report_technician(p_actor uuid, p_guest_key uuid, p_key uuid, p_id uuid, p_expert uuid, p_reason text, p_details text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  prior public.care_technician_reports;
begin
  if p_key is null or p_reason is null or p_details is null then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  if (p_actor is null) = (p_guest_key is null)
    or not (exists (select 1 from public.care_requests where id = p_id and customer_id = p_actor)
      or exists (select 1 from public.care_guest_requests where id = p_id and idempotency_key = p_guest_key)) then
    raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  perform 1 from public.care_journeys where id = p_id for no key update;
  if not exists (select 1 from public.care_reviewed_quotes where journey_id = p_id and expert_id = p_expert) then
    raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  select * into prior from public.care_technician_reports where id = p_key;
  if found then
    if (prior.journey_id, prior.expert_id, prior.reason, prior.details) is distinct from (p_id, p_expert, p_reason, p_details) then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT'; end if;
    return jsonb_build_object('saved', true);
  end if;
  if (select count(*) from public.care_technician_reports where journey_id = p_id and created_at > clock_timestamp() - interval '1 day') >= 5 then
    raise exception using errcode = 'P0001', message = 'REPORT_LIMIT'; end if;
  insert into public.care_technician_reports(id, journey_id, expert_id, reason, details) values (p_key, p_id, p_expert, p_reason, p_details);
  return jsonb_build_object('saved', true);
end $$;

-- For Skycar staff: every open report, oldest first, then the 20 closed last.
create function public.care_technician_reports_list(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  return jsonb_build_object(
    'open', (select count(*) from public.care_technician_reports where closed_at is null),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'request_id', r.journey_id, 'expert_id', r.expert_id, 'technician', e.business_name, 'reason', r.reason,
        'details', r.details, 'reported_at', r.created_at, 'closed_at', r.closed_at, 'note', r.note,
        'others', (select count(*) - 1 from public.care_technician_reports o where o.expert_id = r.expert_id))
        order by r.closed_at is not null, r.closed_at desc, r.created_at, r.id), '[]'::jsonb)
      from (select * from public.care_technician_reports where closed_at is null
        union all (select * from public.care_technician_reports where closed_at is not null order by closed_at desc limit 20)) r
      join public.care_experts e on e.id = r.expert_id));
end $$;

-- Staff close a report with what they did. Closing it again changes nothing.
create function public.care_technician_report_close(p_actor uuid, p_id uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_note is null or length(btrim(p_note)) not between 3 and 2000 then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  update public.care_technician_reports set closed_at = clock_timestamp(), closed_by = p_actor, note = btrim(p_note) where id = p_id and closed_at is null;
  if found then
    insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
      values (p_actor, 'care.technician_report_closed', 'technician_report', p_id::text, '{}'::jsonb);
  elsif not exists (select 1 from public.care_technician_reports where id = p_id) then
    raise exception using errcode = 'P0001', message = 'NOT_FOUND';
  end if;
  return public.care_technician_reports_list(p_actor);
end $$;

revoke all on function public.care_report_technician(uuid, uuid, uuid, uuid, uuid, text, text), public.care_technician_reports_list(uuid),
  public.care_technician_report_close(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.care_report_technician(uuid, uuid, uuid, uuid, uuid, text, text), public.care_technician_reports_list(uuid),
  public.care_technician_report_close(uuid, uuid, text) to service_role;
commit;
