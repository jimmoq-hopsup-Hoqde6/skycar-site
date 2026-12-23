begin;

-- Preferred technician membership (docs/MEMBERSHIP.md): technicians ask, staff approve, the first six months are
-- free, and it then ends unless the technician agreed to the monthly price. Nothing here takes a payment.
--
-- Replaces care_experts.exclusive_member and its on/off switch. Technicians switched on by hand keep their
-- membership, and their six months start when this is applied.

create table public.care_memberships (
  expert_id uuid primary key references public.care_experts(id),
  status text not null check (status in ('requested','active','declined','ended')),
  requested_at timestamptz,
  -- Set the first time they join and never moved, so leaving and coming back does not restart the free months.
  joined_at timestamptz,
  free_until timestamptz,
  -- What the technician agreed to pay each month after free_until. Null: the membership stops at free_until.
  agreed_price_cents integer check (agreed_price_cents > 0),
  agreed_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  check ((joined_at is null) = (free_until is null) and free_until > joined_at),
  check ((agreed_price_cents is null) = (agreed_at is null)),
  check (status <> 'active' or joined_at is not null)
);
alter table public.care_memberships enable row level security;
revoke all on public.care_memberships from public, anon, authenticated, service_role;
grant select, insert, update on public.care_memberships to service_role;

create function public.care_membership_price_cents() returns integer
language sql immutable security invoker set search_path = '' as $$ select 9900 $$;

-- Six calendar months in Adelaide, so daylight saving does not move the time of day.
create function public.care_membership_free_until(p_joined timestamptz) returns timestamptz
language sql stable security invoker set search_path = '' as $$
  select ((p_joined at time zone 'Australia/Adelaide') + interval '6 months') at time zone 'Australia/Adelaide'
$$;

insert into public.care_memberships(expert_id, status, joined_at, free_until)
  select e.id, 'active', now(), public.care_membership_free_until(now()) from public.care_experts e where e.exclusive_member;
drop function public.care_set_exclusive_member(uuid, uuid, boolean);
alter table public.care_experts drop column exclusive_member;

-- none, requested, declined, free (inside the six months), continuing (after them, price agreed) or ended.
create function public.care_membership_state(m public.care_memberships) returns text
language sql stable security invoker set search_path = '' as $$
  select case
    when m.expert_id is null then 'none'
    when m.status = 'active' and clock_timestamp() < m.free_until then 'free'
    when m.status = 'active' and m.agreed_price_cents is not null then 'continuing'
    when m.status in ('requested','declined') then m.status
    when m.joined_at is null then 'none'
    else 'ended' end
$$;

-- Which of these technicians are members right now. Decides whose quotes the customer sees first.
create function public.care_active_members(p_experts uuid[]) returns setof uuid
language sql stable security invoker set search_path = '' as $$
  select m.expert_id from public.care_memberships m
  where m.expert_id = any(p_experts) and public.care_membership_state(m) in ('free','continuing')
$$;

-- What Skycar has brought a technician, from jobs that came in since p_since (all jobs when null). Won jobs are
-- confirmed, under way or done, and not refunded. Value is the technician's own price before GST.
create function public.care_technician_results(p_expert uuid, p_since timestamptz default null) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with won as (
    select q.technician_price_cents as price from public.care_journeys j
    join public.care_reviewed_quotes q on q.id = j.selected_quote_id
    where j.expert_id = p_expert and j.state in ('scheduled','in_progress','completed')
      and (p_since is null or j.created_at >= p_since)
      and not exists (select 1 from public.care_payment_summary(j.id) p where p.status in ('refunding','refunded'))
  )
  select jsonb_build_object(
    'jobs_sent', (select count(*) from public.care_technician_invitations i join public.care_journeys j on j.id = i.journey_id
      where i.expert_id = p_expert and (p_since is null or j.created_at >= p_since)),
    'jobs_quoted', (select count(distinct q.journey_id) from public.care_reviewed_quotes q join public.care_journeys j on j.id = q.journey_id
      where q.expert_id = p_expert and (p_since is null or j.created_at >= p_since)),
    'jobs_won', (select count(*) from won),
    'value_cents', (select coalesce(sum(price), 0) from won))
$$;

create function public.care_membership_view(p_expert uuid) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare m public.care_memberships;
begin
  select * into m from public.care_memberships where expert_id = p_expert;
  return jsonb_build_object(
    'state', public.care_membership_state(m),
    'requested_at', m.requested_at, 'joined_at', m.joined_at, 'free_until', m.free_until,
    'agreed_price_cents', m.agreed_price_cents,
    'price_cents', public.care_membership_price_cents(),
    'results', public.care_technician_results(p_expert),
    'member_results', case when m.joined_at is not null then public.care_technician_results(p_expert, m.joined_at) end);
end $$;

-- A technician reads (p_action null) or changes their own membership.
--   ask       request to join while free months remain or have not started
--   ask_paid  request to come back after the free months, agreeing to the monthly price
--   keep      agree to the monthly price after the free months
--   stop      let it end when the free months end
--   leave     end it, or withdraw the request, now
-- An action that no longer fits what is saved is refused, so an old page cannot agree to a price by mistake.
create function public.care_technician_membership(p_actor uuid, p_action text default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare expert uuid; m public.care_memberships; state text; used boolean;
begin
  if current_user <> 'service_role' or p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  select e.id into expert from public.care_experts e join public.care_technician_accounts a on a.expert_id = e.id
    where a.user_id = p_actor and a.active and e.active;
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_action is null then return public.care_membership_view(expert); end if;
  if p_action not in ('ask','ask_paid','keep','stop','leave') then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;

  -- The technician's row is locked first, so a first request cannot race a staff decision.
  perform 1 from public.care_experts where id = expert for no key update;
  select * into m from public.care_memberships where expert_id = expert;
  state := public.care_membership_state(m);
  used := coalesce(m.free_until <= clock_timestamp(), false);
  if not (case p_action
    when 'ask' then state in ('none','declined','ended') and not used
    when 'ask_paid' then state in ('declined','ended') and used
    when 'keep' then state = 'free' and m.agreed_price_cents is null
    when 'stop' then state = 'free' and m.agreed_price_cents is not null
    else state in ('requested','free','continuing') end) then
    raise exception using errcode = 'P0001', message = 'MEMBERSHIP_CHANGED';
  end if;

  if p_action in ('ask','ask_paid') then
    insert into public.care_memberships(expert_id, status, requested_at) values (expert, 'requested', clock_timestamp())
      on conflict (expert_id) do update set status = 'requested', requested_at = excluded.requested_at;
  end if;
  update public.care_memberships set
    status = case when p_action = 'leave' then 'ended' else status end,
    agreed_price_cents = case when p_action in ('keep','ask_paid') then public.care_membership_price_cents() end,
    agreed_at = case when p_action in ('keep','ask_paid') then clock_timestamp() end,
    updated_at = clock_timestamp()
    where expert_id = expert;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.membership_' || p_action, 'care_expert', expert::text, jsonb_build_object('was', state));
  return public.care_membership_view(expert);
end $$;

create function public.care_list_memberships(p_actor uuid) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
begin
  if current_user <> 'service_role' or p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('expert_id', e.id, 'business_name', e.business_name) || public.care_membership_view(e.id)
    order by e.business_name, e.id), '[]') from public.care_experts e where e.active);
end $$;

-- Staff approve or decline a request, give a membership without one, or end it.
create function public.care_decide_membership(p_actor uuid, p_expert uuid, p_decision text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare m public.care_memberships; state text; joined timestamptz := clock_timestamp();
begin
  if current_user <> 'service_role' or p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  if p_expert is null or p_decision is null or p_decision not in ('approve','decline','give','end') then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;
  perform 1 from public.care_experts where id = p_expert and active for no key update;
  if not found then raise exception using errcode = 'P0001', message = 'NOT_FOUND'; end if;
  select * into m from public.care_memberships where expert_id = p_expert;
  state := public.care_membership_state(m);
  -- Giving a membership never agrees to a price for the technician, so it needs free months to be left.
  if not (case p_decision
    when 'give' then state in ('none','declined','ended') and coalesce(m.free_until > clock_timestamp(), true)
    when 'end' then state in ('free','continuing')
    else state = 'requested' end) then
    raise exception using errcode = 'P0001', message = 'MEMBERSHIP_CHANGED';
  end if;

  if p_decision in ('approve','give') then
    insert into public.care_memberships(expert_id, status, joined_at, free_until)
      values (p_expert, 'active', joined, public.care_membership_free_until(joined))
      on conflict (expert_id) do update set status = 'active',
        joined_at = coalesce(care_memberships.joined_at, excluded.joined_at),
        free_until = coalesce(care_memberships.free_until, excluded.free_until), updated_at = joined;
  else
    update public.care_memberships set status = case p_decision when 'end' then 'ended' else 'declined' end,
      agreed_price_cents = null, agreed_at = null, updated_at = joined where expert_id = p_expert;
  end if;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.membership_' || p_decision, 'care_expert', p_expert::text, jsonb_build_object('was', state));
  return jsonb_build_object('expert_id', p_expert) || public.care_membership_view(p_expert);
end $$;

revoke all on function public.care_membership_price_cents(), public.care_membership_free_until(timestamptz),
  public.care_membership_state(public.care_memberships), public.care_active_members(uuid[]),
  public.care_technician_results(uuid, timestamptz), public.care_membership_view(uuid),
  public.care_technician_membership(uuid, text), public.care_list_memberships(uuid), public.care_decide_membership(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.care_membership_price_cents(), public.care_membership_free_until(timestamptz),
  public.care_membership_state(public.care_memberships), public.care_active_members(uuid[]),
  public.care_technician_results(uuid, timestamptz), public.care_membership_view(uuid),
  public.care_technician_membership(uuid, text), public.care_list_memberships(uuid), public.care_decide_membership(uuid, uuid, text)
  to service_role;
commit;
