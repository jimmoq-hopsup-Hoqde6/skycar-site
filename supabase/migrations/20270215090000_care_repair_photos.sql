begin;

-- Photos of past repairs on a technician's public profile (docs/REPAIR_PHOTOS.md, D-049). Only adds: no existing function,
-- trigger, table or policy changes.
--
-- A repair is shown only while ALL of these are true, checked each time it is read:
--   * the customer said yes and hasn't taken it back (taking it back deletes the row)
--   * Skycar staff made copies with number plates covered, and approved them
--   * the job is still finished, signed off and not refunded (care_can_review_technician)
-- The private originals are never public. The copies are files at repair-photos/<picture>/before.jpg and after.jpg.
create table public.care_repair_shares (
  journey_id uuid primary key references public.care_journeys(id) on delete cascade,
  allowed_at timestamptz not null default clock_timestamp(),
  status text not null default 'waiting' check (status in ('waiting','shown','declined')),
  picture uuid unique,
  part text check (part is null or length(part) between 3 and 40),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  check ((status = 'shown') = (picture is not null)),
  check ((picture is null) = (part is null)),
  check ((status = 'waiting') = (decided_at is null))
);
create index care_repair_shares_status_idx on public.care_repair_shares(status, allowed_at);
alter table public.care_repair_shares enable row level security;
revoke all on public.care_repair_shares from public, anon, authenticated, service_role;

-- A finished repair with photos from before and after.
create function public.care_repair_can_be_shared(p_journey uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.care_journeys j
    left join public.care_requests r on r.id = j.account_request_id
    left join public.care_guest_requests g on g.id = j.guest_request_id
    where j.id = p_journey and coalesce(r.service, g.payload ->> 'service') = 'repair'
      and j.arrival_evidence is not null and jsonb_array_length(j.completion_evidence) > 0
  ) and public.care_can_review_technician(p_journey);
$$;

-- For the customer's booking page. The application checks who is asking, as for the rating.
create function public.care_repair_share_state(p_journey uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('expert', q.expert_name, 'possible', public.care_repair_can_be_shared(j.id), 'status', coalesce(s.status, 'private'))
  from public.care_journeys j
  join public.care_reviewed_quotes q on q.id = j.selected_quote_id and q.journey_id = j.id
  left join public.care_repair_shares s on s.journey_id = j.id
  where j.id = p_journey;
$$;

-- The customer's yes, or taking it back. Taking it back always works, whatever has happened to the job since.
-- Returns the picture whose files are no longer needed.
create function public.care_repair_share_set(p_journey uuid, p_actor uuid, p_guest_key uuid, p_allow boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare old uuid;
begin
  if p_allow is null or not (case
    when p_actor is not null and p_guest_key is null then
      exists (select 1 from public.care_requests where id = p_journey and customer_id = p_actor)
      -- As for a rating, technicians and staff can't say yes. They can still take it back.
      and (not p_allow or (exists (select 1 from public.user_roles where user_id = p_actor and role = 'customer')
        and not exists (select 1 from public.user_roles where user_id = p_actor and role in ('admin','technician'))))
    when p_actor is null and p_guest_key is not null then
      exists (select 1 from public.care_guest_requests where id = p_journey and idempotency_key = p_guest_key)
    else false end) then
    raise exception using errcode = 'P0001', message = 'NOT_FOUND';
  end if;
  if p_allow then
    if not public.care_repair_can_be_shared(p_journey) then raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION'; end if;
    insert into public.care_repair_shares(journey_id) values (p_journey) on conflict (journey_id) do nothing;
  else
    delete from public.care_repair_shares where journey_id = p_journey returning picture into old;
  end if;
  if found then
    insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
      values (p_actor, case when p_allow then 'care.repair_photos_allowed' else 'care.repair_photos_withdrawn' end, 'care_journey', p_journey::text, '{}'::jsonb);
  end if;
  return jsonb_build_object('remove', old);
end $$;

-- What staff still have to check, and what is public now.
create function public.care_repair_share_queue(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  return jsonb_build_object(
    'waiting', (select coalesce(jsonb_agg(jsonb_build_object('id', w.journey_id, 'business_name', e.business_name, 'allowed_at', w.allowed_at,
        'before', jsonb_array_length(j.arrival_evidence), 'after', jsonb_array_length(j.completion_evidence)) order by w.allowed_at), '[]'::jsonb)
      from (select * from public.care_repair_shares s where s.status = 'waiting' and public.care_repair_can_be_shared(s.journey_id)
        order by s.allowed_at limit 20) w
      join public.care_journeys j on j.id = w.journey_id join public.care_experts e on e.id = j.expert_id),
    'shown', (select coalesce(jsonb_agg(jsonb_build_object('id', w.journey_id, 'business_name', e.business_name, 'picture', w.picture, 'part', w.part) order by w.decided_at desc), '[]'::jsonb)
      from (select * from public.care_repair_shares where status = 'shown' order by decided_at desc limit 50) w
      join public.care_journeys j on j.id = w.journey_id join public.care_experts e on e.id = j.expert_id));
end $$;

-- Staff show the covered copies (p_picture and p_part), or keep the repair private (both null), also after it was shown.
create function public.care_repair_share_decide(p_actor uuid, p_journey uuid, p_picture uuid, p_part text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare share public.care_repair_shares;
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  if (p_picture is null) <> (p_part is null) then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  -- No row means the customer took it back, perhaps while staff were covering the plate.
  select * into share from public.care_repair_shares where journey_id = p_journey for update;
  if not found or (p_picture is not null and (share.status <> 'waiting' or not public.care_repair_can_be_shared(p_journey))) then
    raise exception using errcode = 'P0001', message = 'REPAIR_PHOTOS_CHANGED';
  end if;
  update public.care_repair_shares set status = case when p_picture is null then 'declined' else 'shown' end, picture = p_picture, part = p_part,
    decided_at = clock_timestamp(), decided_by = p_actor where journey_id = p_journey;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, case when p_picture is null then 'care.repair_photos_declined' else 'care.repair_photos_shown' end, 'care_journey', p_journey::text, '{}'::jsonb);
  return jsonb_build_object('remove', share.picture);
end $$;

-- Public: each technician's newest repairs and how many there are. No booking, customer, car or date leaves the database.
create function public.care_repair_gallery(p_experts uuid[], p_limit integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(expert_id, jsonb_build_object('total', total, 'repairs', repairs)), '{}'::jsonb) from (
    select expert_id, count(*) as total,
      jsonb_agg(jsonb_build_object('picture', picture, 'part', part) order by newest) filter (where newest <= least(greatest(p_limit, 1), 24)) as repairs
    from (
      select j.expert_id, s.picture, s.part, row_number() over (partition by j.expert_id order by s.decided_at desc, s.picture) as newest
      from public.care_repair_shares s
      join public.care_journeys j on j.id = s.journey_id
      join public.care_experts e on e.id = j.expert_id and e.active
      where j.expert_id = any(p_experts) and cardinality(p_experts) <= 200 and s.status = 'shown' and public.care_repair_can_be_shared(s.journey_id)
    ) ranked group by expert_id
  ) per_expert;
$$;

-- May anyone open this picture right now?
create function public.care_repair_picture_is_public(p_picture uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.care_repair_shares s
    join public.care_journeys j on j.id = s.journey_id join public.care_experts e on e.id = j.expert_id and e.active
    where s.picture = p_picture and s.status = 'shown' and public.care_repair_can_be_shared(s.journey_id));
$$;

revoke all on function public.care_repair_can_be_shared(uuid) from public, anon, authenticated, service_role;
revoke all on function public.care_repair_share_state(uuid), public.care_repair_share_set(uuid, uuid, uuid, boolean),
  public.care_repair_share_queue(uuid), public.care_repair_share_decide(uuid, uuid, uuid, text),
  public.care_repair_gallery(uuid[], integer), public.care_repair_picture_is_public(uuid) from public, anon, authenticated;
grant execute on function public.care_repair_share_state(uuid), public.care_repair_share_set(uuid, uuid, uuid, boolean),
  public.care_repair_share_queue(uuid), public.care_repair_share_decide(uuid, uuid, uuid, text),
  public.care_repair_gallery(uuid[], integer), public.care_repair_picture_is_public(uuid) to service_role;
commit;
