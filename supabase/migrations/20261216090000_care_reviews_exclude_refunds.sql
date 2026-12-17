-- Owner decision (17 Dec 2026): a refunded job gets no technician review. If the customer wasn't happy,
-- Skycar resolves it first (the same or another technician fixes it); if it ends in a refund, no review
-- is needed. Reviews stay closed while a refund is in progress or once refunded (D-014), as well as until
-- the work is completed by the technician and confirmed by the customer (20261212115751).
create or replace function public.care_can_review_technician(p_journey uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.care_journeys j
    join public.care_reviewed_quotes q on q.id = j.selected_quote_id and q.journey_id = j.id
      and q.expert_id = j.expert_id and q.status = 'selected'
    where j.id = p_journey and j.state = 'completed' and j.completion_review_state = 'confirmed'
      and exists (
        select 1 from public.audit_events e
        where e.action = 'care.technician_complete' and e.resource_type = 'care_journey'
          and e.resource_id = j.id::text and e.metadata ->> 'expert_id' = q.expert_id::text
      )
      -- care_payments is only readable through its security-definer functions.
      and not exists (
        select 1 from public.care_payment_summary(j.id) p
        where p.status in ('refunding', 'refunded')
      )
  )
$$;

revoke all on function public.care_can_review_technician(uuid) from public, anon, authenticated;
grant execute on function public.care_can_review_technician(uuid) to service_role;
