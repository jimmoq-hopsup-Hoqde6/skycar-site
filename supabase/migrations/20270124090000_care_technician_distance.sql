begin;

-- Jobs go to technicians who are near enough (docs/JOB_DISPATCH.md, D-029). There is no travel fee.
--
-- 1. care_postcode_points: the middle of each covered postcode, to about 1 km. The same points as
--    src/server/weather/postcode-areas.json; a unit test fails if they differ.
-- 2. care_experts.base_postcode and travel_km, set by the technician: where they start from and how far they go.
--    Empty until they choose, and then only their approved postcodes count, as before.
-- 3. care_expert_can_be_asked() is replaced: as in 20261230090000, plus the distance. It decides who is sent a new
--    job, so nothing changes for jobs a technician already has. Staff can still invite someone further away.

create table public.care_postcode_points (
  postcode text primary key check (postcode ~ '^[0-9]{4}$'),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180)
);
alter table public.care_postcode_points enable row level security;
revoke all on public.care_postcode_points from public, anon, authenticated, service_role;
grant select on public.care_postcode_points to service_role;
insert into public.care_postcode_points(postcode, lat, lng) values
  ('5000',-34.94,138.61), ('5006',-34.91,138.58), ('5007',-34.9,138.57), ('5008',-34.89,138.56),
  ('5009',-34.9,138.54), ('5010',-34.86,138.56), ('5011',-34.88,138.53), ('5012',-34.86,138.54),
  ('5013',-34.84,138.55), ('5014',-34.86,138.51), ('5015',-34.81,138.53), ('5016',-34.82,138.49),
  ('5017',-34.81,138.5), ('5018',-34.78,138.5), ('5019',-34.85,138.48), ('5020',-34.87,138.48),
  ('5021',-34.87,138.49), ('5022',-34.91,138.49), ('5023',-34.9,138.51), ('5024',-34.95,138.51),
  ('5025',-34.91,138.53), ('5031',-34.94,138.57), ('5032',-34.94,138.54), ('5033',-34.94,138.56),
  ('5034',-34.96,138.59), ('5035',-34.95,138.58), ('5037',-34.96,138.55), ('5038',-34.97,138.55),
  ('5039',-34.98,138.57), ('5040',-34.96,138.53), ('5041',-35.0,138.59), ('5042',-35.01,138.58),
  ('5043',-35.01,138.55), ('5044',-35.0,138.52), ('5045',-34.98,138.52), ('5046',-35.0,138.54),
  ('5047',-35.03,138.55), ('5048',-35.02,138.52), ('5049',-35.05,138.52), ('5050',-35.03,138.6),
  ('5051',-35.03,138.62), ('5052',-35.0,138.62), ('5061',-34.96,138.61), ('5062',-35.0,138.6),
  ('5063',-34.95,138.62), ('5064',-34.96,138.65), ('5065',-34.94,138.63), ('5066',-34.94,138.66),
  ('5067',-34.92,138.63), ('5068',-34.92,138.65), ('5069',-34.91,138.62), ('5070',-34.9,138.64),
  ('5072',-34.91,138.7), ('5073',-34.9,138.68), ('5074',-34.88,138.67), ('5075',-34.86,138.68),
  ('5076',-34.87,138.7), ('5081',-34.89,138.62), ('5082',-34.89,138.59), ('5083',-34.88,138.61),
  ('5084',-34.86,138.58), ('5085',-34.86,138.61), ('5086',-34.85,138.64), ('5087',-34.88,138.64),
  ('5088',-34.85,138.67), ('5089',-34.85,138.72), ('5090',-34.84,138.7), ('5091',-34.82,138.74),
  ('5092',-34.82,138.68), ('5093',-34.84,138.66), ('5094',-34.8,138.58), ('5095',-34.82,138.62),
  ('5096',-34.8,138.64), ('5097',-34.82,138.71), ('5098',-34.83,138.64), ('5106',-34.79,138.63),
  ('5107',-34.78,138.61), ('5108',-34.76,138.62), ('5109',-34.77,138.66), ('5110',-34.72,138.57),
  ('5111',-34.71,138.64), ('5112',-34.73,138.67), ('5113',-34.7,138.67), ('5114',-34.72,138.75),
  ('5115',-34.67,138.68), ('5116',-34.62,138.72), ('5117',-34.64,138.64), ('5118',-34.58,138.71),
  ('5120',-34.67,138.51), ('5121',-34.68,138.62), ('5125',-34.77,138.74), ('5126',-34.79,138.72),
  ('5127',-34.8,138.67), ('5131',-34.8,138.76), ('5132',-34.86,138.76), ('5133',-34.81,138.78),
  ('5134',-34.89,138.76), ('5136',-34.92,138.74), ('5137',-34.95,138.74), ('5138',-34.93,138.77),
  ('5139',-34.92,138.79), ('5140',-34.94,138.71), ('5141',-34.96,138.72), ('5142',-34.96,138.74),
  ('5144',-34.97,138.77), ('5150',-35.01,138.65), ('5151',-34.97,138.72), ('5152',-35.0,138.7),
  ('5153',-35.09,138.76), ('5154',-35.02,138.74), ('5155',-35.02,138.76), ('5156',-35.03,138.66),
  ('5157',-35.14,138.63), ('5158',-35.08,138.52), ('5159',-35.06,138.6), ('5160',-35.11,138.5),
  ('5161',-35.1,138.52), ('5162',-35.11,138.57), ('5163',-35.15,138.55), ('5164',-35.12,138.5),
  ('5165',-35.14,138.48), ('5166',-35.12,138.48), ('5167',-35.17,138.48), ('5168',-35.15,138.5),
  ('5169',-35.19,138.48), ('5170',-35.24,138.48), ('5171',-35.2,138.55), ('5172',-35.29,138.56),
  ('5173',-35.29,138.47), ('5174',-35.33,138.47), ('5201',-35.21,138.73), ('5231',-34.82,138.83),
  ('5232',-34.86,138.82), ('5233',-34.84,138.88), ('5234',-34.81,138.97), ('5240',-34.91,138.82),
  ('5241',-34.9,138.86), ('5242',-35.0,138.82), ('5243',-34.96,138.83), ('5244',-34.94,138.95),
  ('5245',-35.02,138.79), ('5250',-35.04,138.86), ('5251',-35.09,138.88), ('5252',-35.04,138.95),
  ('5371',-34.52,138.77), ('5501',-34.6,138.55), ('5950',-34.95,138.53);

alter table public.care_experts
  add column base_postcode text references public.care_postcode_points(postcode),
  add column travel_km integer check (travel_km between 5 and 100),
  add constraint care_experts_travel_check check ((base_postcode is null) = (travel_km is null));

-- Straight-line kilometres between the middles of two postcodes. Null when either is unknown.
create function public.care_postcode_km(p_from text, p_to text) returns double precision
language sql stable security invoker set search_path = '' as $$
  select 2 * 6371 * asin(least(1, sqrt(
    power(sin(radians(b.lat - a.lat) / 2), 2) + cos(radians(a.lat)) * cos(radians(b.lat)) * power(sin(radians(b.lng - a.lng) / 2), 2))))
  from public.care_postcode_points a, public.care_postcode_points b where a.postcode = p_from and b.postcode = p_to;
$$;

-- As in 20261230090000, plus: the job is within the distance the technician chose.
create or replace function public.care_expert_can_be_asked(p_expert uuid, p_service text, p_postcode text, p_customer uuid, p_needs text[]) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.care_experts e
    join public.care_technician_accounts a on a.expert_id = e.id and a.active
    join public.user_roles r on r.user_id = a.user_id and r.role = 'technician'
    cross join (select (clock_timestamp() at time zone 'Australia/Adelaide')::date as day) today
    where e.id = p_expert and e.active and p_service = any(e.services) and p_postcode = any(e.postcodes)
      and (e.base_postcode is null or coalesce(public.care_postcode_km(e.base_postcode, p_postcode) <= e.travel_km, true))
      and e.insurance_valid_until >= today.day and a.user_id is distinct from p_customer
      and public.care_can_do_job(e.job_types, p_service, p_needs)
      and public.care_expert_has_open_day(e.id, today.day + 1, today.day + 14));
$$;

-- A technician reads (both null) or sets where they start from and how far they go.
create function public.care_technician_travel(p_actor uuid, p_base text default null, p_km integer default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare expert public.care_experts;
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
  return jsonb_build_object('base_postcode', expert.base_postcode, 'travel_km', expert.travel_km,
    'postcodes', cardinality(expert.postcodes),
    'in_reach', (select count(*) from unnest(expert.postcodes) code
      where expert.base_postcode is null or coalesce(public.care_postcode_km(expert.base_postcode, code) <= expert.travel_km, true)));
end $$;

-- How far each technician's starting point is from each postcode. Leaves out anyone who hasn't chosen one.
create function public.care_technician_distances(p_experts uuid[], p_postcodes text[]) returns table (expert_id uuid, postcode text, km double precision)
language sql stable security invoker set search_path = '' as $$
  select e.id, code, public.care_postcode_km(e.base_postcode, code)
  from public.care_experts e cross join (select distinct unnest(p_postcodes) as code) codes
  where e.id = any(p_experts) and public.care_postcode_km(e.base_postcode, code) is not null;
$$;

revoke all on function public.care_postcode_km(text, text), public.care_technician_travel(uuid, text, integer),
  public.care_technician_distances(uuid[], text[]) from public, anon, authenticated;
grant execute on function public.care_postcode_km(text, text), public.care_technician_travel(uuid, text, integer),
  public.care_technician_distances(uuid[], text[]) to service_role;
commit;
