begin;

-- One technician account per mobile number, a code that proves the number is theirs, and the same code as a second step at sign-in
-- (Marcel, 1 January 2027, D-062, docs/TECHNICIAN_PHONES.md).
--
-- Replaces care_technician_details_save() from 20270225090000: it no longer changes the phone number. Everything else is new.
-- Nobody is told that a number is already registered unless they proved it is theirs. Staff always see it.

-- An Australian mobile number in one form (+614...), or null.
create function public.care_mobile(p_phone text) returns text
language sql immutable security invoker set search_path = '' as $$
  select '+61' || substring(regexp_replace(p_phone, '[^0-9]', '', 'g') from '^(?:0061|61|)0?(4[0-9]{8})$')
$$;

-- The numbers in use: one account per number, and one number per account. `how` says who checked it. "practice" is a code that was
-- never really sent, and counts as not checked once texts are on.
create table public.care_technician_phones (
  phone text primary key check (phone ~ '^\+614[0-9]{8}$'),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  how text check (how in ('code', 'staff', 'practice')),
  checked_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check ((how is null) = (checked_at is null))
);

-- Numbers staff must look at: one that another account holds, or a new one while codes are switched off. proven = the code was right.
create table public.care_technician_phone_requests (
  user_id uuid primary key references auth.users(id) on delete cascade,
  phone text not null check (phone ~ '^\+614[0-9]{8}$'),
  proven boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'declined')),
  note text check (note is null or length(note) between 10 and 500),
  submitted_at timestamptz not null default clock_timestamp(),
  check ((status = 'declined') = (note is not null))
);

-- Codes are kept for a day, to limit them. Only a keyed hash, never the code.
create table public.care_phone_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  phone text not null check (phone ~ '^\+614[0-9]{8}$'),
  hash text not null check (hash ~ '^[0-9a-f]{64}$'),
  tries integer not null default 0,
  used boolean not null default false,
  sent_at timestamptz not null default clock_timestamp()
);
create index care_phone_codes_user_idx on public.care_phone_codes(user_id, sent_at desc);
create index care_phone_codes_phone_idx on public.care_phone_codes(phone);
create index care_phone_codes_sent_idx on public.care_phone_codes(sent_at);

-- Sign-ins that gave the code as well as the password, and phones that were remembered. Both last 180 days. A phone is known by a hash only.
create table public.care_sign_in_passes (
  session_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  practice boolean not null,
  created_at timestamptz not null default clock_timestamp()
);
create index care_sign_in_passes_user_idx on public.care_sign_in_passes(user_id);
create table public.care_sign_in_devices (
  user_id uuid not null references auth.users(id) on delete cascade,
  device text not null check (device ~ '^[0-9a-f]{64}$'),
  practice boolean not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (user_id, device)
);

alter table public.care_sign_in_passes enable row level security;
alter table public.care_sign_in_devices enable row level security;
alter table public.care_technician_phones enable row level security;
alter table public.care_technician_phone_requests enable row level security;
alter table public.care_phone_codes enable row level security;
revoke all on public.care_technician_phones, public.care_technician_phone_requests, public.care_phone_codes, public.care_sign_in_passes, public.care_sign_in_devices from public, anon, authenticated, service_role;

-- Technicians who already have an account keep their number. When two have the same one, the first keeps it and the other is asked for theirs.
insert into public.care_technician_phones(phone, user_id)
  select public.care_mobile(x.phone), x.user_id from public.care_technician_applications x
    join public.care_technician_accounts a on a.user_id = x.user_id and a.active
    where x.status = 'approved' and public.care_mobile(x.phone) is not null order by x.decided_at, x.id
  on conflict do nothing;

-- Everyone who takes or frees a number waits here. Always after the application row, as when staff decide on one.
create function public.care_phone_lock() returns void language sql volatile security invoker set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('care:technician-phones', 0))
$$;

-- Technicians and people who are applying. Never staff.
create function public.care_phone_person(p_actor uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null or not exists (select 1 from auth.users where id = p_actor and email_confirmed_at is not null)
    or not exists (select 1 from public.user_roles where user_id = p_actor and role in ('customer', 'technician'))
    or exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin')
    or exists (select 1 from public.care_closed_technicians where user_id = p_actor) then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
end $$;

-- Gives a number to an account and frees the account's old one. False when someone else holds it. The caller has the lock.
create function public.care_phone_take(p_user uuid, p_phone text, p_how text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.care_technician_phones where phone = p_phone and user_id <> p_user) then return false; end if;
  delete from public.care_technician_phones where user_id = p_user and phone <> p_phone;
  insert into public.care_technician_phones(phone, user_id, how, checked_at) values (p_phone, p_user, p_how, case when p_how is not null then clock_timestamp() end)
    on conflict (phone) do update set how = coalesce(excluded.how, care_technician_phones.how), checked_at = coalesce(excluded.checked_at, care_technician_phones.checked_at);
  delete from public.care_technician_phone_requests where user_id = p_user;
  -- Skycar calls approved technicians on this number. An applicant's comes with the application.
  update public.care_technician_applications set phone = p_phone where user_id = p_user and status = 'approved' and public.care_mobile(phone) is distinct from p_phone;
  return true;
end $$;

create function public.care_technician_phone_state(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.care_phone_person(p_actor);
  return jsonb_build_object(
    'technician', exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician'),
    'number', (select phone from public.care_technician_phones where user_id = p_actor),
    'how', (select how from public.care_technician_phones where user_id = p_actor),
    -- An applicant hears about a double number only after the code proved it is theirs.
    'request', (select jsonb_build_object('phone', r.phone, 'status', r.status, 'note', r.note, 'proven', r.proven) from public.care_technician_phone_requests r
      where r.user_id = p_actor and (r.proven or exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician'))));
end $$;

-- Counts a code before it is sent. The answer never depends on whether the number is registered.
create function public.care_phone_code_start(p_actor uuid, p_phone text, p_hash text, p_per_person integer, p_per_phone integer, p_total integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare mobile text := public.care_mobile(p_phone); code uuid;
begin
  perform public.care_phone_person(p_actor);
  if mobile is null or p_hash is null or p_per_person is null or p_per_phone is null or p_total is null then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('care:phone-codes', 0));
  delete from public.care_phone_codes where sent_at <= clock_timestamp() - interval '1 day';
  if exists (select 1 from public.care_phone_codes where user_id = p_actor and sent_at > clock_timestamp() - interval '1 minute') then
    raise exception using errcode = 'P0001', message = 'TOO_SOON'; end if;
  if (select count(*) from public.care_phone_codes where user_id = p_actor) >= p_per_person
    or (select count(*) from public.care_phone_codes where phone = mobile) >= p_per_phone
    or (select count(*) from public.care_phone_codes) >= p_total then raise exception using errcode = 'P0001', message = 'TOO_MANY'; end if;
  insert into public.care_phone_codes(user_id, phone, hash) values (p_actor, mobile, p_hash) returning id into code;
  return code;
end $$;

-- 'checked', 'taken' (right code, but another account holds the number: staff are asked), 'wrong' or 'expired'. Only the newest code counts,
-- for 10 minutes and 5 tries.
create function public.care_phone_code_confirm(p_actor uuid, p_phone text, p_hash text, p_practice boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare mobile text := public.care_mobile(p_phone); code public.care_phone_codes; taken boolean;
begin
  perform public.care_phone_person(p_actor);
  if mobile is null or p_hash is null or p_practice is null then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  perform 1 from public.care_technician_applications where user_id = p_actor for update;
  select * into code from public.care_phone_codes where user_id = p_actor order by sent_at desc limit 1 for update;
  if code.id is null or code.phone <> mobile or code.used or code.tries >= 5 or code.sent_at <= clock_timestamp() - interval '10 minutes' then return 'expired'; end if;
  if code.hash <> p_hash then
    update public.care_phone_codes set tries = tries + 1 where id = code.id;
    return case when code.tries >= 4 then 'expired' else 'wrong' end;
  end if;
  update public.care_phone_codes set used = true where id = code.id;
  perform public.care_phone_lock();
  taken := not public.care_phone_take(p_actor, mobile, case when p_practice then 'practice' else 'code' end);
  if taken then
    insert into public.care_technician_phone_requests(user_id, phone, proven) values (p_actor, mobile, not p_practice)
      on conflict (user_id) do update set phone = excluded.phone, proven = excluded.proven, status = 'pending', note = null, submitted_at = clock_timestamp();
  end if;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, case when taken then 'care.technician_phone_taken' else 'care.technician_phone_checked' end, 'care_technician_phone', p_actor::text, '{}'::jsonb);
  return case when taken then 'taken' else 'checked' end;
end $$;

-- Does this sign-in still need the code? Only for technicians with a number. Asked on every request, so it only reads.
create function public.care_sign_in_needed(p_actor uuid, p_session uuid, p_practice boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.care_technician_phones where user_id = p_actor)
    and exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician')
    and not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin')
    and not exists (select 1 from public.care_sign_in_passes where session_id = p_session and user_id = p_actor and (p_practice or not practice) and created_at > clock_timestamp() - interval '180 days')
$$;

-- After the right password on a phone that was remembered: no code.
create function public.care_sign_in_remembered(p_actor uuid, p_session uuid, p_device text, p_practice boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare known boolean;
begin
  select practice into known from public.care_sign_in_devices where user_id = p_actor and device = p_device and (p_practice or not practice) and created_at > clock_timestamp() - interval '180 days';
  if not found or p_session is null then return false; end if;
  insert into public.care_sign_in_passes(session_id, user_id, practice) values (p_session, p_actor, known) on conflict do nothing;
  return true;
end $$;

-- The code at sign-in, always for the number Skycar has. p_device: remember this phone.
create function public.care_sign_in_confirm(p_actor uuid, p_session uuid, p_hash text, p_practice boolean, p_device text) returns text
language plpgsql security definer set search_path = '' as $$
declare answer text;
begin
  if p_session is null then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  answer := public.care_phone_code_confirm(p_actor, (select phone from public.care_technician_phones where user_id = p_actor), p_hash, p_practice);
  if answer = 'checked' then
    delete from public.care_sign_in_passes where user_id = p_actor and (session_id = p_session or created_at <= clock_timestamp() - interval '180 days');
    insert into public.care_sign_in_passes(session_id, user_id, practice) values (p_session, p_actor, p_practice);
    delete from public.care_sign_in_devices where user_id = p_actor and (device = p_device or created_at <= clock_timestamp() - interval '180 days');
    if p_device is not null then insert into public.care_sign_in_devices(user_id, device, practice) values (p_actor, p_device, p_practice); end if;
  end if;
  return answer;
end $$;

-- While codes are off, or when someone at sign-in no longer has their old number, the new number waits for staff. The answer is the same
-- for every number.
create function public.care_technician_phone_ask(p_actor uuid, p_phone text) returns void
language plpgsql security definer set search_path = '' as $$
declare mobile text := public.care_mobile(p_phone);
begin
  perform public.care_settings_expert(p_actor);
  if mobile is null then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  perform public.care_phone_lock();
  if (select count(*) from public.audit_events where actor_user_id = p_actor and action = 'care.technician_phone_asked' and created_at > clock_timestamp() - interval '1 day') >= 10 then
    raise exception using errcode = 'P0001', message = 'TOO_MANY'; end if;
  delete from public.care_technician_phone_requests where user_id = p_actor;
  if not exists (select 1 from public.care_technician_phones where user_id = p_actor and phone = mobile) then
    insert into public.care_technician_phone_requests(user_id, phone) values (p_actor, mobile); end if;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.technician_phone_asked', 'care_technician_phone', p_actor::text, '{}'::jsonb);
end $$;

-- May this application be sent while codes are on? Yes with a checked number, or one whose code was right and that staff still have to sort out.
create function public.care_phone_ready(p_actor uuid, p_phone text, p_practice boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.care_technician_phones where user_id = p_actor and phone = public.care_mobile(p_phone) and (how in ('code', 'staff') or (p_practice and how = 'practice')))
    or exists (select 1 from public.care_technician_phone_requests where user_id = p_actor and phone = public.care_mobile(p_phone) and status = 'pending' and (proven or p_practice))
$$;

-- An application whose number someone else holds goes to staff without telling the applicant. It can't be approved until that is sorted out.
create function public.care_application_phone() returns trigger
language plpgsql security definer set search_path = '' as $$
declare mobile text := public.care_mobile(new.phone);
begin
  if new.status = 'pending' then
    perform public.care_phone_lock();
    delete from public.care_technician_phone_requests where user_id = new.user_id and phone is distinct from mobile;
    if exists (select 1 from public.care_technician_phones where phone = mobile and user_id <> new.user_id) then
      insert into public.care_technician_phone_requests(user_id, phone) values (new.user_id, mobile)
        on conflict (user_id) do update set status = 'pending', note = null, submitted_at = clock_timestamp(); end if;
  elsif new.status = 'approved' and old.status <> 'approved' then
    if mobile is null then raise exception using errcode = 'P0001', message = 'PHONE_NOT_MOBILE'; end if;
    perform public.care_phone_lock();
    if not public.care_phone_take(new.user_id, mobile, null) then raise exception using errcode = 'P0001', message = 'PHONE_IN_USE'; end if;
  end if;
  return null;
end $$;
create trigger care_application_phone_sent after insert on public.care_technician_applications for each row when (new.status = 'pending') execute function public.care_application_phone();
create trigger care_application_phone_changed after update of status, phone on public.care_technician_applications for each row
  when (new.status is distinct from old.status or (new.status = 'pending' and new.phone is distinct from old.phone)) execute function public.care_application_phone();

-- A deleted account gives its number back.
create function public.care_closed_technician_phone() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.care_phone_lock();
  delete from public.care_technician_phones where user_id = new.user_id;
  delete from public.care_technician_phone_requests where user_id = new.user_id;
  delete from public.care_phone_codes where user_id = new.user_id;
  delete from public.care_sign_in_passes where user_id = new.user_id;
  delete from public.care_sign_in_devices where user_id = new.user_id;
  return null;
end $$;
create trigger care_closed_technician_phone after insert on public.care_closed_technicians for each row execute function public.care_closed_technician_phone();

-- A name staff recognise an account by.
create function public.care_phone_owner_name(p_user uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce((select e.business_name from public.care_technician_accounts a join public.care_experts e on e.id = a.expert_id where a.user_id = p_user),
    (select business_name || ' (applicant)' from public.care_technician_applications where user_id = p_user), (select email::text from auth.users where id = p_user), 'An account without a name');
end $$;

-- For staff: numbers to decide on, technicians without a checked number, and applications that share an ABN with another account.
create function public.care_phone_queue(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  return jsonb_build_object(
    'requests', (select coalesce(jsonb_agg(jsonb_build_object('user_id', r.user_id, 'name', public.care_phone_owner_name(r.user_id), 'phone', r.phone, 'proven', r.proven, 'submitted_at', r.submitted_at,
        'current', (select p.phone from public.care_technician_phones p where p.user_id = r.user_id),
        'used_by', (select public.care_phone_owner_name(p.user_id) from public.care_technician_phones p where p.phone = r.phone and p.user_id <> r.user_id)) order by r.submitted_at), '[]'::jsonb)
      from public.care_technician_phone_requests r where r.status = 'pending'),
    'unchecked', (select coalesce(jsonb_agg(jsonb_build_object('name', e.business_name, 'phone', p.phone) order by e.business_name), '[]'::jsonb)
      from public.care_technician_accounts a join public.care_experts e on e.id = a.expert_id and e.active
      left join public.care_technician_phones p on p.user_id = a.user_id where a.active and coalesce(p.how, 'practice') = 'practice'),
    'same_abn', (select coalesce(jsonb_object_agg(x.id, o.names), '{}'::jsonb) from public.care_technician_applications x
      cross join lateral (select jsonb_agg(y.business_name || case when c.user_id is not null then ' (deleted account)' else '' end order by y.business_name) as names
        from public.care_technician_applications y left join public.care_closed_technicians c on c.user_id = y.user_id
        where y.abn = x.abn and y.id <> x.id and y.status <> 'declined') o
      where x.status = 'pending' and o.names is not null));
end $$;

-- p_move: staff spoke to the person and take the number away from the account that had it, for example after a number was given to someone new.
create function public.care_phone_decide(p_actor uuid, p_user uuid, p_phone text, p_decision text, p_move boolean, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare request public.care_technician_phone_requests; previous uuid;
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_user is null or p_phone is null or p_move is null or p_decision is null or p_decision not in ('approved', 'declined') or (p_decision = 'approved') <> (p_note is null)
    or length(btrim(p_note)) not between 10 and 500 then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  perform 1 from public.care_technician_applications where user_id = p_user for update;
  perform public.care_phone_lock();
  select * into request from public.care_technician_phone_requests where user_id = p_user and phone = p_phone and status = 'pending' for update;
  if not found then raise exception using errcode = 'P0001', message = 'PHONE_CHANGED'; end if;
  if p_decision = 'declined' then
    update public.care_technician_phone_requests set status = 'declined', note = btrim(p_note) where user_id = p_user;
  else
    select user_id into previous from public.care_technician_phones where phone = p_phone and user_id <> p_user;
    if previous is not null then
      if not p_move then raise exception using errcode = 'P0001', message = 'PHONE_IN_USE'; end if;
      delete from public.care_technician_phones where phone = p_phone;
    end if;
    perform public.care_phone_take(p_user, p_phone, case when request.proven then 'code' else 'staff' end);
    -- The old phone may be lost or stolen: every sign-in of this account needs a new code.
    delete from public.care_sign_in_passes where user_id = p_user;
    delete from public.care_sign_in_devices where user_id = p_user;
  end if;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.technician_phone_' || p_decision, 'care_technician_phone', p_user::text, jsonb_build_object('taken_from', previous));
  return jsonb_build_object('status', p_decision);
end $$;

-- As in 20270225090000, but the phone number is only changed above. The website from before this script still sends it, unchanged.
create or replace function public.care_technician_details_save(p_actor uuid, p_description text, p_phone text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare expert uuid := public.care_settings_expert(p_actor);
begin
  if p_description is null or length(btrim(p_description)) not between 10 and 1000 then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  if p_phone is not null and not exists (select 1 from public.care_technician_applications where expert_id = expert and user_id = p_actor and status = 'approved' and phone = btrim(p_phone)) then
    raise exception using errcode = 'P0001', message = 'PHONE_NEEDS_CHECK'; end if;
  update public.care_experts set description = btrim(p_description), updated_at = clock_timestamp() where id = expert and active;
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.technician_details_saved', 'care_expert', expert::text, '{}'::jsonb);
  return public.care_technician_settings(p_actor);
end $$;

revoke all on function public.care_mobile(text), public.care_phone_lock(), public.care_phone_person(uuid), public.care_phone_take(uuid, text, text), public.care_application_phone(),
  public.care_closed_technician_phone(), public.care_phone_owner_name(uuid) from public, anon, authenticated, service_role;
revoke all on function public.care_sign_in_needed(uuid, uuid, boolean), public.care_sign_in_remembered(uuid, uuid, text, boolean), public.care_sign_in_confirm(uuid, uuid, text, boolean, text), public.care_technician_phone_state(uuid), public.care_phone_code_start(uuid, text, text, integer, integer, integer), public.care_phone_code_confirm(uuid, text, text, boolean),
  public.care_technician_phone_ask(uuid, text), public.care_phone_ready(uuid, text, boolean), public.care_phone_queue(uuid), public.care_phone_decide(uuid, uuid, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.care_sign_in_needed(uuid, uuid, boolean), public.care_sign_in_remembered(uuid, uuid, text, boolean), public.care_sign_in_confirm(uuid, uuid, text, boolean, text), public.care_technician_phone_state(uuid), public.care_phone_code_start(uuid, text, text, integer, integer, integer), public.care_phone_code_confirm(uuid, text, text, boolean),
  public.care_technician_phone_ask(uuid, text), public.care_phone_ready(uuid, text, boolean), public.care_phone_queue(uuid), public.care_phone_decide(uuid, uuid, text, text, boolean, text) to service_role;
commit;
