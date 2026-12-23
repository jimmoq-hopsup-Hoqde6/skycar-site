begin;

-- After the job (Marcel, 23 December 2026, D-017): every service has a 7-day satisfaction guarantee, and scratch and
-- dent repairs also have a 2-year workmanship warranty. Until now a customer could not report a problem once they had
-- confirmed the work. Both promises use the fix visits from 20261225110000.

-- When each promise ends, or null when it doesn't apply. The guarantee restarts when a fix is finished.
create function public.care_aftercare(p_journey uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'guarantee_until', max(e.occurred_at) + interval '7 days',
    'warranty_until', case when coalesce(r.service, g.payload->>'service') = 'repair'
      then max(e.occurred_at) filter (where e.type = 'work_completed') + interval '2 years' end)
  from public.care_journeys j
  join public.care_journey_events e on e.journey_id = j.id and e.type in ('work_completed', 'fix_finished', 'support_settled')
  left join public.care_requests r on r.id = j.account_request_id
  left join public.care_guest_requests g on g.id = j.guest_request_id
  where j.id = p_journey and j.state = 'completed'
    and not exists (select 1 from public.care_payment_summary(j.id) p where p.status in ('refunding', 'refunded'))
  group by j.id, r.service, g.payload->>'service'
$$;
revoke all on function public.care_aftercare(uuid) from public, anon, authenticated;
grant execute on function public.care_aftercare(uuid) to service_role;

-- Same as 20261101024732, except that confirmed work can be reported while care_aftercare allows it.
create or replace function public.care_customer_completion_review_command(
  p_actor uuid,p_guest_key uuid,p_key uuid,p_action text,p_id uuid,p_payload jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  scope_value text; source_customer uuid; source_vehicle uuid; guest_payload jsonb;
  journey public.care_journeys; prior public.care_journey_commands;
  is_customer boolean:=false; has_privileged_role boolean:=false; details text; at_time timestamptz; aftercare jsonb; result jsonb;
begin
  if current_user<>'service_role' then raise exception using errcode='P0001',message='FORBIDDEN'; end if;
  if p_key is null or p_id is null or p_action is null or p_action not in ('confirm_completion','report_completion_issue') or
    p_payload is null or jsonb_typeof(p_payload)<>'object' then
    raise exception using errcode='P0001',message='VALIDATION_FAILED'; end if;
  if p_actor is not null then
    select exists(select 1 from public.user_roles where user_id=p_actor and role='customer'),
      exists(select 1 from public.user_roles where user_id=p_actor and role in ('admin','technician'))
      into is_customer,has_privileged_role;
  end if;

  select r.customer_id,r.vehicle_id into source_customer,source_vehicle
  from public.care_requests r join public.vehicles v on v.id=r.vehicle_id and v.owner_id=r.customer_id
  where r.id=p_id;
  if found then
    if p_actor is null or p_actor<>source_customer or not is_customer or has_privileged_role or p_guest_key is not null then
      raise exception using errcode='P0001',message='NOT_FOUND'; end if;
    scope_value:='user:'||p_actor::text;

  else
    if p_actor is not null or p_guest_key is null then raise exception using errcode='P0001',message='NOT_FOUND'; end if;
    select payload into guest_payload from public.care_guest_requests where id=p_id and idempotency_key=p_guest_key;
    if not found then raise exception using errcode='P0001',message='NOT_FOUND'; end if;
    scope_value:='guest:'||p_id::text;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(scope_value||':'||p_key::text,0));
  -- Shared order with care_journey_command: actor/key -> vehicle -> request -> journey.
  if source_customer is not null then
    perform 1 from public.vehicles where id=source_vehicle and owner_id=source_customer
      and archived_at is null for update;
    if not found then raise exception using errcode='P0001',message='NOT_FOUND'; end if;
    perform 1 from public.care_requests where id=p_id and customer_id=source_customer
      and vehicle_id=source_vehicle for update;
    if not found then raise exception using errcode='P0001',message='NOT_FOUND'; end if;
  end if;


  select * into journey from public.care_journeys where id=p_id for update;
  if not found or (source_customer is not null and journey.account_request_id is null) or
    (source_customer is null and journey.guest_request_id is null) then
    raise exception using errcode='P0001',message='NOT_FOUND'; end if;

  -- The advisory/row locks may have waited behind an authority change.
  if p_actor is not null and (
    not exists(select 1 from public.user_roles where user_id=p_actor and role='customer') or
    exists(select 1 from public.user_roles where user_id=p_actor and role in ('admin','technician'))
  ) then raise exception using errcode='P0001',message='NOT_FOUND'; end if;

  select * into prior from public.care_journey_commands where actor_scope=scope_value and idempotency_key=p_key;
  if found then
    if prior.action<>p_action or prior.journey_id is distinct from p_id or prior.payload<>p_payload then
      raise exception using errcode='P0001',message='IDEMPOTENCY_CONFLICT'; end if;
    return prior.result||jsonb_build_object('replayed',true);
  end if;

  at_time:=clock_timestamp();
  -- Confirmed work can be reported again while the guarantee or the repair warranty lasts.
  if journey.completion_review_state='confirmed' and p_action='report_completion_issue' then
    aftercare:=public.care_aftercare(p_id);
    if coalesce(greatest((aftercare->>'guarantee_until')::timestamptz,(aftercare->>'warranty_until')::timestamptz)<=at_time,true) then
      raise exception using errcode='P0001',message='INVALID_TRANSITION'; end if;
  elsif journey.completion_review_state is distinct from 'awaiting_review' then
    raise exception using errcode='P0001',message='INVALID_TRANSITION'; end if;
  if journey.state<>'completed' or
    journey.completion_evidence is null or jsonb_typeof(journey.completion_evidence)<>'array' or
    jsonb_array_length(journey.completion_evidence) not between 1 and 3 then
    raise exception using errcode='P0001',message='INVALID_TRANSITION'; end if;

  if p_action='confirm_completion' then
    if p_payload<>'{}'::jsonb then raise exception using errcode='P0001',message='VALIDATION_FAILED'; end if;
    update public.care_journeys set completion_review_state='confirmed',completion_issue_details=null,
      revision=revision+1,updated_at=at_time where id=p_id returning * into journey;
    insert into public.care_journey_events(journey_id,type,occurred_at)
      values(p_id,'completion_confirmed',at_time);
  else
    if not (p_payload ? 'details') or p_payload-array['details']<>'{}'::jsonb or
      jsonb_typeof(p_payload->'details') is distinct from 'string' then
      raise exception using errcode='P0001',message='VALIDATION_FAILED'; end if;
    details:=btrim(p_payload->>'details');
    if length(details) not between 10 and 2000 then raise exception using errcode='P0001',message='VALIDATION_FAILED'; end if;
    update public.care_journeys set completion_review_state='issue_reported',completion_issue_details=details,
      revision=revision+1,updated_at=at_time where id=p_id returning * into journey;
    insert into public.care_journey_events(journey_id,type,occurred_at)
      values(p_id,'completion_issue_reported',at_time);
  end if;

  result:=jsonb_build_object('id',p_id,'state','completed','revision',journey.revision,
    'review_state',journey.completion_review_state,'replayed',false);
  insert into public.audit_events(actor_user_id,action,resource_type,resource_id,metadata)
    values(p_actor,'care.'||p_action,'care_journey',p_id::text,
      jsonb_build_object('actor_scope',scope_value,'review_state',journey.completion_review_state));
  insert into public.care_journey_commands(actor_scope,idempotency_key,action,journey_id,payload,result)
    values(scope_value,p_key,p_action,p_id,p_payload,result);
  return result;
end; $$;

-- A problem reported after the customer had confirmed the work is a new one, so the technician gets the first chance
-- again. A problem reported again without a confirmation in between still goes to staff, and so does any
-- problem whose technician no longer works with Skycar.
create or replace function public.care_open_work_problem() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  next_round integer;
begin
  select coalesce(max(round), 0) + 1 into next_round from public.care_work_problems where journey_id = new.id;
  insert into public.care_work_problems(journey_id, round, details, status)
    values (new.id, next_round, new.completion_issue_details,
      case when (next_round = 1 or old.completion_review_state = 'confirmed') and exists (
        select 1 from public.care_technician_accounts a join public.care_experts e on e.id = a.expert_id
        where a.expert_id = new.expert_id and a.active and e.active) then 'needs_time' else 'support' end);
  return null;
end $$;

-- Same as 20261215090000, except that nothing new is sent to the technician while a problem is open.
create or replace function public.care_payout_claim(p_payout uuid)
returns table(outcome text, claim_token uuid, reconcile boolean, may_send boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  payout public.care_payouts;
  payment_status text;
  can_pay boolean;
  token uuid := gen_random_uuid();
  is_reconcile boolean;
begin
  select * into payout from public.care_payouts where id = p_payout;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  -- The customer can report a problem after confirming, so the confirmation is checked again here.
  select completion_review_state is not distinct from 'confirmed' into can_pay from public.care_journeys where id = payout.journey_id for update;
  select * into payout from public.care_payouts where id = p_payout for update;
  if payout.status = 'transferred' then return query select 'transferred'::text, null::uuid, false, false; return; end if;
  select p.status into payment_status from public.care_payments p where p.id = payout.payment_id for update;
  can_pay := can_pay and payment_status is not distinct from 'held';
  if payout.status = 'sending' and payout.claim_token is not null and payout.claimed_at > clock_timestamp() - interval '5 minutes' then
    return query select 'busy'::text, null::uuid, false, false; return;
  end if;
  is_reconcile := payout.status = 'sending';
  if not is_reconcile and not can_pay then
    return query select 'blocked'::text, null::uuid, false, false; return;
  end if;
  update public.care_payouts set status = 'sending', claim_token = token, claimed_at = clock_timestamp(), claim_reconcile = is_reconcile,
    attempts = attempts + 1, last_attempt_at = clock_timestamp()
    where id = p_payout;
  return query select 'claimed'::text, token, is_reconcile, can_pay;
end;
$$;

commit;
