begin;

-- Three technician levels from finished jobs and ratings (docs/TECHNICIAN_LEVELS.md, D-048). Only adds.
-- 3 is the top level. Its one rule is care_top_technicians() with the numbers in care_rush_settings (20270213090000), which the
-- 24-hour service and other top-level perks read too. Here is only the level in between.
-- Nothing is saved per technician, so a level can't be out of date. Declined jobs and the membership are never looked at.
create table public.care_level_settings (
  only_row boolean primary key default true check (only_row),
  pro_jobs integer not null default 10 check (pro_jobs >= 0),
  pro_ratings integer not null default 3 check (pro_ratings >= 0),
  pro_average numeric(2,1) not null default 4.5 check (pro_average between 1 and 5)
);
insert into public.care_level_settings default values;
alter table public.care_level_settings enable row level security;
revoke all on public.care_level_settings from public, anon, authenticated, service_role;

create function public.care_technician_levels(p_experts uuid[]) returns table(expert_id uuid, level integer)
language sql stable security definer set search_path = '' as $$
  select p.key::uuid, case
    when p.key::uuid in (select public.care_top_technicians(p_experts)) then 3
    when (p.value ->> 'jobs_completed')::integer >= s.pro_jobs and (p.value ->> 'rating_count')::integer >= s.pro_ratings
      and (p.value ->> 'rating_average')::numeric >= s.pro_average then 2
    else 1 end
  from jsonb_each(public.care_technician_profiles(p_experts)) p cross join public.care_level_settings s
$$;

-- A technician's own level and what each level needs.
create function public.care_technician_own_level(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  expert uuid;
  own jsonb;
begin
  select a.expert_id into expert from public.care_technician_accounts a join public.care_experts e on e.id = a.expert_id
    where a.user_id = p_actor and a.active and e.active
      and exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician');
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  own := public.care_technician_profiles(array[expert]) -> expert::text;
  return (select jsonb_build_object(
      'level', (select l.level from public.care_technician_levels(array[expert]) l),
      'jobs', own -> 'jobs_completed', 'ratings', own -> 'rating_count', 'average', own -> 'rating_average',
      'needs', jsonb_build_array(
        jsonb_build_object('jobs', s.pro_jobs, 'ratings', s.pro_ratings, 'average', s.pro_average),
        jsonb_build_object('jobs', r.top_jobs, 'ratings', r.top_ratings, 'average', r.top_average)))
    from public.care_level_settings s cross join public.care_rush_settings r);
end $$;

revoke all on function public.care_technician_levels(uuid[]), public.care_technician_own_level(uuid) from public, anon, authenticated;
grant execute on function public.care_technician_levels(uuid[]), public.care_technician_own_level(uuid) to service_role;

commit;
