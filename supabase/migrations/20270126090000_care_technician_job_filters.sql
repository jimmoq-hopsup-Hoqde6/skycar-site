begin;

-- The technician's job filters (docs/JOB_DISPATCH.md, D-031): a radius around where they are, or around their
-- usual postcode.
--
-- 1. care_technician_locations: a row while the technician shares their location. Only the latest one, to about
--    100 metres. It counts for 12 hours, then the usual postcode does, and care_forget_old_locations() deletes it.
--    Never shown to customers or staff: what customers see is still worked out from the usual postcode.
-- 2. care_expert_can_be_asked() is replaced: as in 20270124090000, measured from that starting point.
-- 3. care_technician_travel() is replaced: same arguments, and it also returns the location setting and how far
--    each approved postcode is. The website before this change ignores what is new.

create table public.care_technician_locations (
  expert_id uuid primary key references public.care_experts(id) on delete cascade,
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  located_at timestamptz,
  check ((lat is null) = (lng is null) and (lat is null) = (located_at is null))
);
alter table public.care_technician_locations enable row level security;
revoke all on public.care_technician_locations from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.care_technician_locations to service_role;

-- Straight-line kilometres.
create function public.care_km(p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision) returns double precision
language sql immutable security invoker set search_path = '' as $$
  select 2 * 6371 * asin(least(1, sqrt(
    power(sin(radians(p_lat2 - p_lat1) / 2), 2) + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2))));
$$;

-- From where the technician starts now to the middle of a postcode. Null when either is unknown.
create function public.care_technician_km(p_expert uuid, p_postcode text) returns double precision
language sql stable security invoker set search_path = '' as $$
  select public.care_km(coalesce(l.lat, b.lat), coalesce(l.lng, b.lng), p.lat, p.lng)
  from public.care_experts e
  join public.care_postcode_points p on p.postcode = p_postcode
  left join public.care_postcode_points b on b.postcode = e.base_postcode
  left join public.care_technician_locations l on l.expert_id = e.id and l.located_at > clock_timestamp() - interval '12 hours'
  where e.id = p_expert;
$$;

create or replace function public.care_expert_can_be_asked(p_expert uuid, p_service text, p_postcode text, p_customer uuid, p_needs text[]) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.care_experts e
    join public.care_technician_accounts a on a.expert_id = e.id and a.active
    join public.user_roles r on r.user_id = a.user_id and r.role = 'technician'
    cross join (select (clock_timestamp() at time zone 'Australia/Adelaide')::date as day) today
    where e.id = p_expert and e.active and p_service = any(e.services) and p_postcode = any(e.postcodes)
      and (e.travel_km is null or coalesce(public.care_technician_km(e.id, p_postcode) <= e.travel_km, true))
      and e.insurance_valid_until >= today.day and a.user_id is distinct from p_customer
      and public.care_can_do_job(e.job_types, p_service, p_needs)
      and public.care_expert_has_open_day(e.id, today.day + 1, today.day + 14));
$$;

create or replace function public.care_technician_travel(p_actor uuid, p_base text default null, p_km integer default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare expert public.care_experts; place public.care_technician_locations; distances jsonb; reach integer;
begin
  if current_user <> 'service_role' or p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  select e.* into expert from public.care_experts e join public.care_technician_accounts a on a.expert_id = e.id
    where a.user_id = p_actor and a.active and e.active for no key update of e;
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_base is not null or p_km is not null then
    if p_base is null or p_km is null or p_km not between 5 and 100 or not exists (select 1 from public.care_postcode_points where postcode = p_base) then
      raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
    end if;
    if (p_base, p_km) is distinct from (expert.base_postcode, expert.travel_km) then
      update public.care_experts set base_postcode = p_base, travel_km = p_km where id = expert.id;
      insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
        values (p_actor, 'care.set_travel', 'care_expert', expert.id::text, jsonb_build_object('base_postcode', p_base, 'travel_km', p_km));
      expert.base_postcode := p_base; expert.travel_km := p_km;
    end if;
  end if;
  select * into place from public.care_technician_locations where expert_id = expert.id;
  select coalesce(jsonb_agg(km order by km), '[]'), count(*) filter (where expert.travel_km is null or km is null or km <= expert.travel_km)
    into distances, reach
    from (select round(public.care_technician_km(expert.id, code)::numeric, 1) as km from unnest(expert.postcodes) code) covered;
  return jsonb_build_object('base_postcode', expert.base_postcode, 'travel_km', expert.travel_km,
    'postcodes', cardinality(expert.postcodes), 'in_reach', reach, 'distances', distances,
    'sharing', place.expert_id is not null,
    'located_at', case when place.located_at > clock_timestamp() - interval '12 hours' then place.located_at end);
end $$;

-- Starts sharing or renews the location, or stops and deletes it when both are null. A technician who hasn't chosen
-- a postcode yet gets the nearest one and 25 km, so there is always something to fall back to.
create function public.care_technician_location(p_actor uuid, p_lat double precision default null, p_lng double precision default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare expert public.care_experts; nearest text;
begin
  if current_user <> 'service_role' or p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  select e.* into expert from public.care_experts e join public.care_technician_accounts a on a.expert_id = e.id
    where a.user_id = p_actor and a.active and e.active for no key update of e;
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_lat is null and p_lng is null then
    delete from public.care_technician_locations where expert_id = expert.id;
    return public.care_technician_travel(p_actor);
  end if;
  if p_lat is null or p_lng is null or not (p_lat between -90 and 90) or not (p_lng between -180 and 180) then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
  end if;
  insert into public.care_technician_locations as saved (expert_id, lat, lng, located_at)
    values (expert.id, round(p_lat::numeric, 3), round(p_lng::numeric, 3), clock_timestamp())
    on conflict (expert_id) do update set lat = excluded.lat, lng = excluded.lng, located_at = excluded.located_at;
  if expert.base_postcode is null then
    select postcode into nearest from public.care_postcode_points order by public.care_km(p_lat, p_lng, lat, lng), postcode limit 1;
    return public.care_technician_travel(p_actor, nearest, 25);
  end if;
  return public.care_technician_travel(p_actor);
end $$;

-- Deletes locations that no longer count. Sharing stays on, so the next visit to Skycar renews it.
create function public.care_forget_old_locations() returns integer
language plpgsql security invoker set search_path = '' as $$
declare forgotten integer;
begin
  if current_user <> 'service_role' then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  update public.care_technician_locations set lat = null, lng = null, located_at = null where located_at <= clock_timestamp() - interval '12 hours';
  get diagnostics forgotten = row_count;
  return forgotten;
end $$;

-- For the technician's own job list.
create function public.care_technician_job_distances(p_expert uuid, p_postcodes text[]) returns table (postcode text, km double precision)
language sql stable security invoker set search_path = '' as $$
  select code, public.care_technician_km(p_expert, code) from (select distinct unnest(p_postcodes) as code) codes
  where public.care_technician_km(p_expert, code) is not null;
$$;

revoke all on function public.care_km(double precision, double precision, double precision, double precision),
  public.care_technician_km(uuid, text), public.care_technician_location(uuid, double precision, double precision),
  public.care_forget_old_locations(), public.care_technician_job_distances(uuid, text[]) from public, anon, authenticated;
grant execute on function public.care_km(double precision, double precision, double precision, double precision),
  public.care_technician_km(uuid, text), public.care_technician_location(uuid, double precision, double precision),
  public.care_forget_old_locations(), public.care_technician_job_distances(uuid, text[]) to service_role;
commit;
