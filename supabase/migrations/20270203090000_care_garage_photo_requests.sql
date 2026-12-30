begin;

-- A booking for a Garage car goes through the same photo flow as every other booking, and is saved to the customer's
-- account (docs/ONE_BOOKING_FLOW.md). So account requests can now hold what only guest requests could: up to 36 photos,
-- the AI estimate and the AI's photo checks. Requests that are already saved don't change.
-- Replaces care_record_request_photos and care_observed_request_photo_count from 20270201090000 (only the limit differs).

alter table public.care_request_photo_sets drop constraint care_request_photo_sets_check,
  add constraint care_request_photo_sets_photo_count_check check (photo_count between 1 and 36);

create or replace function public.care_record_request_photos(
  p_request_id uuid,
  p_count integer,
  p_manifest_sha256 text,
  p_kind text default 'account'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  stored public.care_request_photo_sets;
  inserted boolean := false;
begin
  if p_request_id is null or p_count is null or p_count not between 1 and 36
    or p_manifest_sha256 is null or p_manifest_sha256 !~ '^[0-9a-f]{64}$'
    or p_kind is null or p_kind not in ('account', 'guest') then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
  end if;
  if p_kind = 'account' then
    perform 1 from public.care_requests where id = p_request_id for key share;
  else
    perform 1 from public.care_guest_requests where id = p_request_id for key share;
  end if;
  if not found then
    raise exception using errcode = 'P0001', message = 'NOT_FOUND';
  end if;
  insert into public.care_request_photo_sets(request_id, request_kind, photo_count, manifest_sha256, marker_state)
  values (p_request_id, p_kind, p_count, p_manifest_sha256, 'recorded')
  on conflict (request_id) do nothing
  returning * into stored;
  inserted := found;
  if not inserted then
    select * into stored from public.care_request_photo_sets where request_id = p_request_id for update;
    if stored.request_kind <> p_kind then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT';
    end if;
    if stored.marker_state = 'legacy_unknown' then
      -- The count of a legacy row is only what was observed in Storage; the caller's
      -- verified count replaces it. The hash comes from the identical set just presented.
      update public.care_request_photo_sets
      set marker_state = 'recorded', manifest_sha256 = p_manifest_sha256, photo_count = p_count
      where request_id = p_request_id;
      inserted := true; -- the upgrade creates the recorded set: the caller that did it keeps its quota slot
    elsif stored.photo_count <> p_count or stored.manifest_sha256 <> p_manifest_sha256 then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT';
    end if;
  end if;
  return jsonb_build_object('request_id', p_request_id, 'photo_count', p_count, 'replayed', not inserted);
end;
$$;

create or replace function public.care_observed_request_photo_count(p_request_id uuid, p_kind text)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  prefix text;
  has_manifest boolean;
  slots integer;
  leaves text[];
  visibility text;
begin
  if p_request_id is null or p_kind is null or p_kind not in ('account', 'guest') then
    return null;
  end if;
  -- 20261115110000: one ordered visibility decision (see care_photo_storage_visibility). Anything but
  -- 'readable' is still "unknown" (NULL), but no longer silent: a WARNING names the role and the reason.
  visibility := public.care_photo_storage_visibility();
  if visibility <> 'readable' then
    raise warning 'CARE_PHOTO_STORAGE_UNREADABLE: role % cannot read storage.objects (%); photo count unknown, no marker healed', current_user, visibility
      using hint = 'Grant USAGE on schema storage and SELECT on storage.objects to the owner of the care photo functions, and make sure row-level security does not hide rows from it (BYPASSRLS or an unconditional SELECT policy).';
    return null;
  end if;
  prefix := case p_kind when 'account' then 'care-requests/' else 'guest-requests/' end || p_request_id::text || '/';
  select coalesce(bool_or(leaf = 'manifest.json'), false),
    (count(*) filter (where leaf ~ '^photo-[0-9]+$'))::integer,
    array_agg(leaf order by leaf) filter (where leaf ~ '^photo-[0-9]+$')
  into has_manifest, slots, leaves
  from (
    select substr(o.name, length(prefix) + 1) as leaf
    from storage.objects o
    where o.bucket_id = 'private-media' and starts_with(o.name, prefix)
  ) observed;
  if has_manifest and slots between 1 and 36
    and leaves = array(select 'photo-' || n from generate_series(1, slots) n order by 'photo-' || n) then
    return slots;
  end if;
  return null;
end;
$$;

-- Both tables pointed at guest requests only. They now belong to either kind of request, and still go when it goes.
alter table public.care_request_estimates drop constraint care_request_estimates_request_id_fkey;
alter table public.care_request_photo_checks drop constraint care_request_photo_checks_request_id_fkey;

create function public.care_request_must_exist() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.care_guest_requests where id = new.request_id for key share;
  if not found then
    perform 1 from public.care_requests where id = new.request_id for key share;
    if not found then raise exception using errcode = '23503', message = 'NOT_FOUND'; end if;
  end if;
  return new;
end;
$$;
create function public.care_request_quoting_cleanup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.care_request_estimates where request_id = old.id;
  delete from public.care_request_photo_checks where request_id = old.id;
  return old;
end;
$$;
revoke all on function public.care_request_must_exist(), public.care_request_quoting_cleanup() from public, anon, authenticated, service_role;

create trigger care_request_estimates_request before insert on public.care_request_estimates
  for each row execute function public.care_request_must_exist();
create trigger care_request_photo_checks_request before insert on public.care_request_photo_checks
  for each row execute function public.care_request_must_exist();
create trigger care_guest_requests_quoting_cleanup after delete on public.care_guest_requests
  for each row execute function public.care_request_quoting_cleanup();
create trigger care_requests_quoting_cleanup after delete on public.care_requests
  for each row execute function public.care_request_quoting_cleanup();

commit;
