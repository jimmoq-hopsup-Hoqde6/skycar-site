begin;

-- The held charge and its transfer are separate ledgers. Checkout replays continue to
-- recognise the original payment after release and can never open a second checkout.
create table public.care_payout_profiles (
  expert_id uuid primary key references public.care_experts,
  destination text not null unique check (destination ~ '^acct_[A-Za-z0-9]{1,100}$'),
  gst_registered boolean not null,
  verified_by uuid not null references auth.users,
  verified_at timestamptz not null default now()
);
create table public.care_payment_releases (
  payment_id uuid primary key references public.care_payments,
  expert_id uuid not null references public.care_experts,
  destination text not null,
  source_charge text not null unique check (source_charge ~ '^ch_[A-Za-z0-9]{1,250}$'),
  technician_cents integer not null check (technician_cents > 0),
  requested_by uuid not null references auth.users,
  requested_at timestamptz not null default clock_timestamp(),
  transfer_id text unique check (transfer_id ~ '^tr_[A-Za-z0-9]{1,250}$'),
  released_at timestamptz,
  check ((transfer_id is null) = (released_at is null))
);
create table public.care_job_issues (
  id uuid primary key default gen_random_uuid(),
  journey_id uuid not null references public.care_journeys,
  reason text not null check (length(btrim(reason)) between 1 and 2000),
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);
create index care_open_job_issues on public.care_job_issues(journey_id) where closed_at is null;
alter table public.care_payout_profiles enable row level security;
alter table public.care_payment_releases enable row level security;
alter table public.care_job_issues enable row level security;
revoke all on public.care_payout_profiles, public.care_payment_releases, public.care_job_issues from public,anon,authenticated,service_role;

-- Every issue opening takes the same booking lock as the transfer decision, including
-- future ticket writers. Issues reported after a transfer was authorised remain recordable.
create function public.care_lock_issue_booking() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' and old.journey_id<>new.journey_id then raise exception 'INVALID_TRANSITION'; end if;
  perform 1 from public.care_journeys where id=new.journey_id for update;
  return new;
end $$;
create trigger care_job_issue_lock before insert or update on public.care_job_issues
  for each row execute function public.care_lock_issue_booking();

create function public.care_work_confirmed(p_journey uuid, p_expert uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.audit_events a where a.resource_type='care_journey'
    and a.resource_id=p_journey::text and a.action in ('care.technician_complete','care.technician_confirm_work')
    and a.metadata->>'expert_id'=p_expert::text and a.actor_user_id is not null
    and not exists(select 1 from public.care_requests c where c.id=p_journey and c.customer_id=a.actor_user_id)
    and not exists(select 1 from public.care_journey_events e where e.journey_id=p_journey
      and e.type='work_started' and e.occurred_at>a.created_at))
$$;
create index care_work_confirmation on public.audit_events(resource_id) where resource_type='care_journey'
  and action in ('care.technician_complete','care.technician_confirm_work');

-- Also allows the assigned technician to sign work that operations recorded as complete.
create function public.care_confirm_expert_work(p_actor uuid, p_journey uuid) returns void
language plpgsql security definer set search_path='' as $$
declare j public.care_journeys;
begin
  select * into strict j from public.care_journeys where id=p_journey for update;
  if not exists(select 1 from public.care_technician_accounts a join public.user_roles r on r.user_id=a.user_id
    join public.care_experts e on e.id=a.expert_id where a.active and e.active and r.role='technician'
    and a.user_id=p_actor and a.expert_id=j.expert_id) then raise exception 'FORBIDDEN'; end if;
  if exists(select 1 from public.care_requests where id=j.id and customer_id=p_actor) then raise exception 'FORBIDDEN'; end if;
  if j.state<>'completed' then raise exception 'INVALID_TRANSITION'; end if;
  if not public.care_work_confirmed(j.id,j.expert_id) then
    insert into public.audit_events(actor_user_id,action,resource_type,resource_id,metadata)
    values(p_actor,'care.technician_confirm_work','care_journey',j.id::text,jsonb_build_object('expert_id',j.expert_id));
  end if;
end $$;

create function public.care_release_snapshot(p_journey uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'payment_id',p.id,'expert_id',j.expert_id,'expert_name',q.expert_name,'gross',p.amount_cents,
    'intent',p.stripe_payment_intent_id,'test_mode',left(p.stripe_checkout_session_id,8)='cs_test_',
    'base',q.technician_price_cents,'gst',f.gst_registered,'destination',f.destination,
    'issues',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'reason',i.reason) order by i.opened_at) from public.care_job_issues i where i.journey_id=j.id and i.closed_at is null),'[]'::jsonb),
    'released',r.transfer_id,'requested_at',r.requested_at,'source_charge',r.source_charge,
    'reserved_cents',r.technician_cents,'blocked',case
      when j.completion_review_state='issue_reported' or j.completion_issue_details is not null
        or exists(select 1 from public.care_job_issues i where i.journey_id=j.id and i.closed_at is null) then 'open_issue'
      when j.state<>'completed' or not public.care_work_confirmed(j.id,j.expert_id) then 'technician'
      when j.completion_review_state is distinct from 'confirmed' then 'customer'
      when p.status<>'held' or p.quote_id<>j.selected_quote_id or q.expert_id<>j.expert_id
        or q.status<>'selected' or p.amount_cents<>q.total_price_cents or q.technician_price_cents is null then 'payment'
      when f.destination is null then 'setup'
      when not exists(select 1 from public.care_technician_accounts a where a.expert_id=j.expert_id and a.active) then 'setup'
      else null end)
  from public.care_journeys j join public.care_payments p on p.journey_id=j.id
  join public.care_reviewed_quotes q on q.id=p.quote_id
  left join public.care_payout_profiles f on f.expert_id=j.expert_id
  left join public.care_payment_releases r on r.payment_id=p.id where j.id=p_journey
$$;

create function public.care_release_admin(p_actor uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.user_roles where user_id=p_actor and role='admin' for share;
  if not found then raise exception 'FORBIDDEN'; end if;
end $$;

-- Profile is immutable through this command. Reassignment requires independent reconciliation.
create function public.care_set_payout_profile(p_actor uuid,p_expert uuid,p_destination text,p_gst boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform public.care_release_admin(p_actor);
  insert into public.care_payout_profiles(expert_id,destination,gst_registered,verified_by)
    values(p_expert,p_destination,p_gst,p_actor) on conflict(expert_id) do nothing;
  if found then
    insert into public.audit_events(actor_user_id,action,resource_type,resource_id,metadata)
    values(p_actor,'care.payout_profile_verified','care_expert',p_expert::text,jsonb_build_object('destination',p_destination,'gst_registered',p_gst));
  elsif not exists(select 1 from public.care_payout_profiles where expert_id=p_expert and destination=p_destination and gst_registered=p_gst) then
    raise exception 'INVALID_TRANSITION';
  end if;
end $$;

create function public.care_prepare_release(p_actor uuid,p_journey uuid,p_expected jsonb,p_charge text,p_cents integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s jsonb;
begin
  perform public.care_release_admin(p_actor);
  perform 1 from public.care_journeys where id=p_journey for update;
  perform 1 from public.care_payments where journey_id=p_journey for update;
  s:=public.care_release_snapshot(p_journey);
  if s is null or s->'test_mode' is distinct from 'true'::jsonb then raise exception 'RELEASE_BLOCKED'; end if;
  if (s->>'payment_id',s->>'expert_id',s->>'destination',s->>'base',s->>'gst',s->>'intent')
    is distinct from (p_expected->>'payment_id',p_expected->>'expert_id',p_expected->>'destination',p_expected->>'base',p_expected->>'gst',p_expected->>'intent')
    then raise exception 'INVALID_TRANSITION'; end if;
  if s->>'requested_at' is not null then
    if s->>'source_charge' is distinct from p_charge or (s->>'reserved_cents')::int is distinct from p_cents then raise exception 'INVALID_TRANSITION'; end if;
    return s;
  end if;
  if s->>'blocked' is not null or p_cents is null or p_cents not between 1 and (s->>'gross')::int then raise exception 'RELEASE_BLOCKED'; end if;
  insert into public.care_payment_releases(payment_id,expert_id,destination,source_charge,technician_cents,requested_by)
    values((s->>'payment_id')::uuid,(s->>'expert_id')::uuid,s->>'destination',p_charge,p_cents,p_actor);
  insert into public.audit_events(actor_user_id,action,resource_type,resource_id,metadata)
    values(p_actor,'care.payment_release_requested','care_journey',p_journey::text,
      jsonb_build_object('payment_id',s->>'payment_id','destination',s->>'destination','amount_cents',p_cents,'charge',p_charge));
  return public.care_release_snapshot(p_journey);
end $$;

create function public.care_finish_release(p_actor uuid,p_journey uuid,p_payment uuid,p_transfer text) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform public.care_release_admin(p_actor);
  update public.care_payment_releases r set transfer_id=p_transfer,released_at=clock_timestamp()
    from public.care_payments p where p.id=r.payment_id and p.id=p_payment and p.journey_id=p_journey and r.transfer_id is null;
  if found then
    insert into public.audit_events(actor_user_id,action,resource_type,resource_id,metadata)
      values(p_actor,'care.payment_released','care_journey',p_journey::text,jsonb_build_object('payment_id',p_payment,'transfer_id',p_transfer));
  elsif not exists(select 1 from public.care_payment_releases r join public.care_payments p on p.id=r.payment_id
    where p.journey_id=p_journey and r.payment_id=p_payment and r.transfer_id=p_transfer) then raise exception 'INVALID_TRANSITION';
  end if;
end $$;

create or replace function public.care_payment_summary(p_journey uuid)
returns table(status text,amount_cents integer,currency text,held_at timestamptz)
language sql stable security definer set search_path='' as $$
  select case when r.transfer_id is not null then 'released' when r.payment_id is not null then 'releasing' else p.status end,
    p.amount_cents,p.currency,p.held_at from public.care_payments p left join public.care_payment_releases r on r.payment_id=p.id
    where p.journey_id=p_journey
$$;

revoke all on function public.care_lock_issue_booking(), public.care_release_admin(uuid), public.care_work_confirmed(uuid,uuid),
  public.care_confirm_expert_work(uuid,uuid), public.care_release_snapshot(uuid), public.care_set_payout_profile(uuid,uuid,text,boolean),
  public.care_prepare_release(uuid,uuid,jsonb,text,integer), public.care_finish_release(uuid,uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.care_work_confirmed(uuid,uuid),public.care_confirm_expert_work(uuid,uuid),public.care_release_snapshot(uuid),
  public.care_set_payout_profile(uuid,uuid,text,boolean),public.care_prepare_release(uuid,uuid,jsonb,text,integer),public.care_finish_release(uuid,uuid,uuid,text)
  to service_role;

create function public.care_operator_job_issue(p_actor uuid,p_journey uuid,p_open boolean,p_reason text,p_issue uuid)
returns void language plpgsql security definer set search_path='' as $$
declare ticket uuid;
begin
  perform public.care_release_admin(p_actor);
  perform 1 from public.care_journeys where id=p_journey for update;
  if not found or p_reason is null or length(btrim(p_reason)) not between 1 and 2000 then raise exception 'VALIDATION_FAILED'; end if;
  if p_open and p_issue is not null then
    insert into public.care_job_issues(id,journey_id,reason) values(p_issue,p_journey,btrim(p_reason))
      on conflict(id) do nothing returning id into ticket;
    if ticket is null then
      if not exists(select 1 from public.care_job_issues where id=p_issue and journey_id=p_journey and reason=btrim(p_reason)) then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
      return;
    end if;
  elsif not p_open and p_issue is not null then
    update public.care_job_issues set closed_at=clock_timestamp() where id=p_issue and journey_id=p_journey and closed_at is null returning id into ticket;
    if not found then raise exception 'INVALID_TRANSITION'; end if;
  else raise exception 'VALIDATION_FAILED'; end if;
  insert into public.audit_events(actor_user_id,action,resource_type,resource_id,metadata)
    values(p_actor,case when p_open then 'care.job_issue_opened' else 'care.job_issue_resolved' end,'care_journey',p_journey::text,jsonb_build_object('issue',ticket,'reason',btrim(p_reason)));
end $$;
revoke all on function public.care_operator_job_issue(uuid,uuid,boolean,text,uuid) from public,anon,authenticated;
grant execute on function public.care_operator_job_issue(uuid,uuid,boolean,text,uuid) to service_role;
commit;
