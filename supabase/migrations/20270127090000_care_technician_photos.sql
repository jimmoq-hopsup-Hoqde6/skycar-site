begin;

-- Every technician needs a clear photo of themselves, checked by Skycar staff, before they are sent jobs
-- (docs/TECHNICIAN_PHOTOS.md, D-032). Customers see it only on the ID card of a confirmed and paid booking.
--
-- 1. care_technician_photos: at most one waiting (or declined) and one approved photo per person. The files are private,
--    at technician-photos/<user>/<photo>.jpg. No copy or detail of anyone's ID is stored.
-- 2. An application can't be sent or approved without a photo, and approving it approves the photo.
-- 3. care_expert_can_be_asked() is wrapped, not rewritten: whatever it checked before this migration is now in
--    care_expert_fits_job(). A later migration that adds a rule should replace care_expert_fits_job().
-- 4. Technicians who exist already are let off (photo_required = false). Everyone added later needs a photo.

create table public.care_technician_photos (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','approved','declined')),
  submitted_at timestamptz not null default clock_timestamp(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  decision_note text check (decision_note is null or length(decision_note) between 10 and 500),
  check ((status = 'pending') = (decided_at is null)),
  check ((status = 'declined') = (decision_note is not null))
);
create unique index care_technician_photos_live_idx on public.care_technician_photos(user_id) where status = 'approved';
create unique index care_technician_photos_latest_idx on public.care_technician_photos(user_id) where status <> 'approved';
alter table public.care_technician_photos enable row level security;
revoke all on public.care_technician_photos from public, anon, authenticated, service_role;

alter table public.care_experts add column photo_required boolean not null default false;
alter table public.care_experts alter column photo_required set default true;
alter table public.care_technician_applications add column photo_id uuid references public.care_technician_photos(id) on delete set null;

-- Records an uploaded photo. It replaces one that is still waiting or was declined; an approved one stays in use
-- until staff approve the new one. Returns the photo whose file is no longer needed.
create function public.care_technician_photo_save(p_actor uuid, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare old uuid;
begin
  if p_actor is null or p_id is null
    or not exists (select 1 from auth.users where id = p_actor and email_confirmed_at is not null)
    or not exists (select 1 from public.user_roles where user_id = p_actor and role in ('customer','technician'))
    or exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('care:technician-application:' || p_actor::text, 0));
  if (select count(*) from public.audit_events where actor_user_id = p_actor and action = 'care.technician_photo_added'
      and created_at > clock_timestamp() - interval '1 day') >= 10 then
    raise exception using errcode = 'P0001', message = 'TOO_MANY';
  end if;
  -- The application row first, as when staff decide.
  perform 1 from public.care_technician_applications where user_id = p_actor for update;
  delete from public.care_technician_photos where user_id = p_actor and status <> 'approved' returning id into old;
  insert into public.care_technician_photos(id, user_id) values (p_id, p_actor);
  -- Staff who were reading the application must look again before approving it.
  update public.care_technician_applications set photo_id = p_id, revision = revision + 1 where user_id = p_actor and status = 'pending';
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.technician_photo_added', 'care_technician_photo', p_id::text, '{}'::jsonb);
  return jsonb_build_object('remove', old);
end $$;

-- A person's own photos, and whether they are missing one that they need for new jobs.
create function public.care_technician_photo_state(p_actor uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'latest', (select jsonb_build_object('id', id, 'status', status, 'note', decision_note)
      from public.care_technician_photos where user_id = p_actor and status <> 'approved'),
    'live', (select id from public.care_technician_photos where user_id = p_actor and status = 'approved'),
    'required', exists (select 1 from public.care_technician_accounts a join public.care_experts e on e.id = a.expert_id
      where a.user_id = p_actor and a.active and e.photo_required));
$$;

-- New photos from technicians who are already approved. An applicant's photo is checked with their application.
create function public.care_technician_photo_queue(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'business_name', e.business_name, 'submitted_at', p.submitted_at,
      'live', (select l.id from public.care_technician_photos l where l.user_id = p.user_id and l.status = 'approved')) order by p.submitted_at), '[]'::jsonb)
    from public.care_technician_photos p
    join public.care_technician_accounts a on a.user_id = p.user_id and a.active
    join public.care_experts e on e.id = a.expert_id and e.active
    where p.status = 'pending');
end $$;

create function public.care_technician_photo_decide(p_actor uuid, p_id uuid, p_decision text, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare photo public.care_technician_photos; old uuid;
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  if p_id is null or p_decision is null or p_decision not in ('approved','declined')
    or (p_decision = 'approved') <> (p_note is null) or length(btrim(p_note)) not between 10 and 500 then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
  end if;
  select * into photo from public.care_technician_photos where id = p_id for update;
  if not found or not exists (select 1 from public.care_technician_accounts where user_id = photo.user_id) then
    raise exception using errcode = 'P0001', message = 'PHOTO_CHANGED';
  end if;
  if photo.status = p_decision then return jsonb_build_object('user_id', photo.user_id, 'remove', null); end if;
  if photo.status <> 'pending' then raise exception using errcode = 'P0001', message = 'PHOTO_CHANGED'; end if;
  if p_decision = 'approved' then
    delete from public.care_technician_photos where user_id = photo.user_id and status = 'approved' returning id into old;
  else
    old := p_id; -- the reason is kept, the picture isn't
  end if;
  update public.care_technician_photos set status = p_decision, decided_at = clock_timestamp(), decided_by = p_actor, decision_note = btrim(p_note) where id = p_id;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.technician_photo_' || p_decision, 'care_technician_photo', p_id::text, '{}'::jsonb);
  return jsonb_build_object('user_id', photo.user_id, 'remove', old);
end $$;

-- Whose photo this is, for the person themselves and for staff. Null for anyone else.
create function public.care_technician_photo_owner(p_actor uuid, p_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select user_id from public.care_technician_photos where id = p_id and status <> 'declined'
    and (user_id = p_actor or exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin'));
$$;

-- The Skycar ID card on a customer's booking. Only once it is confirmed and paid, and not after a refund, so nobody can
-- choose between technicians by their looks (Marcel, 2026-12-26). "verified" means Skycar staff checked the photo, ABN and
-- insurance, and the insurance is still current. The phone number, policy number and postcodes are never included.
create function public.care_booked_technician_card(p_journey uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('user_id', a.user_id, 'photo', p.id, 'expert_id', e.id, 'business_name', e.business_name,
    'name', x.contact_name,
    -- Set by a later migration for people who work without a business name. Until then nobody has it.
    'contractor', coalesce(to_jsonb(x) ->> 'applicant_kind' = 'contractor', false), 'abn', x.abn, 'insurer', x.insurer, 'insured_until', e.insurance_valid_until,
    'insured', e.insurance_valid_until >= today.day,
    'verified', p.id is not null and x.id is not null and e.active and a.active and e.insurance_valid_until >= today.day)
  from public.care_journeys j
  cross join (select (clock_timestamp() at time zone 'Australia/Adelaide')::date as day) today
  join public.care_experts e on e.id = j.expert_id
  join public.care_technician_accounts a on a.expert_id = e.id
  left join public.care_technician_photos p on p.user_id = a.user_id and p.status = 'approved'
  left join public.care_technician_applications x on x.expert_id = e.id and x.user_id = a.user_id and x.status = 'approved'
  where j.id = p_journey and j.state in ('scheduled','in_progress','completed')
    and exists (select 1 from public.care_payment_summary(j.id) paid where paid.status = 'held');
$$;

create function public.care_technician_application_photo() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'pending' then
    select id into new.photo_id from public.care_technician_photos where user_id = new.user_id and status = 'pending';
    if new.photo_id is null then raise exception using errcode = 'P0001', message = 'PHOTO_REQUIRED'; end if;
  elsif new.status = 'approved' and old.status <> 'approved' then
    update public.care_technician_photos set status = 'approved', decided_at = clock_timestamp(), decided_by = new.decided_by
      where id = new.photo_id and user_id = new.user_id and status = 'pending';
    if not found then raise exception using errcode = 'P0001', message = 'PHOTO_REQUIRED'; end if;
  end if;
  return new;
end $$;
create trigger care_technician_application_photo before insert or update of status on public.care_technician_applications
  for each row execute function public.care_technician_application_photo();

create function public.care_expert_has_photo(p_expert uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.care_experts e where e.id = p_expert and (not e.photo_required or exists (
    select 1 from public.care_technician_accounts a join public.care_technician_photos p on p.user_id = a.user_id and p.status = 'approved'
    where a.expert_id = e.id and a.active)));
$$;

alter function public.care_expert_can_be_asked(uuid, text, text, uuid, text[]) rename to care_expert_fits_job;
create function public.care_expert_can_be_asked(p_expert uuid, p_service text, p_postcode text, p_customer uuid, p_needs text[]) returns boolean
language sql stable security invoker set search_path = '' as $$
  select public.care_expert_has_photo(p_expert) and public.care_expert_fits_job(p_expert, p_service, p_postcode, p_customer, p_needs);
$$;

-- Staff can still invite someone further away or without open hours by hand, but not someone without a photo.
create function public.care_invitation_needs_photo() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not public.care_expert_has_photo(new.expert_id) then raise exception using errcode = 'P0001', message = 'PHOTO_REQUIRED'; end if;
  return new;
end $$;
create trigger care_invitation_needs_photo before insert on public.care_technician_invitations
  for each row when (new.active) execute function public.care_invitation_needs_photo();

revoke all on function public.care_technician_application_photo(), public.care_invitation_needs_photo()
  from public, anon, authenticated, service_role;
revoke all on function public.care_technician_photo_save(uuid, uuid), public.care_technician_photo_state(uuid),
  public.care_technician_photo_queue(uuid), public.care_technician_photo_decide(uuid, uuid, text, text),
  public.care_technician_photo_owner(uuid, uuid), public.care_booked_technician_card(uuid), public.care_expert_has_photo(uuid),
  public.care_expert_can_be_asked(uuid, text, text, uuid, text[]) from public, anon, authenticated;
grant execute on function public.care_technician_photo_save(uuid, uuid), public.care_technician_photo_state(uuid),
  public.care_technician_photo_queue(uuid), public.care_technician_photo_decide(uuid, uuid, text, text),
  public.care_technician_photo_owner(uuid, uuid), public.care_booked_technician_card(uuid), public.care_expert_has_photo(uuid),
  public.care_expert_can_be_asked(uuid, text, text, uuid, text[]) to service_role;
commit;
