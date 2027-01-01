begin;

-- The technician's Profile page (Marcel, 1 January 2027, D-061, docs/TECHNICIAN_PROFILE.md): stop new jobs for a while, change their own
-- details, and delete their account.
--
-- Replaces care_expert_fits_job(): as in 20270126090000 (renamed by 20270127090000), plus "not hidden". Everything else here is new.

-- A row while the technician has switched new jobs off. Jobs already sent, quoted or booked don't look at this.
create table public.care_hidden_technicians (
  expert_id uuid primary key references public.care_experts(id) on delete cascade,
  hidden_at timestamptz not null default clock_timestamp()
);

-- Details that staff check before they count: names, ABN and insurance. One open request each; approved ones stay as the record.
create table public.care_technician_changes (
  id uuid primary key default gen_random_uuid(),
  expert_id uuid not null references public.care_experts(id),
  details jsonb not null check (jsonb_typeof(details) = 'object' and octet_length(details::text) <= 4000),
  previous jsonb,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  submitted_at timestamptz not null default clock_timestamp(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  note text check (note is null or length(note) between 10 and 500),
  check ((status = 'pending') = (decided_at is null)),
  check ((status = 'declined') = (note is not null)),
  check (status <> 'approved' or previous is not null)
);
create unique index care_technician_changes_open_idx on public.care_technician_changes(expert_id) where status <> 'approved';
create index care_technician_changes_decided_by_idx on public.care_technician_changes(decided_by);

-- Accounts their owner deleted. login_removed_at is empty until the photos and the sign-in are gone too, so the app can try again.
create table public.care_closed_technicians (
  user_id uuid primary key references auth.users(id),
  expert_id uuid not null unique references public.care_experts(id),
  closed_at timestamptz not null default clock_timestamp(),
  login_removed_at timestamptz
);

alter table public.care_hidden_technicians enable row level security;
alter table public.care_technician_changes enable row level security;
alter table public.care_closed_technicians enable row level security;
revoke all on public.care_hidden_technicians, public.care_technician_changes, public.care_closed_technicians from public, anon, authenticated, service_role;

create function public.care_expert_is_hidden(p_expert uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.care_hidden_technicians where expert_id = p_expert)
$$;

create or replace function public.care_expert_fits_job(p_expert uuid, p_service text, p_postcode text, p_customer uuid, p_needs text[]) returns boolean
language sql stable security invoker set search_path = '' as $$
  select not public.care_expert_is_hidden(p_expert) and exists (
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

-- Staff can't send a job by hand to someone who switched new jobs off either. Someone already asked can be asked again.
create function public.care_invitation_needs_visible() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.care_expert_is_hidden(new.expert_id)
    and not exists (select 1 from public.care_technician_invitations where journey_id = new.journey_id and expert_id = new.expert_id) then
    raise exception using errcode = 'P0001', message = 'TECHNICIAN_HIDDEN';
  end if;
  return new;
end $$;
create trigger care_invitation_needs_visible before insert on public.care_technician_invitations
  for each row when (new.active) execute function public.care_invitation_needs_visible();

create function public.care_settings_expert(p_actor uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare expert uuid;
begin
  select e.id into expert from public.care_technician_accounts a join public.care_experts e on e.id = a.expert_id
    where a.user_id = p_actor and a.active and e.active
      and exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician');
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  return expert;
end $$;

-- What still has to be finished before an account can be deleted. Cancelled jobs don't count: any refund is Skycar's to send.
create function public.care_technician_open_items(p_expert uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'bookings', (select count(*) from public.care_journeys where expert_id = p_expert
      and state in ('booking_requested', 'scheduled', 'in_progress', 'cancellation_requested')),
    'unfinished', (select count(*) from public.care_journeys j where j.expert_id = p_expert and j.state = 'completed'
      and (j.completion_review_state in ('awaiting_review', 'issue_reported')
        or exists (select 1 from public.care_work_problems w where w.journey_id = j.id and w.status <> 'closed'))),
    -- The 7 days in which the technician comes back if the customer isn't happy.
    'guarantee_until', (select max(g.until) from (
      select (public.care_aftercare(j.id) ->> 'guarantee_until')::timestamptz as until from public.care_journeys j
        where j.expert_id = p_expert and j.state = 'completed') g where g.until > clock_timestamp()),
    'unpaid', (select count(*) from public.care_journeys j join public.care_payments p on p.journey_id = j.id and p.status = 'held'
        where j.expert_id = p_expert and j.state = 'completed'
          and not exists (select 1 from public.care_payouts o where o.journey_id = j.id and o.status = 'transferred'))
      + (select count(*) from public.care_extra_work x join public.care_journeys j on j.id = x.journey_id
        where x.expert_id = p_expert and x.status = 'approved' and x.payment_status = 'held' and x.payout_status <> 'transferred' and j.state <> 'cancelled')
      + (select count(*) from public.care_instant_payouts where expert_id = p_expert and status = 'sending'),
    'reserve_cents', public.care_reserve_balance(p_expert))
$$;

create function public.care_technician_settings(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare expert uuid := public.care_settings_expert(p_actor);
begin
  return (select jsonb_build_object(
      'hidden_since', (select h.hidden_at from public.care_hidden_technicians h where h.expert_id = e.id),
      'business_name', e.business_name, 'description', e.description, 'insurance_valid_until', e.insurance_valid_until,
      -- Null for technicians whom Skycar added by hand: they never filled in an application.
      'application', (select jsonb_build_object('kind', x.applicant_kind, 'contact_name', x.contact_name, 'phone', x.phone, 'abn', x.abn,
          'insurer', x.insurer, 'insurance_policy_number', x.insurance_policy_number)
        from public.care_technician_applications x where x.expert_id = e.id and x.user_id = p_actor and x.status = 'approved'),
      'change', (select jsonb_build_object('status', c.status, 'submitted_at', c.submitted_at, 'note', c.note, 'details', c.details)
        from public.care_technician_changes c where c.expert_id = e.id and c.status <> 'approved'),
      -- Why no new jobs arrive right now. The same rules as care_expert_can_be_asked().
      'stopped_by', (select coalesce(jsonb_agg(reason order by place), '[]'::jsonb) from (values
          (1, 'hidden', public.care_expert_is_hidden(e.id)),
          (2, 'insurance', e.insurance_valid_until < today.day),
          (3, 'membership', not public.care_expert_may_get_jobs(e.id)),
          (4, 'photo', not public.care_expert_has_photo(e.id)),
          (5, 'filters', e.job_types is null),
          (6, 'hours', not public.care_expert_has_open_day(e.id, today.day + 1, today.day + 14))
        ) as r(place, reason, stops) where r.stops),
      'open', public.care_technician_open_items(e.id))
    from public.care_experts e cross join (select (clock_timestamp() at time zone 'Australia/Adelaide')::date as day) today
    where e.id = expert);
end $$;

create function public.care_technician_visibility(p_actor uuid, p_hidden boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare expert uuid := public.care_settings_expert(p_actor);
begin
  if p_hidden is null then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  if p_hidden then insert into public.care_hidden_technicians(expert_id) values (expert) on conflict do nothing;
  else delete from public.care_hidden_technicians where expert_id = expert; end if;
  if found then
    insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
      values (p_actor, case when p_hidden then 'care.technician_hidden' else 'care.technician_visible' end, 'care_expert', expert::text, '{}'::jsonb);
  end if;
  return public.care_technician_settings(p_actor);
end $$;

-- What a technician changes without a check: the words customers read about them, and Skycar's phone number for them.
create function public.care_technician_details_save(p_actor uuid, p_description text, p_phone text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  expert uuid := public.care_settings_expert(p_actor);
  applied boolean := exists (select 1 from public.care_technician_applications where expert_id = expert and user_id = p_actor and status = 'approved');
begin
  if p_description is null or length(btrim(p_description)) not between 10 and 1000 or (p_phone is not null) <> applied
    or p_phone !~ '^[0-9+ ()-]{8,20}$' then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  update public.care_experts set description = btrim(p_description), updated_at = clock_timestamp() where id = expert and active;
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  update public.care_technician_applications set phone = btrim(p_phone) where expert_id = expert and user_id = p_actor and applied;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.technician_details_saved', 'care_expert', expert::text, '{}'::jsonb);
  return public.care_technician_settings(p_actor);
end $$;

-- Sends new names, ABN or insurance to staff. The current ones stay in use until staff say yes.
create function public.care_technician_change_send(p_actor uuid, p_details jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  expert uuid := public.care_settings_expert(p_actor);
  applied boolean := exists (select 1 from public.care_technician_applications where expert_id = expert and user_id = p_actor and status = 'approved');
  fields text[] := array['business_name', 'insurance_valid_until'] || case when applied then array['contact_name', 'abn', 'insurer', 'insurance_policy_number'] else array[]::text[] end;
  limits constant jsonb := '{"business_name":120,"contact_name":120,"insurer":120,"insurance_policy_number":60,"abn":11,"insurance_valid_until":10}';
begin
  if p_details is null or jsonb_typeof(p_details) <> 'object' or not p_details ?& fields or p_details - fields <> '{}'::jsonb
    or exists (select 1 from jsonb_each(p_details) where jsonb_typeof(value) <> 'string')
    or exists (select 1 from jsonb_each_text(p_details) where length(btrim(value)) not between 2 and (limits ->> key)::integer)
    or p_details ->> 'abn' !~ '^[0-9]{11}$' or p_details ->> 'insurance_valid_until' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  begin
    if (p_details ->> 'insurance_valid_until')::date < (clock_timestamp() at time zone 'Australia/Adelaide')::date then
      raise exception using errcode = 'P0001', message = 'INSURANCE_EXPIRED'; end if;
  exception when invalid_datetime_format or datetime_field_overflow then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
  end;
  perform 1 from public.care_experts where id = expert and active for no key update;
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if (select count(*) from public.audit_events where actor_user_id = p_actor and action = 'care.technician_change_sent'
      and created_at > clock_timestamp() - interval '1 day') >= 10 then raise exception using errcode = 'P0001', message = 'TOO_MANY'; end if;
  delete from public.care_technician_changes where expert_id = expert and status <> 'approved';
  insert into public.care_technician_changes(expert_id, details) values (expert, p_details);
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.technician_change_sent', 'care_expert', expert::text, '{}'::jsonb);
  return public.care_technician_settings(p_actor);
end $$;

create function public.care_technician_checked_details(p_expert uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('business_name', e.business_name, 'insurance_valid_until', e.insurance_valid_until)
    || coalesce((select jsonb_build_object('contact_name', x.contact_name, 'abn', x.abn, 'insurer', x.insurer, 'insurance_policy_number', x.insurance_policy_number)
      from public.care_technician_applications x where x.expert_id = e.id and x.status = 'approved'), '{}'::jsonb)
  from public.care_experts e where e.id = p_expert
$$;

create function public.care_technician_change_queue(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'submitted_at', c.submitted_at, 'details', c.details,
      'current', public.care_technician_checked_details(c.expert_id)) order by c.submitted_at), '[]'::jsonb)
    from public.care_technician_changes c join public.care_experts e on e.id = c.expert_id and e.active where c.status = 'pending');
end $$;

create function public.care_technician_change_decide(p_actor uuid, p_id uuid, p_decision text, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare change public.care_technician_changes; expert uuid;
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_id is null or p_decision is null or p_decision not in ('approved', 'declined') or (p_decision = 'approved') <> (p_note is null)
    or length(btrim(p_note)) not between 10 and 500 then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  -- The expert first, as when the technician sends a new request or deletes their account.
  select expert_id into expert from public.care_technician_changes where id = p_id;
  perform 1 from public.care_experts where id = expert and active for no key update;
  if not found then raise exception using errcode = 'P0001', message = 'CHANGE_GONE'; end if;
  select * into change from public.care_technician_changes where id = p_id for update;
  if change.status = p_decision then return jsonb_build_object('status', p_decision); end if;
  if change.status is distinct from 'pending' then raise exception using errcode = 'P0001', message = 'CHANGE_GONE'; end if;
  if p_decision = 'approved' then
    if (change.details ->> 'insurance_valid_until')::date < (clock_timestamp() at time zone 'Australia/Adelaide')::date then
      raise exception using errcode = 'P0001', message = 'INSURANCE_EXPIRED'; end if;
    update public.care_technician_changes set previous = public.care_technician_checked_details(expert) where id = p_id;
    update public.care_experts set business_name = btrim(change.details ->> 'business_name'),
      insurance_valid_until = (change.details ->> 'insurance_valid_until')::date, updated_at = clock_timestamp() where id = expert;
    update public.care_technician_applications set business_name = btrim(change.details ->> 'business_name'),
      insurance_valid_until = (change.details ->> 'insurance_valid_until')::date, contact_name = btrim(change.details ->> 'contact_name'),
      abn = change.details ->> 'abn', insurer = btrim(change.details ->> 'insurer'), insurance_policy_number = btrim(change.details ->> 'insurance_policy_number')
      where expert_id = expert and status = 'approved' and change.details ? 'abn';
  end if;
  update public.care_technician_changes set status = p_decision, decided_at = clock_timestamp(), decided_by = p_actor, note = btrim(p_note) where id = p_id;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.technician_change_' || p_decision, 'care_expert', expert::text, '{}'::jsonb);
  return jsonb_build_object('status', p_decision);
end $$;

-- Deletes a technician's account. Refused while anything in care_technician_open_items() is open.
-- Kept, because tax law and past customers need it: their jobs, quotes, payments, payouts, invoices, reviews, messages, name, ABN and
-- insurance. Gone: the photo, location, calendar, prices, phone number, description, postal address, membership and the sign-in.
create function public.care_technician_close_account(p_actor uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare expert uuid; open_items jsonb;
begin
  if exists (select 1 from public.care_closed_technicians where user_id = p_actor) then return; end if;
  expert := public.care_settings_expert(p_actor);
  -- Jobs before the expert, like every booking command. A booking that is being made now either finishes first, and is counted
  -- below, or waits and then finds the technician gone.
  perform 1 from public.care_journeys j where j.expert_id is null and j.state in ('review', 'quotes_ready')
    and exists (select 1 from public.care_technician_invitations i where i.journey_id = j.id and i.expert_id = expert and i.active)
    order by j.id for update;
  perform 1 from public.care_experts where id = expert for update;
  -- The button was tapped twice: the other one finished while this one waited.
  if exists (select 1 from public.care_closed_technicians where user_id = p_actor) then return; end if;
  open_items := public.care_technician_open_items(expert);
  if (open_items ->> 'bookings')::integer + (open_items ->> 'unfinished')::integer + (open_items ->> 'unpaid')::integer > 0
    or open_items ->> 'guarantee_until' is not null or (open_items ->> 'reserve_cents')::integer > 0 then
    raise exception using errcode = 'P0001', message = 'ACCOUNT_BUSY'; end if;

  -- Takes back the prices customers could still choose (care_technician_invitation_withdraw).
  update public.care_technician_invitations i set active = false, updated_at = clock_timestamp() from public.care_journeys j
    where j.id = i.journey_id and i.expert_id = expert and i.active and j.expert_id is null and j.state in ('review', 'quotes_ready');
  delete from public.care_hidden_technicians where expert_id = expert;
  delete from public.care_job_memberships where expert_id = expert;
  delete from public.care_technician_changes where expert_id = expert and status <> 'approved';
  delete from public.care_technician_locations where expert_id = expert;
  delete from public.care_google_calendars where expert_id = expert;
  delete from public.care_technician_busy_times where expert_id = expert;
  delete from public.care_technician_cleaning_prices where expert_id = expert;
  delete from public.technician_packs where expert_id = expert and sent_at is null;
  update public.care_technician_applications set phone = '00000000', description = 'No longer with Skycar.' where expert_id = expert;
  update public.care_experts set active = false, description = 'No longer with Skycar.', updated_at = clock_timestamp() where id = expert;
  update public.care_technician_accounts set active = false where expert_id = expert;
  delete from public.user_roles where user_id = p_actor and role = 'technician';
  insert into public.care_closed_technicians(user_id, expert_id) values (p_actor, expert);
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.technician_account_deleted', 'care_expert', expert::text, '{}'::jsonb);
end $$;

-- Deleted accounts whose photo files and sign-in are still to be removed: one person's, or the oldest few.
create function public.care_closed_technicians_due(p_user uuid default null, p_limit integer default 10) returns table(user_id uuid, photos uuid[])
language sql stable security definer set search_path = '' as $$
  select c.user_id, coalesce((select array_agg(p.id) from public.care_technician_photos p where p.user_id = c.user_id), '{}')
  from public.care_closed_technicians c where c.login_removed_at is null and (p_user is null or c.user_id = p_user)
  order by c.closed_at limit p_limit
$$;
create function public.care_closed_technician_done(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.care_closed_technicians where user_id = p_user) then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  delete from public.care_technician_photos where user_id = p_user;
  update public.care_closed_technicians set login_removed_at = coalesce(login_removed_at, clock_timestamp()) where user_id = p_user;
end $$;

revoke all on function public.care_invitation_needs_visible(), public.care_settings_expert(uuid), public.care_technician_open_items(uuid),
  public.care_technician_checked_details(uuid) from public, anon, authenticated, service_role;
revoke all on function public.care_expert_is_hidden(uuid), public.care_technician_settings(uuid), public.care_technician_visibility(uuid, boolean),
  public.care_technician_details_save(uuid, text, text), public.care_technician_change_send(uuid, jsonb), public.care_technician_change_queue(uuid),
  public.care_technician_change_decide(uuid, uuid, text, text), public.care_technician_close_account(uuid),
  public.care_closed_technicians_due(uuid, integer), public.care_closed_technician_done(uuid) from public, anon, authenticated;
grant execute on function public.care_expert_is_hidden(uuid), public.care_technician_settings(uuid), public.care_technician_visibility(uuid, boolean),
  public.care_technician_details_save(uuid, text, text), public.care_technician_change_send(uuid, jsonb), public.care_technician_change_queue(uuid),
  public.care_technician_change_decide(uuid, uuid, text, text), public.care_technician_close_account(uuid),
  public.care_closed_technicians_due(uuid, integer), public.care_closed_technician_done(uuid) to service_role;
commit;
