begin;

-- #204: what the AI quoting service learns from. The estimate, the technicians' prices, the customer's pick and the
-- payment are already saved. This adds what was missing and one read-only export with no customer details.

-- Keep the selected damage even when no estimate was available for it.
alter table public.care_request_estimates alter column estimate drop not null;

-- The main reason for a different price, from a fixed list. The technician's own words can name people or places,
-- so they stay in Skycar and only this code is exported. Null on answers saved before this migration.
create function public.care_price_reason_known(p_code text) returns boolean
language sql immutable security invoker set search_path = '' as $$
  select p_code in ('more_damage', 'less_damage', 'more_panels', 'different_repair', 'paint_or_parts', 'other')
$$;
revoke all on function public.care_price_reason_known(text) from public, anon, authenticated;
grant execute on function public.care_price_reason_known(text) to service_role;

alter table public.care_quote_estimate_decisions add column reason_code text
  check (reason_code is null or (decision = 'changed' and public.care_price_reason_known(reason_code)));

-- What the technician says the job was worth once they saw the car. It never changes the quote, the payment or the payout.
create table public.care_onsite_prices (
  journey_id uuid primary key references public.care_journeys(id) on delete cascade,
  -- Before GST and Skycar's fee, like care_reviewed_quotes.technician_price_cents.
  price_cents integer not null check (price_cents between 1 and 79000000),
  reason_code text not null check (public.care_price_reason_known(reason_code)),
  reason text not null check (length(reason) between 5 and 500),
  created_at timestamptz not null default clock_timestamp()
);
alter table public.care_onsite_prices enable row level security;
revoke all on public.care_onsite_prices from public, anon, authenticated, service_role;
grant select, insert on public.care_onsite_prices to service_role;

-- One record per repair job that has selected damage or a quote. Every field is named here on purpose: no customer,
-- vehicle, place, photo, technician, free text or exact time, and lesson_id can't be used to open the job.
-- Ordered by lesson_id, which says nothing about when a job came in.
create function public.care_quoting_lessons(p_after text, p_limit integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  with jobs as (
    select left(encode(sha256(convert_to('skycar-lesson:' || j.id::text, 'UTF8')), 'hex'), 32) as lesson_id, j.*
    from public.care_journeys j
    left join public.care_requests r on r.id = j.account_request_id
    left join public.care_guest_requests g on g.id = j.guest_request_id
    where coalesce(r.service, g.payload ->> 'service') = 'repair'
      and (exists (select 1 from public.care_request_estimates e where e.request_id = j.id)
        or exists (select 1 from public.care_reviewed_quotes q where q.journey_id = j.id))
  ), page as (
    select * from jobs where p_after is null or lesson_id > p_after
    order by lesson_id limit least(greatest(coalesce(p_limit, 100), 1), 200)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'lesson_id', page.lesson_id,
    'month', to_char(page.created_at at time zone 'Australia/Adelaide', 'YYYY-MM'),
    'areas', coalesce((select jsonb_agg(jsonb_build_object('panel', a -> 'panel', 'parts', a -> 'parts', 'damage', a -> 'damage', 'photos', a -> 'photos') order by n)
      from jsonb_array_elements(saved.areas) with ordinality as t(a, n)), '[]'),
    'estimate', case when saved.estimate is not null then jsonb_build_object(
      'source', saved.estimate -> 'source', 'status', saved.estimate -> 'status', 'pricing_version', saved.estimate -> 'pricing_version',
      'low_cents', saved.estimate -> 'low_cents', 'high_cents', saved.estimate -> 'high_cents') end,
    'quotes', coalesce((select jsonb_agg(jsonb_build_object(
        'price_cents', q.technician_price_cents, 'answer', d.decision, 'reason', d.reason_code,
        'picked', q.id is not distinct from page.selected_quote_id,
        -- The same technician sent a newer price for this job.
        'replaced', exists (select 1 from public.care_reviewed_quotes later where later.journey_id = q.journey_id
          and later.expert_id = q.expert_id and (later.created_at, later.id) > (q.created_at, q.id)))
        order by q.technician_price_cents, q.id)
      from public.care_reviewed_quotes q left join public.care_quote_estimate_decisions d on d.quote_id = q.id
      where q.journey_id = page.id and q.technician_price_cents is not null), '[]'),
    'onsite', case when onsite.journey_id is not null then jsonb_build_object('price_cents', onsite.price_cents, 'reason', onsite.reason_code) end,
    'outcome', case when paid.status = 'refunded' then 'refunded' when page.state in ('completed', 'cancelled') then page.state
      when page.selected_quote_id is not null then 'booked' else 'open' end,
    'customer_confirmed', page.completion_review_state is not distinct from 'confirmed',
    -- What the customer paid in the end, including GST and Skycar's fee.
    'customer_paid_cents', case when paid.status = 'refunded' then 0
      when paid.status in ('held', 'refunding') then paid.amount_cents - coalesce(paid.partial_refunded_cents, 0) end
  ) order by page.lesson_id), '[]')
  from page
  left join public.care_request_estimates saved on saved.request_id = page.id
  left join public.care_onsite_prices onsite on onsite.journey_id = page.id
  left join public.care_payments paid on paid.journey_id = page.id
$$;
revoke all on function public.care_quoting_lessons(text, integer) from public, anon, authenticated;
grant execute on function public.care_quoting_lessons(text, integer) to service_role;

commit;
