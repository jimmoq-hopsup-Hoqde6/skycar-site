begin;

-- The rules a technician agrees to (Marcel, 1 January 2027, D-064): which version, when, and the exact words they saw.
-- Nobody loses jobs for not having agreed yet. This script only adds: no existing function, trigger, table or check is changed.
create table public.care_technician_rule_agreements (
  user_id uuid not null references auth.users(id) on delete restrict,
  version text not null check (version ~ '^\d{4}-\d{2}-\d{2}$'),
  wording text not null check (length(wording) between 100 and 10000),
  agreed_at timestamptz not null default clock_timestamp(),
  primary key (user_id, version)
);
alter table public.care_technician_rule_agreements enable row level security;
revoke all on public.care_technician_rule_agreements from public, anon, authenticated, service_role;

-- Saves the agreement once: agreeing to the same version again keeps the first date. Applicants agree before they are technicians,
-- so any signed-in person who isn't Skycar staff can.
create function public.care_technician_rules_agree(p_actor uuid, p_version text, p_wording text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_actor is null or not exists (select 1 from auth.users where id = p_actor)
    or exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  insert into public.care_technician_rule_agreements(user_id, version, wording) values (p_actor, p_version, p_wording) on conflict do nothing;
  if found then
    insert into public.audit_events(actor_user_id, action, resource_type, resource_id, metadata)
      values (p_actor, 'care.technician_rules_agreed', 'user', p_actor::text, jsonb_build_object('version', p_version));
  end if;
  return (select jsonb_build_object('agreed_at', agreed_at) from public.care_technician_rule_agreements where user_id = p_actor and version = p_version);
end $$;

-- Whether a working technician has agreed to this version.
create function public.care_technician_rules_own(p_actor uuid, p_version text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.care_technician_accounts a where a.user_id = p_actor and a.active
      and exists (select 1 from public.user_roles where user_id = p_actor and role = 'technician')) then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  return jsonb_build_object('agreed_at',
    (select agreed_at from public.care_technician_rule_agreements where user_id = p_actor and version = p_version));
end $$;

-- For Skycar staff: every working technician, those who haven't agreed first.
create function public.care_technician_rules_list(p_actor uuid, p_version text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('expert_id', e.id, 'business_name', e.business_name, 'agreed_at', r.agreed_at)
    order by r.agreed_at is not null, e.business_name, e.id), '[]'::jsonb)
    from public.care_experts e join public.care_technician_accounts a on a.expert_id = e.id and a.active
    left join public.care_technician_rule_agreements r on r.user_id = a.user_id and r.version = p_version where e.active);
end $$;

revoke all on function public.care_technician_rules_agree(uuid, text, text), public.care_technician_rules_own(uuid, text),
  public.care_technician_rules_list(uuid, text) from public, anon, authenticated;
grant execute on function public.care_technician_rules_agree(uuid, text, text), public.care_technician_rules_own(uuid, text),
  public.care_technician_rules_list(uuid, text) to service_role;
commit;
