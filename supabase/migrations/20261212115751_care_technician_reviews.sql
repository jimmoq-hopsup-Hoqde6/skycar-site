begin;

-- A review is separate from customer confirmation. No payment or payout writes.
create table public.care_technician_reviews (
  journey_id uuid primary key references public.care_journeys(id),
  expert_id uuid not null references public.care_experts(id),
  stars smallint not null check (stars between 1 and 5),
  comment text not null check (length(comment) <= 500),
  created_at timestamptz not null default clock_timestamp()
);
create index technician_reviews_profile on public.care_technician_reviews (expert_id, created_at desc, journey_id);
alter table public.care_technician_reviews enable row level security;
revoke all on public.care_technician_reviews from public, anon, authenticated, service_role;
grant select, insert on public.care_technician_reviews to service_role;

-- Match D-013's completion event using the server's existing read access.
-- Keep the payout helper private and all review functions SECURITY INVOKER.
create function public.care_can_review_technician(p_journey uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.care_journeys j
    join public.care_reviewed_quotes q on q.id = j.selected_quote_id and q.journey_id = j.id
      and q.expert_id = j.expert_id and q.status = 'selected'
    where j.id = p_journey and j.state = 'completed' and j.completion_review_state = 'confirmed'
      and exists (
        select 1 from public.audit_events e
        where e.action = 'care.technician_complete' and e.resource_type = 'care_journey'
          and e.resource_id = j.id::text and e.metadata ->> 'expert_id' = q.expert_id::text
      )
  )
$$;

-- The application verifies the signed guest cookie or customer session before
-- reading. The database rechecks ownership under lock for every write and replay.
create function public.care_rating_state(p_journey uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'expert', q.expert_name, 'expert_id', q.expert_id,
    'eligible', public.care_can_review_technician(j.id),
    'submitted', r.journey_id is not null)
  from public.care_journeys j
  join public.care_reviewed_quotes q on q.id = j.selected_quote_id and q.journey_id = j.id
  left join public.care_technician_reviews r on r.journey_id = j.id
  where j.id = p_journey
$$;

create function public.care_write_technician_review(
  p_journey uuid, p_actor uuid, p_guest_key uuid, p_stars integer, p_comment text
) returns void language plpgsql security invoker set search_path = '' as $$
declare
  vehicle uuid;
  assigned uuid;
begin
  -- Lock order as in the customer confirmation command, including rechecking
  -- the customer's roles after a possible wait for the journey lock.
  if p_actor is not null and p_guest_key is null then
    select vehicle_id into vehicle from public.care_requests where id = p_journey and customer_id = p_actor;
    if not found then raise exception 'NOT_FOUND'; end if;
    perform 1 from public.vehicles where id = vehicle and owner_id = p_actor and archived_at is null for share;
    if not found then raise exception 'NOT_FOUND'; end if;
    perform 1 from public.care_requests where id = p_journey and customer_id = p_actor and vehicle_id = vehicle for share;
    if not found then raise exception 'NOT_FOUND'; end if;
  elsif p_actor is null and p_guest_key is not null then
    perform 1 from public.care_guest_requests where id = p_journey and idempotency_key = p_guest_key;
    if not found then raise exception 'NOT_FOUND'; end if;
  else
    raise exception 'NOT_FOUND';
  end if;
  select j.expert_id into assigned from public.care_journeys j where j.id = p_journey
    and ((p_actor is not null and j.account_request_id = p_journey)
      or (p_guest_key is not null and j.guest_request_id = p_journey)) for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if p_actor is not null and (
    not exists (select 1 from public.user_roles where user_id = p_actor and role = 'customer')
    or exists (select 1 from public.user_roles where user_id = p_actor and role in ('admin','technician'))
  ) then raise exception 'NOT_FOUND'; end if;
  if not public.care_can_review_technician(p_journey) then raise exception 'INVALID_TRANSITION'; end if;
  if p_stars is null or p_stars not between 1 and 5 or p_comment is null or length(p_comment) > 500
    then raise exception 'VALIDATION_FAILED'; end if;

  insert into public.care_technician_reviews(journey_id, expert_id, stars, comment)
    values (p_journey, assigned, p_stars, btrim(p_comment)) on conflict (journey_id) do nothing;
  if not found and not exists (
    select 1 from public.care_technician_reviews where journey_id = p_journey
      and expert_id = assigned and stars = p_stars and comment = btrim(p_comment)
  ) then raise exception 'REVIEW_EXISTS'; end if;
end $$;

-- Only the business, aggregate and published content leave the server.
create function public.care_review_profile(p_expert uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('name', e.business_name, 'count', stats.total, 'average', stats.average,
    'reviews', coalesce((
      select jsonb_agg(jsonb_build_object('stars', r.stars, 'comment', r.comment,
        'date', (r.created_at at time zone 'Australia/Adelaide')::date) order by r.created_at desc, r.journey_id)
      from (select * from public.care_technician_reviews where expert_id = e.id
            order by created_at desc, journey_id limit 20) r
    ), '[]'::jsonb))
  from public.care_experts e cross join lateral (
    select count(*) as total, round(avg(stars), 1) as average
    from public.care_technician_reviews where expert_id = e.id
  ) stats
  where e.id = p_expert and e.active
$$;

revoke all on function public.care_can_review_technician(uuid), public.care_rating_state(uuid),
  public.care_write_technician_review(uuid,uuid,uuid,integer,text), public.care_review_profile(uuid)
  from public, anon, authenticated;
grant execute on function public.care_can_review_technician(uuid), public.care_rating_state(uuid),
  public.care_write_technician_review(uuid,uuid,uuid,integer,text), public.care_review_profile(uuid)
  to service_role;

commit;
