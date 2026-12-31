begin;

-- After a 6-month trial, a technician needs the paid membership to be sent new jobs (Marcel, 31 December 2026, D-044,
-- docs/MEMBERSHIP.md). OFF until care_membership_rule.required_from is set, because payments aren't built yet.
--
-- care_memberships held the technicians whose quotes were shown first. That advantage is gone (D-044) and the app no longer
-- reads it, except that free months promised there still count. Its functions stay until the previous version is retired.
-- Replaces care_expert_can_be_asked(): the same photo and job checks, plus this rule. care_expert_fits_job() is untouched.

create table public.care_membership_rule (
  only_row boolean primary key default true check (only_row),
  -- Null: off, and everyone is sent jobs. Set to now() to switch it on.
  required_from timestamptz
);
insert into public.care_membership_rule default values;

-- Technicians who agreed to pay each month, and the price they agreed to. Stopping removes the row; audit_events keeps the history.
create table public.care_job_memberships (
  expert_id uuid primary key references public.care_experts(id),
  price_cents integer not null check (price_cents > 0),
  agreed_at timestamptz not null default clock_timestamp()
);
alter table public.care_membership_rule enable row level security;
alter table public.care_job_memberships enable row level security;
revoke all on public.care_membership_rule, public.care_job_memberships from public, anon, authenticated, service_role;

-- Six months from the day the technician was approved. Never earlier than free months already promised, and never less
-- than 30 days after the rule is switched on, so nobody loses jobs without a warning.
create function public.care_job_trial_until(p_expert uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select greatest(public.care_membership_free_until(a.created_at), m.free_until, r.required_from + interval '30 days')
  from public.care_technician_accounts a cross join public.care_membership_rule r
  left join public.care_memberships m on m.expert_id = a.expert_id
  where a.expert_id = p_expert
$$;

-- Jobs already sent, quoted or booked don't look at this, so they carry on and are paid as usual.
create function public.care_expert_may_get_jobs(p_expert uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.care_membership_rule where required_from is null)
    or exists (select 1 from public.care_job_memberships where expert_id = p_expert)
    or coalesce(public.care_job_trial_until(p_expert) > now(), false)
$$;

create or replace function public.care_expert_can_be_asked(p_expert uuid, p_service text, p_postcode text, p_customer uuid, p_needs text[]) returns boolean
language sql stable security invoker set search_path = '' as $$
  select public.care_expert_has_photo(p_expert) and public.care_expert_may_get_jobs(p_expert)
    and public.care_expert_fits_job(p_expert, p_service, p_postcode, p_customer, p_needs);
$$;

-- Staff can't send a job by hand to someone whose trial is over either. Someone already asked can be asked again.
create function public.care_invitation_needs_membership() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not public.care_expert_may_get_jobs(new.expert_id)
    and not exists (select 1 from public.care_technician_invitations where journey_id = new.journey_id and expert_id = new.expert_id) then
    raise exception using errcode = 'P0001', message = 'MEMBERSHIP_REQUIRED';
  end if;
  return new;
end $$;
create trigger care_invitation_needs_membership before insert on public.care_technician_invitations
  for each row when (new.active) execute function public.care_invitation_needs_membership();

-- trial: inside the trial. staying: inside it, and agreed to pay after it. member: after it, agreed. finished: after it, not agreed.
create function public.care_job_membership_view(p_expert uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'required', r.required_from is not null,
    'state', case when t.until > now() then case when j.expert_id is null then 'trial' else 'staying' end
      else case when j.expert_id is null then 'finished' else 'member' end end,
    'started_at', a.created_at, 'trial_until', t.until,
    'price_cents', coalesce(j.price_cents, public.care_membership_price_cents()),
    'results', public.care_technician_results(p_expert))
  from public.care_technician_accounts a cross join public.care_membership_rule r
  cross join lateral (select public.care_job_trial_until(a.expert_id) as until) t
  left join public.care_job_memberships j on j.expert_id = a.expert_id
  where a.expert_id = p_expert
$$;

-- A technician reads (p_action null) or changes their own membership. stay: agree to the monthly price. stop: end that.
create function public.care_job_membership(p_actor uuid, p_action text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare expert uuid; agreed boolean;
begin
  select e.id into expert from public.care_experts e join public.care_technician_accounts a on a.expert_id = e.id
    where a.user_id = p_actor and a.active and e.active
      and exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician');
  if not found then raise exception using errcode = 'P0001', message = 'FORBIDDEN'; end if;
  if p_action is null then return public.care_job_membership_view(expert); end if;
  if p_action not in ('stay','stop') then raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED'; end if;

  perform 1 from public.care_experts where id = expert for no key update;
  agreed := exists (select 1 from public.care_job_memberships where expert_id = expert);
  -- Nobody can agree to pay before the rule is on. An action that no longer fits what is saved is refused.
  if agreed <> (p_action = 'stop') or (p_action = 'stay' and exists (select 1 from public.care_membership_rule where required_from is null)) then
    raise exception using errcode = 'P0001', message = 'MEMBERSHIP_CHANGED';
  end if;
  if p_action = 'stay' then
    insert into public.care_job_memberships(expert_id, price_cents) values (expert, public.care_membership_price_cents());
  else
    delete from public.care_job_memberships where expert_id = expert;
  end if;
  insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
    values (p_actor, 'care.job_membership_' || p_action, 'care_expert', expert::text, jsonb_build_object('price_cents', public.care_membership_price_cents()));
  return public.care_job_membership_view(expert);
end $$;

create function public.care_job_membership_list(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('expert_id', e.id, 'business_name', e.business_name) || public.care_job_membership_view(e.id)
    order by public.care_job_trial_until(e.id), e.id), '[]'::jsonb)
    from public.care_experts e join public.care_technician_accounts a on a.expert_id = e.id and a.active where e.active);
end $$;

revoke all on function public.care_invitation_needs_membership() from public, anon, authenticated, service_role;
revoke all on function public.care_job_trial_until(uuid), public.care_expert_may_get_jobs(uuid), public.care_job_membership_view(uuid),
  public.care_job_membership(uuid, text), public.care_job_membership_list(uuid) from public, anon, authenticated;
grant execute on function public.care_job_trial_until(uuid), public.care_expert_may_get_jobs(uuid), public.care_job_membership_view(uuid),
  public.care_job_membership(uuid, text), public.care_job_membership_list(uuid) to service_role;
commit;
