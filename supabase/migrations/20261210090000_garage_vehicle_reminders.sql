-- Garage reminders (#170): rego expiry, next service (date and/or km) and insurance renewal per car.
-- The Garage home lists what is coming up, so owners have a reason to come back each month.
--
-- Owners read their own reminders (RLS). Writes go only through garage_set_vehicle_reminders, which
-- checks ownership with auth.uid() and audits the change. garage_mutate_vehicle is not re-created.
-- No new sequence (the vehicle id is the key).

create table public.vehicle_reminders (
  vehicle_id uuid primary key references public.vehicles(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  rego_expires_on date check (rego_expires_on between date '2000-01-01' and date '2100-12-31'),
  service_due_on date check (service_due_on between date '2000-01-01' and date '2100-12-31'),
  service_due_km integer check (service_due_km between 0 and 2000000),
  insurance_renews_on date check (insurance_renews_on between date '2000-01-01' and date '2100-12-31'),
  updated_at timestamptz not null default clock_timestamp()
);
create index vehicle_reminders_owner_idx on public.vehicle_reminders(owner_id);

alter table public.vehicle_reminders enable row level security;
revoke all on public.vehicle_reminders from public, anon, authenticated;
grant select on public.vehicle_reminders to authenticated;
grant select on public.vehicle_reminders to service_role;
create policy vehicle_reminders_owner_read on public.vehicle_reminders
  for select to authenticated using (owner_id = auth.uid());

-- p_payload: any of rego_expires_on, service_due_on, insurance_renews_on (YYYY-MM-DD or null) and
-- service_due_km (integer or null). Keys left out keep their value; null clears it.
create function public.garage_set_vehicle_reminders(p_vehicle_id uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  vehicle_owner uuid;
  existing_row public.vehicle_reminders;
  next_row public.vehicle_reminders;
  key text;
begin
  if actor is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_vehicle_id is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text) > 1024
    or exists (select 1 from jsonb_object_keys(p_payload) k where k not in ('rego_expires_on','service_due_on','service_due_km','insurance_renews_on'))
  then raise exception 'VALIDATION_FAILED'; end if;
  foreach key in array array['rego_expires_on','service_due_on','insurance_renews_on'] loop
    if p_payload ? key and jsonb_typeof(p_payload->key) <> 'null'
      and (jsonb_typeof(p_payload->key) <> 'string' or (p_payload->>key) !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    then raise exception 'VALIDATION_FAILED'; end if;
  end loop;
  if p_payload ? 'service_due_km' and jsonb_typeof(p_payload->'service_due_km') <> 'null'
    and (jsonb_typeof(p_payload->'service_due_km') <> 'number' or (p_payload->>'service_due_km') !~ '^[0-9]{1,7}$')
  then raise exception 'VALIDATION_FAILED'; end if;

  select v.owner_id into vehicle_owner from public.vehicles v where v.id = p_vehicle_id and v.archived_at is null for update;
  if not found or vehicle_owner <> actor then raise exception 'NOT_FOUND'; end if;

  select * into existing_row from public.vehicle_reminders where vehicle_id = p_vehicle_id;
  begin
    insert into public.vehicle_reminders as r (vehicle_id, owner_id, rego_expires_on, service_due_on, service_due_km, insurance_renews_on)
    values (
      p_vehicle_id, actor,
      case when p_payload ? 'rego_expires_on' then (p_payload->>'rego_expires_on')::date else existing_row.rego_expires_on end,
      case when p_payload ? 'service_due_on' then (p_payload->>'service_due_on')::date else existing_row.service_due_on end,
      case when p_payload ? 'service_due_km' then (p_payload->>'service_due_km')::integer else existing_row.service_due_km end,
      case when p_payload ? 'insurance_renews_on' then (p_payload->>'insurance_renews_on')::date else existing_row.insurance_renews_on end
    )
    on conflict (vehicle_id) do update set
      rego_expires_on = excluded.rego_expires_on, service_due_on = excluded.service_due_on,
      service_due_km = excluded.service_due_km, insurance_renews_on = excluded.insurance_renews_on,
      updated_at = clock_timestamp()
    returning * into next_row;
  exception when invalid_datetime_format or datetime_field_overflow or check_violation then
    raise exception 'VALIDATION_FAILED';
  end;

  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
  values (actor, 'garage.vehicle_reminders_updated', 'vehicle', p_vehicle_id::text,
    jsonb_build_object('fields', (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from jsonb_object_keys(p_payload) k)));

  return jsonb_build_object(
    'vehicle_id', next_row.vehicle_id, 'rego_expires_on', next_row.rego_expires_on, 'service_due_on', next_row.service_due_on,
    'service_due_km', next_row.service_due_km, 'insurance_renews_on', next_row.insurance_renews_on, 'updated_at', next_row.updated_at);
end $$;
revoke all on function public.garage_set_vehicle_reminders(uuid, jsonb) from public, anon;
grant execute on function public.garage_set_vehicle_reminders(uuid, jsonb) to authenticated;
