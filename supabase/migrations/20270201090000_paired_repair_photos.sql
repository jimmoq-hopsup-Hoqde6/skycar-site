begin;
alter table public.care_request_photo_sets drop constraint care_request_photo_sets_photo_count_check,
  add check (photo_count between 1 and (case when request_kind = 'guest' then 36 else 3 end));
alter table public.care_request_photo_checks drop constraint care_request_photo_checks_slot_check,
  add check (slot between 1 and 36);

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
  if p_request_id is null or p_count is null or p_count not between 1 and (case when p_kind = 'guest' then 36 else 3 end)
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
  if has_manifest and slots between 1 and (case when p_kind = 'guest' then 36 else 3 end)
    and leaves = array(select 'photo-' || n from generate_series(1, slots) n order by 'photo-' || n) then
    return slots;
  end if;
  return null;
end;
$$;
commit;
