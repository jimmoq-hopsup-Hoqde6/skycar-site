begin;

-- Which jobs need the technician's before and after photos (Marcel, 2027-01-01, D-019).
-- Every repair and paint job, "Something else" included: always, and on a return visit to fix a problem too.
-- Cleaning and detailing: optional, because there are too many angles. The technician can still add them.
create function public.care_job_fewest_photos(p_journey uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select case when coalesce(
    (select r.service from public.care_requests r where r.id = p_journey),
    (select g.payload->>'service' from public.care_guest_requests g where g.id = p_journey)) = 'cleaning' then 0 else 1 end
$$;
revoke all on function public.care_job_fewest_photos(uuid) from public, anon, authenticated;
grant execute on function public.care_job_fewest_photos(uuid) to service_role;

-- Starting work. The trigger from 20270102090000 stays as it is and still fires for every start without photos.
create or replace function public.care_journey_start_requires_arrival_photos() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.care_job_fewest_photos(new.id) = 0 then return new; end if;
  raise exception using errcode = 'P0001', message = 'ARRIVAL_PHOTOS_REQUIRED';
end $$;

-- Finishing work, by the technician or by staff, and the customer's sign-off after it. Only the smallest number of
-- photos changes, so the functions are patched where they stand and keep what other scripts changed in them.
do $patch$
declare
  item record;
  definition text;
begin
  for item in select * from (values
    ('public.care_technician_work_command(uuid,uuid,text,uuid,jsonb)', $$jsonb_array_length(p_payload->'evidence') not between 1 and 3$$),
    ('public.care_journey_command(text,uuid,uuid,uuid,uuid,jsonb)', $$jsonb_array_length(p_payload->'evidence') not between 1 and 3$$),
    ('public.care_customer_completion_review_command(uuid,uuid,uuid,text,uuid,jsonb)', $$jsonb_array_length(journey.completion_evidence) not between 1 and 3$$)
  ) as patches(name, old_text) loop
    definition := pg_get_functiondef(item.name::regprocedure);
    if length(definition) - length(replace(definition, item.old_text, '')) <> length(item.old_text) then
      raise exception '% has changed', item.name; end if;
    execute replace(definition, item.old_text, replace(item.old_text, 'between 1 and', 'between public.care_job_fewest_photos(p_id) and'));
  end loop;
end $patch$;

-- Return visits. Each visit keeps its own photos: the sizes and hashes of private files the server has checked.
alter table public.care_work_problems
  add column before_evidence jsonb check (jsonb_typeof(before_evidence) = 'array' and jsonb_array_length(before_evidence) between 1 and 3),
  add column after_evidence jsonb check (jsonb_typeof(after_evidence) = 'array' and jsonb_array_length(after_evidence) between 1 and 3);

-- Without p_evidence: may this technician save these photos now? With it: record them, once. Returns the visit's id.
-- Before photos can be taken from one hour before the visit. After photos come once it has started and the before photos are saved.
create function public.care_fix_photos(p_actor uuid, p_id uuid, p_set text, p_evidence jsonb default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  journey public.care_journeys;
  problem public.care_work_problems;
  saved jsonb;
begin
  if p_actor is null or p_id is null or p_set is null or p_set not in ('before', 'after') then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  -- The same order as the problem command: the journey, then its problem.
  select * into journey from public.care_journeys where id = p_id for update;
  if not found or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician')
    or not exists (select 1 from public.care_technician_accounts a join public.care_experts e on e.id = a.expert_id
      where a.user_id = p_actor and a.active and e.active and a.expert_id = journey.expert_id) then
    raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  select * into problem from public.care_work_problems where journey_id = p_id and status = 'booked' for update;
  if not found or journey.state <> 'completed' then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;

  saved := case p_set when 'before' then problem.before_evidence else problem.after_evidence end;
  if saved is not null then
    if p_evidence is not null and saved <> p_evidence then raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT'; end if;
    return problem.id;
  end if;
  if problem.starts_at - (case p_set when 'before' then interval '1 hour' else interval '0' end) > clock_timestamp() then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
  if p_set = 'after' and problem.before_evidence is null and public.care_job_fewest_photos(p_id) > 0 then
    raise exception using errcode = 'P0001', message = 'FIX_PHOTOS_REQUIRED'; end if;
  if p_evidence is null then return problem.id; end if;

  if jsonb_typeof(p_evidence) <> 'array' or jsonb_array_length(p_evidence) not between 1 and 3 or exists (
    select 1 from jsonb_array_elements(p_evidence) with ordinality as photo(value, slot)
    where jsonb_typeof(value) <> 'object'
      or not coalesce(value->'slot' = to_jsonb(slot)
        and value->>'mime_type' in ('image/jpeg', 'image/png', 'image/webp')
        and jsonb_typeof(value->'size_bytes') = 'number' and value->>'size_bytes' ~ '^[0-9]{3,6}$'
        and value->>'sha256' ~ '^[0-9a-f]{64}$', false)
      or (case when jsonb_typeof(value) = 'object' then value - array['slot', 'mime_type', 'size_bytes', 'sha256'] else '{}'::jsonb end) <> '{}'::jsonb
  ) then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  update public.care_work_problems set updated_at = clock_timestamp(),
    before_evidence = case p_set when 'before' then p_evidence else before_evidence end,
    after_evidence = case p_set when 'after' then p_evidence else after_evidence end where id = problem.id;
  return problem.id;
end $$;
revoke all on function public.care_fix_photos(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.care_fix_photos(uuid, uuid, text, jsonb) to service_role;

-- The rule itself: a return visit for a repair isn't finished without both.
create function public.care_fix_requires_photos() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.care_job_fewest_photos(new.journey_id) > 0 then
    raise exception using errcode = 'P0001', message = 'FIX_PHOTOS_REQUIRED'; end if;
  return new;
end $$;
revoke all on function public.care_fix_requires_photos() from public, anon, authenticated, service_role;
create trigger care_fix_requires_photos before update of outcome on public.care_work_problems
  for each row when (new.outcome = 'fixed' and old.outcome is distinct from 'fixed' and (new.before_evidence is null or new.after_evidence is null))
  execute function public.care_fix_requires_photos();

commit;
