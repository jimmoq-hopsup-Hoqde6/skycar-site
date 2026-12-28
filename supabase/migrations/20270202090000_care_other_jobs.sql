begin;

-- Quotes for anything that isn't a car (D-035, docs/OTHER_JOBS.md): caravans, boats, jet skis, signs, shelves and so on.
-- These are ordinary repair requests with one need, 'other', so quotes, chat, booking and payment work unchanged.
-- They only go to technicians who ticked that kind of job.
--
-- Replaces care_can_do_job and care_technician_job_types (both from 20261224100000) and widens two checks.

alter table public.care_experts drop constraint care_experts_job_types_check;
alter table public.care_experts add constraint care_experts_job_types_check
  check (cardinality(job_types) > 0 and job_types <@ array['paint','pdr','wheels','cleaning','other']::text[] and array_position(job_types, null) is null);
alter table public.care_job_dispatches drop constraint care_job_dispatches_needs_check;
alter table public.care_job_dispatches add constraint care_job_dispatches_needs_check
  check (needs <@ array['paint','pdr','wheels','dent','other']::text[] and array_position(needs, null) is null);

-- As before, plus the first line: a job that isn't a car needs 'other' and nothing else, and 'other' alone never brings in car repairs.
create or replace function public.care_can_do_job(p_types text[], p_service text, p_needs text[]) returns boolean
language sql immutable security invoker set search_path = '' as $$
  select coalesce(case when p_service = 'repair' and 'other' = any(p_needs) then 'other' = any(p_types)
    when p_service = 'cleaning' then 'cleaning' = any(p_types)
    else p_types && array['paint','pdr','wheels'] and not exists (
      select 1 from unnest(p_needs) need
      where not (need = any(p_types) or (need = 'dent' and p_types && array['paint','pdr']))) end, false);
$$;

-- As before, plus the kind 'other'.
create or replace function public.care_technician_job_types(p_actor uuid, p_types text[] default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare expert public.care_experts; chosen text[];
begin
  if current_user <> 'service_role' or p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  select e.* into expert from public.care_experts e join public.care_technician_accounts a on a.expert_id = e.id
    where a.user_id = p_actor and a.active and e.active for no key update of e;
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_types is not null then
    select array_agg(distinct kind order by kind) into chosen from unnest(p_types) kind;
    if chosen is null or array_position(chosen, null) is not null or cardinality(chosen) <> cardinality(p_types) or exists (
      select 1 from unnest(chosen) kind where kind not in ('paint','pdr','wheels','cleaning','other')
        or not (case when kind = 'cleaning' then 'cleaning' else 'repair' end) = any(expert.services)) then
      raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
    end if;
    if chosen is distinct from expert.job_types then
      update public.care_experts set job_types = chosen where id = expert.id;
      insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
        values (p_actor, 'care.set_job_types', 'care_expert', expert.id::text, jsonb_build_object('job_types', chosen));
      expert.job_types := chosen;
    end if;
  end if;
  return jsonb_build_object('services', expert.services, 'job_types', expert.job_types);
end $$;

commit;
