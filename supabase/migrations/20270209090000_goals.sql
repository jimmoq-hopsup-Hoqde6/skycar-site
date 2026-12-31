begin;

-- What the goal lists count (docs/GOALS.md). Only adds: two functions that read. Nothing is saved, so a goal can never be out of date.
-- A job counts by the same rule as the "jobs done" on a technician's profile: finished, no open problem, not refunded.
create function public.goals_job_counts(p_journey uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.care_journeys j where j.id = p_journey and j.state = 'completed'
      and j.completion_review_state is distinct from 'issue_reported')
    and not exists (select 1 from public.care_payment_summary(p_journey) p where p.status in ('refunding', 'refunded'))
$$;

create function public.goals_customer(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'customer') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  return (with mine as (
      select r.id, r.service from public.care_requests r where r.customer_id = p_actor
      union all
      -- Booked without an account, and added to this Garage since.
      select g.id, g.payload->>'service' from public.care_guest_owners o join public.care_guest_requests g on g.id = o.request_id
        where o.user_id = p_actor and o.mine
    ), done as (select id, service from mine where public.goals_job_counts(id))
    select jsonb_build_object(
      'cars', (select count(*) from public.vehicles where owner_id = p_actor),
      'jobs', (select count(*) from done),
      'services', (select count(distinct service) from done),
      -- Any rating counts, whatever the stars.
      'ratings', (select count(*) from public.care_technician_reviews v join done on done.id = v.journey_id),
      'saved', (select count(*) from public.care_saved_technicians where customer_id = p_actor)));
end $$;

create function public.goals_technician(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare expert uuid;
begin
  select a.expert_id into expert from public.care_technician_accounts a join public.care_experts e on e.id = a.expert_id
    where a.user_id = p_actor and a.active and e.active
      and exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician');
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  return jsonb_build_object(
    'photo', (select count(*) from public.care_technician_photos where user_id = p_actor and status = 'approved'),
    'hours', (select count(*) from public.care_technician_availability_windows where expert_id = expert),
    'jobs', (select count(*) from public.care_journeys j where j.expert_id = expert and public.goals_job_counts(j.id)),
    'ratings', (select count(*) from public.care_technician_reviews v where v.expert_id = expert and public.goals_job_counts(v.journey_id)));
end $$;

revoke all on function public.goals_job_counts(uuid), public.goals_customer(uuid), public.goals_technician(uuid) from public, anon, authenticated;
grant execute on function public.goals_customer(uuid), public.goals_technician(uuid) to service_role;

commit;
