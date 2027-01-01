begin;

-- The technician's week (docs/TECHNICIAN_CALENDAR.md): every booked job from Monday to Sunday with the kind of work, car,
-- place and what the technician is paid, next to free and blocked time. Past weeks can be looked at too.
--
-- This script only adds: care_technician_week_jobs, care_technician_job_pay, care_technician_pay_terms, care_technician_week. Blocking and opening
-- time stay with care_technician_block_time and care_technician_open_time (20270107090000).

-- Everything that can stand in a technician's calendar with a time. A feature that saves times somewhere else adds
-- its rows here. 'offered' doesn't hold the time; 'done' is only shown.
create function public.care_technician_week_jobs(p_expert uuid)
returns table (journey_id uuid, kind text, starts_at timestamptz, ends_at timestamptz)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
begin
  return query
  select j.id, case j.state when 'booking_requested' then 'requested' when 'in_progress' then 'started'
      when 'completed' then 'done' when 'cancellation_requested' then 'cancelling' else 'booked' end, j.starts_at, j.ends_at
    from public.care_journeys j
    where j.expert_id = p_expert and j.starts_at < j.ends_at
      and j.state in ('booking_requested', 'scheduled', 'in_progress', 'completed', 'cancellation_requested')
  union all
  select p.journey_id, 'fix', p.starts_at, p.ends_at
    from public.care_work_problems p join public.care_journeys j on j.id = p.journey_id
    where j.expert_id = p_expert and p.status = 'booked' and p.starts_at < p.ends_at
  union all
  select q.journey_id, 'offered', q.starts_at, q.ends_at
    from public.care_reviewed_quotes q join public.care_journeys j on j.id = q.journey_id
    where q.expert_id = p_expert and q.status = 'issued' and q.expires_at > clock_timestamp() and j.state = 'quotes_ready' and q.starts_at < q.ends_at;
  -- Times offered with a price, from the 24-hour service (20270213090000). Either script can be released first.
  if to_regclass('public.care_quote_times') is not null then
    return query execute 'select q.journey_id, ''offered''::text, t.starts_at, t.ends_at
      from public.care_quote_times t join public.care_reviewed_quotes q on q.id = t.quote_id join public.care_journeys j on j.id = q.journey_id
      where q.expert_id = $1 and q.status = ''issued'' and q.expires_at > clock_timestamp() and j.state = ''quotes_ready''
        and t.starts_at > clock_timestamp() and t.starts_at < t.ends_at' using p_expert;
  end if;
end $$;

-- What the technician receives for each of their jobs: their own price, GST if they charge it, and extra work that is
-- paid for. The same sums as care_payout_prepare and care_extra_payout_prepare. Skycar's fee is on top, so it is never in here.
-- With the warranty reserve on (D-025), what is or can be kept is taken off, so the amount is never more than what arrives.
-- The extra for 24-hour service (rush_cents, 20270213090000) is the technician's too, once that script has run.
-- No row: no price saved, or the customer got or is getting their money back.
create function public.care_technician_job_pay(p_expert uuid, p_journeys uuid[], p_reserve boolean)
returns table (journey_id uuid, pay_cents bigint, paid text)
language sql stable security definer set search_path = '' as $$
  with account as (
    select coalesce((select a.gst_registered from public.care_payout_accounts a where a.expert_id = p_expert), false) as gst
  ), reserve as (
    select r.percent, greatest(r.cap_cents - public.care_reserve_balance(p_expert), 0) as room
    from public.care_reserve_agreements r where r.expert_id = p_expert and p_reserve
  ), jobs as (
    select j.id, q.technician_price_cents + coalesce((to_jsonb(q)->>'rush_cents')::integer, 0) as price, o.id as payout_id, o.amount_cents as payout, o.status as payout_status, p.status as payment
    from public.care_journeys j
    join public.care_reviewed_quotes q on q.id = j.selected_quote_id and q.expert_id = p_expert
    left join public.care_payments p on p.journey_id = j.id
    left join public.care_payouts o on o.journey_id = j.id
    where j.expert_id = p_expert and j.id = any(p_journeys) and q.technician_price_cents is not null
      and coalesce(p.status, '') not in ('refunding', 'refunded')
  ), parts as (
    select j.id, coalesce(j.payout, j.price + case when a.gst then (j.price::bigint * 10 + 50) / 100 else 0 end)::bigint as amount,
      (select h.amount_cents from public.care_reserve_holds h where h.payout_id = j.payout_id) as kept, j.payout_status = 'transferred' as sent
    from jobs j cross join account a
    union all
    select j.id, x.technician_price_cents + coalesce(x.payout_gst_cents, case when a.gst then (x.technician_price_cents::bigint * 10 + 50) / 100 else 0 end),
      (select h.amount_cents from public.care_reserve_holds h where h.extra_work_id = x.id), x.payout_status = 'transferred'
    from jobs j join public.care_extra_work x on x.journey_id = j.id and x.expert_id = p_expert and x.status = 'approved' and x.payment_status = 'held'
    cross join account a
  )
  select j.id,
    (select sum(t.amount - coalesce(t.kept, 0))
        - least(coalesce(sum(t.amount * r.percent / 100) filter (where t.kept is null and t.sent is not true), 0), max(r.room))
      from parts t left join reserve r on true where t.id = j.id)::bigint,
    case when j.payout_status = 'transferred' then 'sent' when j.payment = 'held' then 'held' else 'waiting' end
  from jobs j
$$;

-- One week, Monday to Sunday, with the day `p_date` in it (today's without one). Times are Adelaide's, '24:00' is midnight at
-- the end of the day. Only this technician's jobs, without the customer's name, phone or address. The suburb comes with a
-- confirmed booking, as on the job's own page; until then it is the postcode.
create function public.care_technician_week(p_actor uuid, p_date date default null, p_reserve boolean default false) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  expert uuid := public.care_technician_own_expert(p_actor);
  today date := (clock_timestamp() at time zone 'Australia/Adelaide')::date;
  monday date := date_trunc('week', coalesce(p_date, today)::timestamp)::date;
  -- Free time that has already gone by isn't free any more.
  next_quarter timestamptz := date_bin('15 minutes', clock_timestamp() + interval '14 minutes 59 seconds', timestamptz '2020-01-01 00:00+00');
begin
  if p_reserve is null or monday < today - 371 or monday > today + 548 then
    raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
  end if;
  return (
    with days as (
      select day::date as day, day at time zone 'Australia/Adelaide' as starts, (day + interval '1 day') at time zone 'Australia/Adelaide' as ends
      from generate_series(monday::timestamp, (monday + 6)::timestamp, interval '1 day') day
    ), jobs as materialized (
      select w.*, coalesce(r.service, g.payload->>'service') as service, d.needs, c.package,
        case when r.id is not null then btrim(v.make || ' ' || v.model) else g.payload->>'vehicle' end as vehicle,
        case when j.state in ('scheduled', 'in_progress', 'completed') then nullif(btrim(j.customer_details->>'suburb'), '') end as suburb,
        coalesce(j.customer_details->>'postcode', '') as postcode
      from public.care_technician_week_jobs(expert) w
      join public.care_journeys j on j.id = w.journey_id
      left join public.care_requests r on r.id = j.account_request_id
      left join public.vehicles v on v.id = r.vehicle_id
      left join public.care_guest_requests g on g.id = j.guest_request_id
      left join public.care_job_dispatches d on d.request_id = j.id
      left join public.care_cleaning_choices c on c.request_id = j.id
      where w.starts_at < (monday + 7)::timestamp at time zone 'Australia/Adelaide' and w.ends_at > monday::timestamp at time zone 'Australia/Adelaide'
    ), pay as materialized (
      select * from public.care_technician_job_pay(expert,
        array(select j.journey_id from jobs j where j.kind in ('requested', 'booked', 'started', 'done')), p_reserve)
    ), gaps as (
      select g.day, greatest(lower(gap), next_quarter) as starts, upper(gap) as ends
      from public.care_technician_open_gaps(expert, greatest(monday, today), monday + 6) g
      cross join lateral (
        select coalesce(range_agg(tstzrange(j.starts_at, j.ends_at, '[)')), '{}'::tstzmultirange) as taken from jobs j
        where j.kind not in ('offered', 'done') and j.starts_at < g.ends_at and j.ends_at > g.starts_at
      ) booked
      cross join lateral unnest(tstzmultirange(tstzrange(g.starts_at, g.ends_at, '[)')) - booked.taken) gap
    )
    select jsonb_build_object(
      'today', today, 'monday', monday,
      'published', exists (select 1 from public.care_technician_availability where expert_id = expert),
      -- Chosen by a customer, and still without a day and time.
      'untimed', (select coalesce(jsonb_agg(j.id order by j.updated_at, j.id), '[]'::jsonb) from public.care_journeys j
        where j.expert_id = expert and j.state = 'booking_requested' and j.starts_at is null),
      -- Customers who can still be sent a price: the technician's own list, less those who have one.
      'requests', (select count(*) from jsonb_array_elements(public.care_technician_read(p_actor)->'jobs') item
        where item->>'access' = 'invited' and not exists (select 1 from public.care_reviewed_quotes q
          where q.journey_id = (item->>'id')::uuid and q.expert_id = expert and q.status = 'issued' and q.expires_at > clock_timestamp())),
      'days', jsonb_agg(jsonb_build_object(
        'date', d.day,
        'works', case when exists (select 1 from public.care_technician_availability_exception_days x where x.expert_id = expert and x.exception_date = d.day)
          then exists (select 1 from public.care_technician_availability_exception_windows x where x.expert_id = expert and x.exception_date = d.day)
          else exists (select 1 from public.care_technician_availability_windows w where w.expert_id = expert and w.weekday = extract(isodow from d.day)::integer) end,
        'open', coalesce((select jsonb_agg(jsonb_build_object('starts', to_char(g.starts at time zone 'Australia/Adelaide', 'HH24:MI'),
            'ends', case when g.ends >= d.ends then '24:00' else to_char(g.ends at time zone 'Australia/Adelaide', 'HH24:MI') end) order by g.starts)
          from gaps g where g.day = d.day and g.ends - g.starts >= interval '15 minutes'), '[]'::jsonb),
        'blocks', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'source', b.source,
            'starts', case when b.starts_at <= d.starts then '00:00' else to_char(b.starts_at at time zone 'Australia/Adelaide', 'HH24:MI') end,
            'ends', case when b.ends_at >= d.ends then '24:00' else to_char(b.ends_at at time zone 'Australia/Adelaide', 'HH24:MI') end)
            order by b.starts_at, b.id)
          from public.care_technician_busy_times b where b.expert_id = expert and b.starts_at < d.ends and b.ends_at > d.starts), '[]'::jsonb),
        'jobs', coalesce((select jsonb_agg(jsonb_build_object('id', j.journey_id, 'kind', j.kind, 'service', j.service, 'needs', j.needs,
            'package', j.package, 'vehicle', j.vehicle, 'place', coalesce(j.suburb, j.postcode),
            -- On the day it starts only, so a week never counts a job twice.
            'pay_cents', case when j.starts_at >= d.starts and j.kind not in ('fix', 'offered') then p.pay_cents end,
            'paid', case when j.starts_at >= d.starts and j.kind not in ('fix', 'offered') then p.paid end,
            'starts', case when j.starts_at <= d.starts then '00:00' else to_char(j.starts_at at time zone 'Australia/Adelaide', 'HH24:MI') end,
            'ends', case when j.ends_at >= d.ends then '24:00' else to_char(j.ends_at at time zone 'Australia/Adelaide', 'HH24:MI') end)
            order by j.starts_at, j.journey_id)
          from jobs j left join pay p on p.journey_id = j.journey_id where j.starts_at < d.ends and j.ends_at > d.starts), '[]'::jsonb)
      ) order by d.day)
    ) || public.care_technician_pay_terms(expert, p_reserve)
    from days d);
end $$;

-- How the amounts above are made up: with GST or not (null until payouts are set up), ready to be paid out, and the reserve.
create function public.care_technician_pay_terms(p_expert uuid, p_reserve boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('terms', jsonb_build_object(
    'gst', (select a.gst_registered from public.care_payout_accounts a where a.expert_id = p_expert),
    'ready', coalesce((select a.payouts_enabled from public.care_payout_accounts a where a.expert_id = p_expert), false),
    'reserve_percent', (select r.percent from public.care_reserve_agreements r where r.expert_id = p_expert and p_reserve)))
$$;

do $$
declare fn text;
begin
  foreach fn in array array['care_technician_week_jobs(uuid)', 'care_technician_job_pay(uuid,uuid[],boolean)',
    'care_technician_pay_terms(uuid,boolean)', 'care_technician_week(uuid,date,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end $$;

commit;
