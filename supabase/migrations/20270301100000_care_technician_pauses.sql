begin;

-- Skycar staff pause a technician, and can undo it (D-066). Only a person does this, never the app.
-- Paused means no new jobs: none are sent, prices not chosen yet are taken back, and other technicians are asked instead. Jobs the customer
-- already booked stay, and staff see each of them.
--
-- Changed in place: care_expert_can_be_asked() gets one more condition. Everything else here is new.
create table public.care_technician_pauses (
  id uuid primary key default gen_random_uuid(),
  expert_id uuid not null references public.care_experts(id) on delete restrict,
  reason text not null check (length(reason) between 3 and 1000),
  paused_at timestamptz not null default clock_timestamp(),
  paused_by uuid not null references auth.users(id) on delete restrict,
  ended_at timestamptz,
  ended_by uuid references auth.users(id) on delete restrict,
  -- Requests taken away by the pause, given back when it is undone.
  requests uuid[] not null default '{}',
  check ((ended_at is null) = (ended_by is null))
);
create unique index care_technician_pauses_open_idx on public.care_technician_pauses(expert_id) where ended_at is null;
create index care_technician_pauses_expert_idx on public.care_technician_pauses(expert_id, paused_at);
alter table public.care_technician_pauses enable row level security;
revoke all on public.care_technician_pauses from public, anon, authenticated, service_role;

create function public.care_expert_is_paused(p_expert uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.care_technician_pauses where expert_id = p_expert and ended_at is null)
$$;

do $patch$
declare
  definition text := pg_get_functiondef('public.care_expert_can_be_asked(uuid,text,text,uuid,text[])'::regprocedure);
  old_condition constant text := 'public.care_expert_has_photo(p_expert)';
begin
  if (length(definition) - length(replace(definition, old_condition, ''))) <> length(old_condition) then raise exception 'care_expert_can_be_asked has changed'; end if;
  execute replace(definition, old_condition, 'not public.care_expert_is_paused(p_expert) and ' || old_condition);
end $patch$;

-- Staff can't send a paused technician a job by hand either.
create function public.care_invitation_needs_unpaused() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.care_expert_is_paused(new.expert_id) then raise exception using errcode = 'P0001', message = 'TECHNICIAN_PAUSED'; end if;
  return new;
end $$;
create trigger care_invitation_needs_unpaused before insert or update of active on public.care_technician_invitations
  for each row when (new.active) execute function public.care_invitation_needs_unpaused();

-- No new price from them, and none that staff wrote for them can be chosen.
create function public.care_quote_needs_unpaused() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.care_expert_is_paused(new.expert_id) then raise exception using errcode = 'P0001', message = 'EXPERT_UNAVAILABLE'; end if;
  return new;
end $$;
create trigger care_quote_needs_unpaused before insert on public.care_reviewed_quotes
  for each row execute function public.care_quote_needs_unpaused();
create trigger care_choice_needs_unpaused before update of status on public.care_reviewed_quotes
  for each row when (new.status = 'selected' and old.status <> 'selected') execute function public.care_quote_needs_unpaused();

-- For staff: every working technician, paused ones first, with the jobs customers have booked with them.
create function public.care_technician_pause_list(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('expert_id', e.id, 'business_name', e.business_name,
      'paused', (select jsonb_build_object('at', p.paused_at, 'by', u.email, 'reason', p.reason)
        from public.care_technician_pauses p join auth.users u on u.id = p.paused_by where p.expert_id = e.id and p.ended_at is null),
      'before', (select coalesce(jsonb_agg(jsonb_build_object('at', p.paused_at, 'by', u.email, 'reason', p.reason, 'ended_at', p.ended_at, 'ended_by', x.email) order by p.paused_at desc), '[]'::jsonb)
        from (select * from public.care_technician_pauses where expert_id = e.id and ended_at is not null order by paused_at desc limit 5) p
        join auth.users u on u.id = p.paused_by join auth.users x on x.id = p.ended_by),
      'jobs', (select coalesce(jsonb_agg(jsonb_build_object('request_id', j.id, 'customer', j.customer_details ->> 'name', 'starts_at', j.starts_at, 'state', j.state)
          order by j.starts_at nulls last, j.id), '[]'::jsonb)
        from public.care_journeys j where j.expert_id = e.id and (j.state in ('booking_requested', 'scheduled', 'in_progress', 'cancellation_requested')
          -- Finished, but the customer reported a problem that this technician is to put right.
          or exists (select 1 from public.care_work_problems w where w.journey_id = j.id and w.status not in ('closed', 'support')))))
      order by not public.care_expert_is_paused(e.id), e.business_name, e.id), '[]'::jsonb)
    from public.care_experts e where e.active and exists (select 1 from public.care_technician_accounts a where a.expert_id = e.id and a.active));
end $$;

-- Pausing twice, or undoing twice, changes nothing.
create function public.care_technician_pause_set(p_actor uuid, p_expert uuid, p_paused boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare taken uuid[]; pause_id uuid;
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_paused is null or p_paused <> (p_reason is not null) or length(btrim(p_reason)) not between 3 and 1000 then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  -- Jobs before the expert, like every booking command: a customer who is choosing right now either finishes first, and then it is a
  -- booked job, or finds the price gone.
  perform 1 from public.care_journeys j where j.expert_id is null and j.state in ('review', 'quotes_ready')
    and exists (select 1 from public.care_technician_invitations i where i.journey_id = j.id and i.expert_id = p_expert)
    order by j.id for update;
  perform 1 from public.care_experts where id = p_expert and active for no key update;
  if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  if p_paused and not public.care_expert_is_paused(p_expert) then
    insert into public.care_technician_pauses(expert_id, reason, paused_by) values (p_expert, btrim(p_reason), p_actor) returning id into pause_id;
    -- Takes back their open prices and asks someone else (care_technician_invitation_withdraw, care_requeue_job_dispatch).
    with gone as (update public.care_technician_invitations i set active = false, updated_at = clock_timestamp() from public.care_journeys j
      where j.id = i.journey_id and i.expert_id = p_expert and i.active and j.expert_id is null and j.state in ('review', 'quotes_ready') returning i.journey_id)
      select coalesce(array_agg(journey_id), '{}') into taken from gone;
    update public.care_technician_pauses set requests = taken where id = pause_id;
  elsif not p_paused then
    update public.care_technician_pauses set ended_at = clock_timestamp(), ended_by = p_actor where expert_id = p_expert and ended_at is null
      returning id, requests into pause_id, taken;
    -- Requests that are still open come back. They send their price again.
    update public.care_technician_invitations i set active = true, updated_at = clock_timestamp() from public.care_journeys j
      where j.id = i.journey_id and i.expert_id = p_expert and not i.active and i.journey_id = any(taken) and j.expert_id is null and j.state in ('review', 'quotes_ready');
  end if;
  if pause_id is not null then
    insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
      values (p_actor, case when p_paused then 'care.technician_paused' else 'care.technician_unpaused' end, 'care_expert', p_expert::text, jsonb_build_object('pause_id', pause_id));
  end if;
  return public.care_technician_pause_list(p_actor);
end $$;

-- The technician sees that they are paused, never why or by whom.
create function public.care_technician_pause_own(p_actor uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('paused', exists (select 1 from public.care_technician_accounts a where a.user_id = p_actor and a.active and public.care_expert_is_paused(a.expert_id)))
$$;

revoke all on function public.care_invitation_needs_unpaused(), public.care_quote_needs_unpaused() from public, anon, authenticated, service_role;
revoke all on function public.care_expert_is_paused(uuid), public.care_technician_pause_list(uuid), public.care_technician_pause_set(uuid, uuid, boolean, text),
  public.care_technician_pause_own(uuid) from public, anon, authenticated;
grant execute on function public.care_expert_is_paused(uuid), public.care_technician_pause_list(uuid), public.care_technician_pause_set(uuid, uuid, boolean, text),
  public.care_technician_pause_own(uuid) to service_role;
commit;
