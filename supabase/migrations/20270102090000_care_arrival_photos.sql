-- Before photos (Marcel, 2026-12-23): every job needs photos of the car on arrival before work can start, just as it
-- already needs photos of the finished work before it can be completed. The photos are private files; this keeps
-- their verified sizes and hashes. Jobs already in progress or completed have none and carry on as they are.
alter table public.care_journeys add column arrival_evidence jsonb
  check (arrival_evidence is null or (jsonb_typeof(arrival_evidence) = 'array' and jsonb_array_length(arrival_evidence) between 1 and 3));

-- Without p_evidence: may this person save before photos for this job now? With it: record the saved photos, once.
-- For the technician on the job, or Skycar staff. Photos can be taken from one hour before the appointment.
create function public.care_arrival_photos(p_actor uuid, p_id uuid, p_evidence jsonb default null) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  journey public.care_journeys;
  snapshot jsonb;
begin
  if current_user <> 'service_role' or p_actor is null or p_id is null then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    snapshot := public.care_technician_read(p_actor, p_id);
    if snapshot->'job'->>'access' is distinct from 'selected' then
      raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  end if;
  -- A Garage car that was removed or changed hands stops new work, as it does when starting.
  if exists (select 1 from public.care_requests r join public.vehicles v on v.id = r.vehicle_id
    where r.id = p_id and (v.owner_id is distinct from r.customer_id or v.archived_at is not null)) then
    raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;

  select * into journey from public.care_journeys where id = p_id for update;
  if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  -- A repeated start sends the same photos again, possibly after the job has moved on.
  if p_evidence is not null and journey.arrival_evidence is not null then
    if journey.arrival_evidence <> p_evidence then raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT'; end if;
    return true;
  end if;
  if journey.state <> 'scheduled' or journey.starts_at is null or journey.starts_at - interval '1 hour' > clock_timestamp() then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  if p_evidence is null then return true; end if;

  if jsonb_typeof(p_evidence) <> 'array' or jsonb_array_length(p_evidence) not between 1 and 3 or exists (
    select 1 from jsonb_array_elements(p_evidence) with ordinality as photo(value, slot)
    where jsonb_typeof(value) <> 'object'
      or not coalesce(value->'slot' = to_jsonb(slot)
        and value->>'mime_type' in ('image/jpeg', 'image/png', 'image/webp')
        and jsonb_typeof(value->'size_bytes') = 'number' and value->>'size_bytes' ~ '^[0-9]{3,6}$'
        and value->>'sha256' ~ '^[0-9a-f]{64}$', false)
      or (case when jsonb_typeof(value) = 'object' then value - array['slot', 'mime_type', 'size_bytes', 'sha256'] else '{}'::jsonb end) <> '{}'::jsonb
  ) then
    raise exception using errcode = 'P0001', message = 'ARRIVAL_PHOTOS_REQUIRED'; end if;
  update public.care_journeys set arrival_evidence = p_evidence, updated_at = clock_timestamp() where id = p_id;
  return true;
end $$;
revoke all on function public.care_arrival_photos(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.care_arrival_photos(uuid, uuid, jsonb) to service_role;

-- The rule itself. It covers every way a job can start, including staff recording it.
create function public.care_journey_start_requires_arrival_photos() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  raise exception using errcode = 'P0001', message = 'ARRIVAL_PHOTOS_REQUIRED';
end $$;
revoke all on function public.care_journey_start_requires_arrival_photos() from public, anon, authenticated, service_role;
create trigger care_journey_start_requires_arrival_photos before update of state on public.care_journeys
  for each row when (old.state = 'scheduled' and new.state = 'in_progress' and new.arrival_evidence is null)
  execute function public.care_journey_start_requires_arrival_photos();
