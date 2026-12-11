-- Review of #196 (D-013): a payout needs BOTH sides' confirmation. The journey reaching 'completed' is not
-- enough, because operations can also complete a job ("Complete job with this evidence"). The assigned
-- technician on the paid quote must have completed it themselves: care_technician_work_command writes the
-- 'care.technician_complete' audit event (with the technician's expert id) in the same transaction as
-- the completion. This follow-up replaces care_payout_prepare from 20261212090000, which is already
-- installed on staging, and checks eligibility again before a pending payout is retried. Reads of an
-- already transferred payout stay idempotent.

create function public.care_payout_technician_completed(p_journey uuid, p_expert uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.audit_events e
    where e.action = 'care.technician_complete' and e.resource_type = 'care_journey'
      and e.resource_id = p_journey::text and e.metadata ->> 'expert_id' = p_expert::text
  )
$$;

create or replace function public.care_payout_prepare(p_journey uuid)
returns table(blocked text, payout_id uuid, status text, amount_cents integer, stripe_account_id text,
  stripe_payment_intent_id text, stripe_transfer_id text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  journey public.care_journeys;
  payment public.care_payments;
  quote public.care_reviewed_quotes;
  account public.care_payout_accounts;
  payout public.care_payouts;
  gst integer;
begin
  select * into journey from public.care_journeys where id = p_journey for update;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0001'; end if;
  select * into payout from public.care_payouts p where p.journey_id = p_journey;
  if found and payout.status = 'transferred' then
    select * into payment from public.care_payments p where p.id = payout.payment_id;
    return query select null::text, payout.id, payout.status, payout.amount_cents, payout.stripe_account_id,
      payment.stripe_payment_intent_id, payout.stripe_transfer_id;
    return;
  end if;
  -- Both sides: the customer confirmed the work ...
  if journey.state <> 'completed' or journey.completion_review_state is distinct from 'confirmed' then
    return query select 'not_confirmed', null::uuid, null::text, null::integer, null::text, null::text, null::text; return;
  end if;
  select * into payment from public.care_payments p where p.journey_id = p_journey and p.status = 'held';
  if not found then
    return query select 'not_paid', null::uuid, null::text, null::integer, null::text, null::text, null::text; return;
  end if;
  select * into quote from public.care_reviewed_quotes q where q.id = payment.quote_id;
  -- ... and the technician on the paid quote completed the job themselves.
  if not public.care_payout_technician_completed(p_journey, quote.expert_id) then
    return query select 'not_technician_completed', null::uuid, null::text, null::integer, null::text, null::text, null::text; return;
  end if;
  if payout.id is not null then
    -- Pending retry: same payout, eligibility re-checked above.
    return query select null::text, payout.id, payout.status, payout.amount_cents, payout.stripe_account_id,
      payment.stripe_payment_intent_id, payout.stripe_transfer_id;
    return;
  end if;
  if quote.technician_price_cents is null then
    return query select 'no_technician_price', null::uuid, null::text, null::integer, null::text, null::text, null::text; return;
  end if;
  select * into account from public.care_payout_accounts a where a.expert_id = quote.expert_id;
  if not found or not account.payouts_enabled then
    return query select 'payouts_not_ready', null::uuid, null::text, null::integer, null::text, null::text, null::text; return;
  end if;
  gst := case when account.gst_registered then ((quote.technician_price_cents::bigint * 10 + 50) / 100)::integer else 0 end;
  insert into public.care_payouts(payment_id, journey_id, expert_id, stripe_account_id, technician_price_cents, gst_cents, amount_cents)
    values (payment.id, p_journey, quote.expert_id, account.stripe_account_id, quote.technician_price_cents, gst, quote.technician_price_cents + gst)
    returning * into payout;
  return query select null::text, payout.id, payout.status, payout.amount_cents, payout.stripe_account_id,
    payment.stripe_payment_intent_id, payout.stripe_transfer_id;
end;
$$;

revoke all on function public.care_payout_technician_completed(uuid, uuid) from public, anon, authenticated, service_role;
