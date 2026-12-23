import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// 20270111090000_care_owner_dashboard.sql. Everything dated is put in last month, which no other test uses.
export function verifyOwnerDashboard({ sql, quote }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const reject = (statement, code) => assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  const admin = randomUUID(), tech = randomUUID(), customer = randomUUID();
  sql(`insert into auth.users(id) values(${q(admin)}),(${q(tech)}),(${q(customer)});
    insert into public.user_roles(user_id,role) values(${q(admin)},'admin'),(${q(tech)},'technician'),(${q(customer)},'customer') on conflict do nothing;`);
  const call = (actor, period) => `select public.care_owner_dashboard(${actor ? q(actor) : 'null'},${quote(period)})`;
  const read = period => JSON.parse(sql(service(call(admin, period))).split('\n').filter(Boolean).at(-1));

  // ---- Staff only, and never straight from a browser. ----
  for (const actor of [tech, customer, randomUUID(), null]) reject(service(call(actor, 'month')), 'FORBIDDEN');
  for (const role of ['anon', 'authenticated']) reject(`begin;set local role ${role};${call(admin, 'month')};commit;`, 'permission denied');
  reject(service(call(admin, 'forever')), 'VALIDATION_FAILED');

  // The 10th of last month at noon, and the last and first minutes around the month's edges, in Adelaide.
  const at = (text, months = 1) => `((date_trunc('month',now() at time zone 'Australia/Adelaide')-interval '${months} months'+interval '${text}') at time zone 'Australia/Adelaide')`;
  const mid = at('9 days 12 hours');
  const before = read('last_month');
  assert.deepEqual(before.money, { ...before.money, customers_paid_cents: 0, payments: 0, refunded_cents: 0, technicians_paid_cents: 0, kept_cents: 0, gst_cents: 0 });
  assert.deepEqual(before.technicians, []);

  const expert = name => {
    const id = randomUUID();
    sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${q(id)},${quote(name)},'Synthetic dashboard technician',array['repair'],array['5000'],'2030-12-31')`);
    return id;
  };
  const best = expert('Dashboard best'), other = expert('Dashboard other');
  let slot = 0;
  // Technician price $200: customer $253, fee $30, GST $23.
  const job = (state, { by = best, when = mid, paid = true, payout, refunded, partial, refunding } = {}) => {
    const id = randomUUID(), offer = randomUUID(), payment = randomUUID(), token = id.replaceAll('-', ''), start = `now()+interval '${400 + ++slot} days'`;
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload,created_at) values(${q(id)},gen_random_uuid(),repeat('d',64),'{"name":"Test","vehicle":"Synthetic Mazda","service":"repair","postcode":"5000"}',${when});
      insert into public.care_journeys(id,guest_request_id,state,created_at) values(${q(id)},${q(id)},'review',${when});
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${q(offer)},${q(id)},${q(by)},'Synthetic','Synthetic','Bumper scratch repair',20000,'selected',${start},${start},${start}+interval '1 hour');
      update public.care_journeys set state=${quote(state)},expert_id=${q(by)},selected_quote_id=${q(offer)},starts_at=${start},ends_at=${start}+interval '1 hour' where id=${q(id)};
      insert into public.care_journey_events(journey_id,type,occurred_at) values(${q(id)},'booking_confirmed',${when})${state === 'completed' ? `,(${q(id)},'work_completed',${when})` : ''};`);
    if (paid) sql(`insert into public.care_payments(id,journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at,partial_refunded_cents,partial_refund_noted_at)
      values(${q(payment)},${q(id)},${q(offer)},25300,'held','cs_test_${token}','pi_${token}',${when},${partial ? `${partial},${when}` : 'null,null'})`);
    if (payout) sql(`insert into public.care_payouts(payment_id,journey_id,expert_id,stripe_account_id,technician_price_cents,gst_cents,amount_cents,status,stripe_transfer_id,transferred_at)
      values(${q(payment)},${q(id)},${q(by)},'acct_dashboard',20000,${payout.gst},${20000 + payout.gst},'transferred','tr_${token}',${when})`);
    if (refunded || refunding) sql(`update public.care_payments set refund_source='stripe_dashboard',refund_reason='Synthetic refund',${refunded
      ? `status='refunded',refunded_at=${when},stripe_refund_id='re_${token}'` : "status='refunding',refund_requested_cents=25300"} where id=${q(payment)}`);
    return id;
  };

  const registered = job('completed', { payout: { gst: 2000 } });
  job('completed', { payout: { gst: 0 } });
  job('completed', { by: other, payout: { gst: 0 }, partial: 5500 });
  job('completed', { by: other, refunded: true, partial: 5300 });
  const waiting = job('completed', { by: other });
  sql(`update public.care_journeys set completion_review_state='confirmed' where id=${q(waiting)}`);
  job('completed', { by: other, refunding: true });
  const half = job('scheduled', { partial: 5300 });
  job('booking_requested', { paid: false, when: at('0 minutes', 1) });
  // Just outside the month on both sides.
  job('completed', { when: at('-1 minutes', 1), payout: { gst: 0 } });
  const paidThisMonth = read('month').money.customers_paid_cents;
  job('completed', { when: at('0 minutes', 0), payout: { gst: 0 } });
  sql(`insert into public.care_journey_events(journey_id,type,occurred_at) values(${q(half)},'booking_cancelled',${mid});
    insert into public.care_technician_reviews(journey_id,expert_id,stars,comment,created_at) values(${q(registered)},${q(best)},5,'',${mid}),(${q(waiting)},${q(other)},2,'',${mid});
    insert into public.care_work_problems(journey_id,round,details,status,created_at) values(${q(waiting)},1,'Paint is a different shade','support',${mid});
    insert into public.care_work_problems(journey_id,round,details,status,created_at,outcome,closed_at) values(${q(registered)},1,'Small mark was left behind','closed',${mid},'fixed',${mid})`);

  const month = read('last_month');
  assert.deepEqual({ ...month.money, held_now_cents: month.money.held_now_cents - before.money.held_now_cents }, {
    customers_paid_cents: 7 * 25300, payments: 7,
    // $55 and $53 parts, the other $200 of the full refund, and $53 on the booked job.
    refunded_cents: 5500 + 25300 + 5300, refunds: 3,
    technicians_paid_cents: 22000 + 20000 + 20000, jobs_paid_out: 3,
    // $33 + $53 + ($253 - $55 - $200, a loss of $2). GST: $3 + $23 + $18.
    kept_cents: 3300 + 5300 - 200, gst_cents: 300 + 2300 + 1800,
    // Waiting for payout, being refunded, and the booked job less its part refund.
    held_now_cents: 25300 + 25300 + 20000,
  });
  assert.deepEqual(month.bookings, { requests: 8, confirmed: 8, finished: 6, cancelled: 1 });
  assert.equal(month.now.to_confirm - before.now.to_confirm, 1);
  assert.equal(month.now.booked - before.now.booked, 1);
  assert.deepEqual([month.waiting.payouts - before.waiting.payouts, month.waiting.refunds - before.waiting.refunds], [1, 1]);
  assert.deepEqual(month.technicians, [
    { name: 'Dashboard best', jobs: 2, value_cents: 2 * 25300, rating: 5, ratings: 1, problems: 1 },
    { name: 'Dashboard other', jobs: 2, value_cents: 2 * 25300, rating: 2, ratings: 1, problems: 1 },
  ], 'refunded jobs and jobs being refunded don’t count; ratings break a tie');
  const { open, ...complaints } = month.complaints;
  assert.deepEqual(complaints, { reported: 2, low_ratings: 1, rating: 3.5, ratings: 2, with_support: before.complaints.with_support + 1, being_fixed: before.complaints.being_fixed });
  const listed = open.find(item => item.request_id === waiting);
  assert.deepEqual([listed.technician, listed.details, listed.with_support], ['Dashboard other', 'Paint is a different shade', true]);
  assert.ok(!open.some(item => item.request_id === registered), 'closed problems aren’t listed');

  assert.equal(month.months.length, 6);
  assert.deepEqual(month.months.slice(3, 5).map(item => item.cents), [25300, 7 * 25300]);
  // The first minute of this month belongs to this month, and everything is in "all".
  assert.equal(read('month').money.customers_paid_cents - paidThisMonth, 25300);
  assert.ok(read('all').money.customers_paid_cents >= 9 * 25300);
  assert.ok(read('week').bookings.requests >= 0);
}
