begin;

-- The staff dashboard also counts gift vouchers and extra work (docs/DASHBOARD.md). Replaces care_owner_dashboard from
-- 20270111090000: the same rules, plus
--   * selling a voucher is money in; using one is not, but its value counts towards the job it paid for;
--   * extra work (20270109090000) has its own payment, refund and payout.
-- A referral discount is Skycar's own cost, so it lowers what Skycar keeps.
create or replace function public.care_owner_dashboard(p_actor uuid, p_period text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  today timestamp := date_trunc('day', clock_timestamp() at time zone 'Australia/Adelaide');
  this_month timestamp := date_trunc('month', today);
  first_day timestamp;
  end_day timestamp := today + interval '1 day';
  since timestamptz;
  until timestamptz;
begin
  if p_actor is null or not exists (select 1 from public.user_roles where user_id = p_actor and role = 'admin') then
    raise exception using errcode = 'P0001', message = 'FORBIDDEN';
  end if;
  case p_period
    when 'week' then first_day := today - interval '6 days';
    when 'month' then first_day := this_month;
    when 'last_month' then first_day := this_month - interval '1 month'; end_day := this_month;
    when 'all' then first_day := timestamp '2000-01-01';
    else raise exception using errcode = 'P0001', message = 'VALIDATION_FAILED';
  end case;
  since := first_day at time zone 'Australia/Adelaide';
  until := end_day at time zone 'Australia/Adelaide';

  return (
    with paid as (
      select p.*, case when p.status = 'refunded' then p.amount_cents else coalesce(p.partial_refunded_cents, 0) end as returned_cents,
        -- What vouchers put towards the job. A full refund gives it back to the voucher, so it no longer counts here.
        (select coalesce(sum(b.amount_cents), 0) from public.care_booking_credits b join public.care_credits c on c.id = b.credit_id
          where b.journey_id = p.journey_id and b.status = 'used' and c.kind = 'voucher') as voucher_cents
      from public.care_payments p where p.held_at is not null
    ), extras as (
      select x.*, case when x.payment_status = 'refunded' then x.total_price_cents else coalesce(x.partial_refunded_cents, 0) end as returned_cents
      from public.care_extra_work x where x.paid_at is not null
    ), vouchers as (
      select v.*, c.expires_at, v.amount_cents - (select coalesce(sum(b.amount_cents), 0) from public.care_booking_credits b
        where b.credit_id = v.credit_id and b.status = 'used') as unused_cents
      from public.care_vouchers v join public.care_credits c on c.id = v.credit_id where v.paid_at is not null
    ), received as (
      select 'job' as kind, amount_cents as cents, held_at as at from paid where amount_cents > 0
      union all select 'extra', total_price_cents, paid_at from extras
      union all select 'voucher', amount_cents, paid_at from vouchers
    ), period_received as (
      select * from received where at >= since and at < until
    ), refunds as (
      -- A part refund counts when it was noted; the rest counts when the full refund went through.
      select p.partial_refunded_cents as cents, p.partial_refund_noted_at as at, p.id from paid p where p.partial_refunded_cents is not null
      union all
      select p.amount_cents - coalesce(p.partial_refunded_cents, 0), p.refunded_at, p.id from paid p where p.status = 'refunded' and p.amount_cents > 0
      union all
      -- The day of a part refund on extra work isn't saved, so it counts on the day the extra work was paid for.
      select x.returned_cents, coalesce(x.refunded_at, x.paid_at), x.id from extras x where x.returned_cents > 0
      union all
      -- A voucher refunded in parts counts on the day of the latest one.
      select v.refunded_cents, v.updated_at, v.id from vouchers v where v.status = 'refunded'
    ), payouts as (
      select o.journey_id, o.amount_cents as payout, o.gst_cents as payout_gst, p.amount_cents + p.voucher_cents - p.returned_cents as net, o.transferred_at
      from public.care_payouts o join paid p on p.id = o.payment_id where o.status = 'transferred'
      union all
      select x.journey_id, x.technician_price_cents + x.payout_gst_cents, x.payout_gst_cents, x.total_price_cents - x.returned_cents, x.payout_transferred_at
      from extras x where x.payout_status = 'transferred'
    ), settled as (
      select * from payouts where transferred_at >= since and transferred_at < until
    ), kept as (
      select count(distinct journey_id) as jobs, coalesce(sum(payout), 0) as payouts, coalesce(sum(net - payout), 0) as total,
        -- GST inside what customers paid, less the GST that registered technicians charged Skycar.
        coalesce(sum(round(net / 11.0) - payout_gst), 0)::bigint as gst
      from settled
    ), requests as (
      select id, created_at from public.care_requests union all select id, created_at from public.care_guest_requests
    ), open_requests as (
      select coalesce(j.state, 'review') as state from requests r left join public.care_journeys j on j.id = r.id
    ), milestones as (
      select e.journey_id, e.type, min(e.occurred_at) as at from public.care_journey_events e
      where e.type in ('booking_confirmed', 'work_completed', 'booking_cancelled') group by e.journey_id, e.type
    ), period_milestones as (
      select * from milestones where at >= since and at < until
    ), finished as (
      select j.id, j.expert_id, q.total_price_cents + (select coalesce(sum(x.total_price_cents), 0) from extras x
        where x.journey_id = j.id and x.status = 'approved' and x.payment_status = 'held') as total_price_cents
      from period_milestones m
      join public.care_journeys j on j.id = m.journey_id and j.state = 'completed'
      join public.care_reviewed_quotes q on q.id = j.selected_quote_id
      where m.type = 'work_completed' and not exists (select 1 from paid p where p.journey_id = j.id and p.status in ('refunding', 'refunded'))
    ), problems as (
      select w.*, j.expert_id from public.care_work_problems w join public.care_journeys j on j.id = w.journey_id
    ), period_problems as (
      select * from problems where created_at >= since and created_at < until
    ), period_reviews as (
      select * from public.care_technician_reviews where created_at >= since and created_at < until
    ), top as (
      select e.business_name as name, f.jobs, f.value_cents, r.rating, coalesce(r.ratings, 0) as ratings,
        (select count(distinct w.journey_id) from period_problems w where w.expert_id = e.id) as problems
      from (select expert_id, count(*) as jobs, sum(total_price_cents) as value_cents from finished group by expert_id) f
      join public.care_experts e on e.id = f.expert_id
      left join (select expert_id, round(avg(stars), 1) as rating, count(*) as ratings from period_reviews group by expert_id) r on r.expert_id = e.id
      order by f.jobs desc, r.rating desc nulls last, f.value_cents desc, e.business_name limit 5
    ), months as (
      select m, (select coalesce(sum(r.cents), 0) from received r
        where r.at >= m at time zone 'Australia/Adelaide' and r.at < (m + interval '1 month') at time zone 'Australia/Adelaide') as cents
      from generate_series(this_month - interval '5 months', this_month, interval '1 month') m
    )
    select jsonb_build_object(
      'period', p_period,
      'generated_at', clock_timestamp(),
      'money', jsonb_build_object(
        'customers_paid_cents', (select coalesce(sum(cents), 0) from period_received),
        'payments', (select count(*) from period_received),
        'vouchers_sold_cents', (select coalesce(sum(cents), 0) from period_received where kind = 'voucher'),
        'extras_paid_cents', (select coalesce(sum(cents), 0) from period_received where kind = 'extra'),
        'refunded_cents', (select coalesce(sum(cents), 0) from refunds where at >= since and at < until),
        'refunds', (select count(distinct id) from refunds where at >= since and at < until),
        'technicians_paid_cents', (select payouts from kept),
        'jobs_paid_out', (select jobs from kept),
        'kept_cents', (select total from kept),
        'gst_cents', (select gst from kept),
        'held_now_cents', (select coalesce(sum(p.amount_cents + p.voucher_cents - p.returned_cents), 0) from paid p where p.status in ('held', 'refunding')
            and not exists (select 1 from public.care_payouts o where o.payment_id = p.id and o.status = 'transferred'))
          + (select coalesce(sum(x.total_price_cents - x.returned_cents), 0) from extras x where x.payment_status in ('held', 'refunding') and x.payout_status <> 'transferred'),
        -- Money for work not booked yet. An expired voucher owes nothing.
        'vouchers_unused_cents', (select coalesce(sum(unused_cents), 0) from vouchers where status in ('paid', 'refunding') and expires_at > clock_timestamp())),
      'months', (select jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'cents', cents) order by m) from months),
      'bookings', jsonb_build_object(
        'requests', (select count(*) from requests where created_at >= since and created_at < until),
        'confirmed', (select count(*) from period_milestones where type = 'booking_confirmed'),
        'finished', (select count(*) from period_milestones where type = 'work_completed'),
        'cancelled', (select count(*) from period_milestones where type = 'booking_cancelled')),
      'now', (select jsonb_build_object(
        'waiting_for_quotes', count(*) filter (where state = 'review'),
        'customer_choosing', count(*) filter (where state = 'quotes_ready'),
        'to_confirm', count(*) filter (where state = 'booking_requested'),
        'booked', count(*) filter (where state = 'scheduled'),
        'under_way', count(*) filter (where state = 'in_progress'),
        'cancellations', count(*) filter (where state = 'cancellation_requested')) from open_requests),
      'waiting', jsonb_build_object(
        'payouts', (select count(*) from public.care_journeys j join paid p on p.journey_id = j.id and p.status = 'held'
          where j.state = 'completed' and j.completion_review_state = 'confirmed'
            and (not exists (select 1 from public.care_payouts o where o.payment_id = p.id and o.status = 'transferred')
              or exists (select 1 from extras x where x.journey_id = j.id and x.status = 'approved' and x.payment_status = 'held' and x.payout_status <> 'transferred'))),
        'refunds', (select count(*) from paid where status = 'refunding') + (select count(*) from extras where payment_status = 'refunding'),
        'voucher_refunds', (select count(*) from vouchers where status = 'refunding'),
        -- Paid after the request had ended, so the work never went ahead (20270109090000).
        'extras_to_refund', (select count(*) from extras where status <> 'approved' and payment_status = 'held'),
        'applications', (select count(*) from public.care_technician_applications where status = 'pending'),
        'memberships', (select count(*) from public.care_memberships where status = 'requested')),
      'technicians', (select coalesce(jsonb_agg(to_jsonb(top)), '[]') from top),
      'complaints', jsonb_build_object(
        'reported', (select count(*) from period_problems),
        'low_ratings', (select count(*) from period_reviews where stars <= 2),
        'rating', (select round(avg(stars), 1) from period_reviews),
        'ratings', (select count(*) from period_reviews),
        'with_support', (select count(*) from problems where status = 'support'),
        'being_fixed', (select count(*) from problems where status not in ('support', 'closed')),
        'open', (select coalesce(jsonb_agg(jsonb_build_object('request_id', o.journey_id, 'technician', o.business_name, 'details', left(o.details, 200),
            'with_support', o.status = 'support', 'reported_at', o.created_at) order by o.status = 'support' desc, o.created_at, o.id), '[]')
          from (select w.*, e.business_name from problems w left join public.care_experts e on e.id = w.expert_id
            where w.status <> 'closed' order by w.status = 'support' desc, w.created_at, w.id limit 10) o)))
  );
end $$;

revoke all on function public.care_owner_dashboard(uuid, text) from public, anon, authenticated;
grant execute on function public.care_owner_dashboard(uuid, text) to service_role;

commit;
