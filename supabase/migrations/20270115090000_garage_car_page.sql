begin;

-- The Garage car page: details, dates, kilometres, services, reminders, notes and documents for each car.
-- Everything here is typed in by the owner. Nothing is checked with a registry, an insurer or a workshop.
-- Replaces no existing function, trigger or check. Takes the place of the unreleased reminders in PR 187.

create table public.vehicle_details (
  vehicle_id uuid primary key references public.vehicles(id) on delete cascade,
  fuel text check (fuel in ('petrol','diesel','hybrid','electric','lpg')),
  transmission text check (transmission in ('automatic','manual')),
  vin text check (vin ~ '^[A-Z0-9]{5,17}$'),
  rego_expires_on date check (rego_expires_on between date '2000-01-01' and date '2100-12-31'),
  service_due_on date check (service_due_on between date '2000-01-01' and date '2100-12-31'),
  service_due_km integer check (service_due_km between 0 and 2000000),
  insurance_cover text check (insurance_cover in ('comprehensive','third_party_fire_theft','third_party')),
  insurer text check (length(insurer) between 1 and 80),
  insurance_renews_on date check (insurance_renews_on between date '2000-01-01' and date '2100-12-31'),
  updated_at timestamptz not null default clock_timestamp()
);

-- The id is the retry key the browser sent, so a repeated save never adds a second entry.
create table public.vehicle_entries (
  id uuid primary key,
  vehicle_id uuid not null references public.vehicles(id) on delete cascade,
  kind text not null check (kind in ('odometer','service','reminder','note')),
  on_date date check (on_date between date '1950-01-01' and date '2100-12-31'),
  km integer check (km between 0 and 2000000),
  body text check (length(body) between 1 and 2000),
  done_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check (case kind when 'odometer' then on_date is not null and km is not null and body is null
    when 'service' then on_date is not null
    when 'reminder' then on_date is not null and body is not null and km is null
    else body is not null and on_date is null and km is null end)
);
create index vehicle_entries_vehicle_idx on public.vehicle_entries(vehicle_id, created_at desc);

alter table public.vehicle_details enable row level security;
alter table public.vehicle_entries enable row level security;
revoke all on public.vehicle_details, public.vehicle_entries from public, anon, authenticated;
grant select on public.vehicle_details, public.vehicle_entries to authenticated;
create policy vehicle_details_owner_read on public.vehicle_details for select to authenticated
  using (exists (select 1 from public.vehicles v where v.id = vehicle_id and v.owner_id = auth.uid()));
create policy vehicle_entries_owner_read on public.vehicle_entries for select to authenticated
  using (exists (select 1 from public.vehicles v where v.id = vehicle_id and v.owner_id = auth.uid()));

-- Commands: details (any of the detail fields, null clears one), odometer, service, reminder, note, finish and remove (an entry).
create function public.garage_car_command(p_vehicle_id uuid, p_command text, p_payload jsonb, p_key uuid, p_request_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  vehicle public.vehicles%rowtype;
  before_row public.vehicle_details%rowtype;
  after_row public.vehicle_details%rowtype;
  entry public.vehicle_entries%rowtype;
  allowed text[];
  changed text[];
  today date := (clock_timestamp() at time zone 'Australia/Adelaide')::date;
begin
  if actor is null then raise exception 'UNAUTHENTICATED'; end if;
  allowed := case p_command
    when 'details' then array['fuel','transmission','vin','rego_expires_on','service_due_on','service_due_km','insurance_cover','insurer','insurance_renews_on']
    when 'odometer' then array['on_date','km'] when 'service' then array['on_date','km','body']
    when 'reminder' then array['on_date','body'] when 'note' then array['body']
    when 'finish' then array['entry_id'] when 'remove' then array['entry_id'] end;
  if allowed is null or p_vehicle_id is null or p_key is null or p_request_id is null or p_payload is null
    or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text) > 8192
    or exists (select 1 from jsonb_each(p_payload) f where not (f.key = any(allowed))
      or jsonb_typeof(f.value) not in ('null', case when f.key in ('km','service_due_km') then 'number' else 'string' end)
      or (f.key like '%\_on' or f.key = 'on_date') and f.value #>> '{}' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
  then raise exception 'VALIDATION_FAILED'; end if;

  -- One change at a time for each car.
  select * into vehicle from public.vehicles where id = p_vehicle_id and owner_id = actor for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if vehicle.archived_at is not null then raise exception 'VEHICLE_ARCHIVED'; end if;

  if p_command = 'details' then
    select * into before_row from public.vehicle_details where vehicle_id = vehicle.id;
    after_row := jsonb_populate_record(before_row, p_payload);
    after_row.vehicle_id := vehicle.id; after_row.updated_at := clock_timestamp();
    select array_agg(f order by f) into changed from unnest(allowed) f where to_jsonb(before_row)->f is distinct from to_jsonb(after_row)->f;
    if changed is null then return; end if;
    delete from public.vehicle_details where vehicle_id = vehicle.id;
    insert into public.vehicle_details values (after_row.*);
    insert into public.vehicle_history(vehicle_id,event_type,occurred_at,source,payload)
      values (vehicle.id,'vehicle_details_updated',after_row.updated_at,'garage',jsonb_build_object('changed_fields',changed));
  elsif p_command in ('finish','remove') then
    select * into entry from public.vehicle_entries where id = (p_payload->>'entry_id')::uuid and vehicle_id = vehicle.id;
    if not found then
      if p_command = 'remove' then return; end if;
      raise exception 'NOT_FOUND';
    end if;
    if p_command = 'finish' then
      if entry.kind <> 'reminder' then raise exception 'VALIDATION_FAILED'; end if;
      if entry.done_at is not null then return; end if;
      update public.vehicle_entries set done_at = clock_timestamp() where id = entry.id;
      insert into public.vehicle_history(vehicle_id,event_type,occurred_at,source,payload)
        values (vehicle.id,'reminder_done',clock_timestamp(),'garage',jsonb_build_object('entry_id',entry.id,'body',entry.body));
    else
      delete from public.vehicle_entries where id = entry.id;
      delete from public.vehicle_history where vehicle_id = vehicle.id and source = 'garage' and payload->>'entry_id' = entry.id::text;
    end if;
  else
    select * into entry from public.vehicle_entries where id = p_key;
    if found then
      if entry.vehicle_id <> vehicle.id or entry.kind <> p_command or entry.km is distinct from (p_payload->>'km')::integer
        or entry.on_date is distinct from (p_payload->>'on_date')::date or entry.body is distinct from btrim(p_payload->>'body')
      then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
      return;
    end if;
    -- A day of leeway for owners whose day starts before Adelaide's.
    if p_command in ('odometer','service') and (p_payload->>'on_date')::date > today + 1 then raise exception 'VALIDATION_FAILED'; end if;
    if (select count(*) from public.vehicle_entries where vehicle_id = vehicle.id) >= 1000 then raise exception 'TOO_MANY'; end if;
    insert into public.vehicle_entries(id,vehicle_id,kind,on_date,km,body)
      values (p_key,vehicle.id,p_command,(p_payload->>'on_date')::date,(p_payload->>'km')::integer,btrim(p_payload->>'body')) returning * into entry;
    if p_command in ('odometer','service') then
      insert into public.vehicle_history(vehicle_id,event_type,occurred_at,source,payload)
        values (vehicle.id,p_command || '_added',least((entry.on_date + time '12:00') at time zone 'Australia/Adelaide',entry.created_at),'garage',
          jsonb_strip_nulls(jsonb_build_object('entry_id',entry.id,'km',entry.km,'body',entry.body)));
    end if;
  end if;
  insert into public.audit_events(actor_user_id,action,resource_type,resource_id,request_id,metadata)
    values (actor,'garage_car_' || p_command,'vehicle',vehicle.id::text,p_request_id::text,jsonb_strip_nulls(jsonb_build_object('entry_id',entry.id,'changed_fields',changed)));
exception
  when check_violation or invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'VALIDATION_FAILED';
end;
$$;
revoke all on function public.garage_car_command(uuid,text,jsonb,uuid,uuid) from public, anon;
grant execute on function public.garage_car_command(uuid,text,jsonb,uuid,uuid) to authenticated;

-- Documents sit beside the car photos in private storage. The name is what the owner's file was called.
alter table public.media_assets add column label text check (length(label) between 1 and 120);
grant select (label) on public.media_assets to authenticated;

-- Only the server calls these two: it checks the file itself and stores it first.
create function public.garage_save_vehicle_document(p_actor uuid, p_vehicle_id uuid, p_asset_id uuid, p_object_path text, p_label text,
  p_mime_type text, p_size_bytes bigint, p_content_sha256 text, p_key uuid, p_request_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  vehicle public.vehicles%rowtype;
  extension text := case p_mime_type when 'application/pdf' then 'pdf' when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/webp' then 'webp' end;
begin
  if p_actor is null or p_asset_id is null or p_key is null or p_request_id is null or p_label is null or extension is null
    or p_size_bytes is null or p_size_bytes not between 1 and 10000000 or p_content_sha256 is null
    or p_object_path is distinct from p_actor || '/vehicles/' || p_vehicle_id || '/' || p_asset_id || '/document.' || extension
  then raise exception 'VALIDATION_FAILED'; end if;
  select * into vehicle from public.vehicles where id = p_vehicle_id and owner_id = p_actor for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if vehicle.archived_at is not null then raise exception 'VEHICLE_ARCHIVED'; end if;
  if exists (select 1 from public.media_assets where id = p_asset_id and vehicle_id = vehicle.id and content_sha256 = p_content_sha256) then return; end if;
  if (select count(*) from public.media_assets where vehicle_id = vehicle.id and purpose = 'vehicle_document') >= 100 then raise exception 'TOO_MANY'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'private-media' and name = p_object_path) then raise exception 'FILE_NOT_UPLOADED'; end if;
  insert into public.media_assets(id,owner_id,vehicle_id,bucket,object_path,purpose,mime_type,size_bytes,idempotency_key,content_sha256,processing_state,label)
    values (p_asset_id,p_actor,vehicle.id,'private-media',p_object_path,'vehicle_document',p_mime_type,p_size_bytes,p_key,p_content_sha256,'stored',p_label);
  insert into public.vehicle_history(vehicle_id,event_type,occurred_at,source,payload)
    values (vehicle.id,'document_added',clock_timestamp(),'garage',jsonb_build_object('asset_id',p_asset_id,'body',p_label));
  insert into public.audit_events(actor_user_id,action,resource_type,resource_id,request_id,metadata)
    values (p_actor,'vehicle_document_added','vehicle',vehicle.id::text,p_request_id::text,jsonb_build_object('asset_id',p_asset_id,'mime_type',p_mime_type,'size_bytes',p_size_bytes));
exception when check_violation then raise exception 'VALIDATION_FAILED';
end;
$$;

-- Forgets a document or a car photo, after the server has deleted the file.
create function public.garage_remove_vehicle_file(p_actor uuid, p_vehicle_id uuid, p_asset_id uuid, p_request_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.media_assets where id = p_asset_id and owner_id = p_actor and vehicle_id = p_vehicle_id and purpose in ('vehicle_document','vehicle_original');
  if not found then return; end if;
  delete from public.vehicle_history where vehicle_id = p_vehicle_id and source = 'garage' and payload->>'asset_id' = p_asset_id::text;
  insert into public.audit_events(actor_user_id,action,resource_type,resource_id,request_id,metadata)
    values (p_actor,'vehicle_file_removed','vehicle',p_vehicle_id::text,p_request_id::text,jsonb_build_object('asset_id',p_asset_id));
end;
$$;
revoke all on function public.garage_save_vehicle_document(uuid,uuid,uuid,text,text,text,bigint,text,uuid,uuid) from public, anon, authenticated;
revoke all on function public.garage_remove_vehicle_file(uuid,uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.garage_save_vehicle_document(uuid,uuid,uuid,text,text,text,bigint,text,uuid,uuid) to service_role;
grant execute on function public.garage_remove_vehicle_file(uuid,uuid,uuid,uuid) to service_role;

commit;
