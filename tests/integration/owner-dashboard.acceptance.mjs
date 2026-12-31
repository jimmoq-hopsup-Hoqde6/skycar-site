import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// 20270111090000_care_owner_dashboard.sql. Everything dated is put in last month, which is emptied first.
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
  // Other tests finish jobs a few days ago, which is last month during a month's first days. Those count as today.
  sql(`update public.care_journey_events set occurred_at=now() where occurred_at>=${at('0 minutes', 1)} and occurred_at<${at('0 minutes', 0)}`);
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
    customers_paid_cents: 7 * 25300, payments: 7, vouchers_sold_cents: 0, extras_paid_cents: 0, vouchers_unused_cents: before.money.vouchers_unused_cents,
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

  // ---- Gift vouchers, referral discounts and extra work (20270112090000), as changes to the same month. ----
  const step = (from, to) => Object.fromEntries(Object.entries(to.money).filter(([key, value]) => value !== from.money[key]).map(([key, value]) => [key, value - from.money[key]]));
  const voucher = (cents, { refunded, expired } = {}) => {
    const id = randomUUID(), credit = randomUUID(), token = id.replaceAll('-', '');
    sql(`insert into public.care_credits(id,kind,amount_cents,expires_at) values(${q(credit)},'voucher',${cents},now()+interval '${expired ? '-1 day' : '1 year'}');
      insert into public.care_vouchers(id,code,view_token,amount_cents,recipient_name,buyer_name,buyer_email,status,credit_id,stripe_checkout_session_id,stripe_payment_intent_id,paid_at,updated_at${refunded ? ',refunded_cents' : ''})
        values(${q(id)},translate(upper(left('${token}',12)),'01','23'),repeat('${token}',2),${cents},'Test','Test','test@example.test','${refunded ? 'refunded' : 'paid'}',${q(credit)},'cs_test_${token}','pi_${token}',${mid},${mid}${refunded ? `,${cents}` : ''})`);
    return credit;
  };
  let last = read('last_month');
  const moved = () => { const next = read('last_month'), change = step(last, next); last = next; return change; };

  const credit = voucher(30000);
  voucher(5000, { refunded: true });
  assert.deepEqual(moved(), { customers_paid_cents: 35000, payments: 2, vouchers_sold_cents: 35000, refunded_cents: 5000, refunds: 1, vouchers_unused_cents: 30000 }, 'sold vouchers are money in, and owed until used');
  voucher(10000, { expired: true });
  assert.deepEqual(moved(), { customers_paid_cents: 10000, payments: 1, vouchers_sold_cents: 10000 }, 'an expired voucher owes nothing');

  // A job the voucher pays for in full, then one paid by card with a $20 referral discount.
  const pay = (id, kind, use, cents) => {
    const from = use ?? randomUUID();
    if (!use) sql(`insert into public.care_credits(id,kind,amount_cents,expires_at) values(${q(from)},${quote(kind)},${cents},now()+interval '1 year')`);
    sql(`update public.care_payments set credit_cents=${cents},amount_cents=25300-${cents}${cents === 25300 ? ',stripe_checkout_session_id=null,stripe_payment_intent_id=null' : ''} where journey_id=${q(id)};
      insert into public.care_booking_credits(journey_id,credit_id,status,amount_cents,reserved_at) values(${q(id)},${q(from)},'used',${cents},now())`);
  };
  const free = job('completed', { payout: { gst: 0 } });
  pay(free, 'voucher', credit, 25300);
  assert.deepEqual(moved(), { technicians_paid_cents: 20000, jobs_paid_out: 1, kept_cents: 5300, gst_cents: 2300, vouchers_unused_cents: -25300 }, 'a voucher job is no loss, and isn’t paid for twice');
  pay(job('completed', { payout: { gst: 0 } }), 'referral_friend', null, 2000);
  assert.deepEqual(moved(), { customers_paid_cents: 23300, payments: 1, technicians_paid_cents: 20000, jobs_paid_out: 1, kept_cents: 3300, gst_cents: 2118 }, 'Skycar covers the referral discount');

  // Extra work: technician $100, customer $126.50.
  const extra = (journey, { status = 'approved', payment = 'held', payout, partial } = {}) => {
    const id = randomUUID(), token = id.replaceAll('-', '');
    sql(`insert into public.care_extra_work(id,journey_id,expert_id,description,technician_price_cents,total_price_cents,status,answered_at,payment_status,stripe_payment_intent_id,paid_at,partial_refunded_cents
        ${payment === 'refunded' ? ',refund_source,refunded_at' : ''}${payout ? ',payout_status,payout_account_id,payout_gst_cents,payout_transfer_id,payout_transferred_at' : ''})
      values(${q(id)},${q(journey)},${q(best)},'Synthetic extra panel repair',10000,12650,${quote(status)},${mid},${quote(payment)},'pi_${token}',${mid},${partial ?? 'null'}
        ${payment === 'refunded' ? `,'stripe_dashboard',${mid}` : ''}${payout ? `,'transferred','acct_dashboard',1000,'tr_${token}',${mid}` : ''})`);
  };
  extra(free, { payout: true });
  assert.deepEqual(moved(), { customers_paid_cents: 12650, payments: 1, extras_paid_cents: 12650, technicians_paid_cents: 11000, kept_cents: 1650, gst_cents: 150 }, 'the same job, so jobs paid out stays');
  assert.equal(last.technicians.find(item => item.name === 'Dashboard best').value_cents, 4 * 25300 + 12650);
  extra(free, { payment: 'refunded' });
  assert.deepEqual(moved(), { customers_paid_cents: 12650, payments: 1, extras_paid_cents: 12650, refunded_cents: 12650, refunds: 1 });
  const { waiting: todo } = last;
  extra(half, { status: 'closed', partial: 2650 });
  assert.deepEqual(moved(), { customers_paid_cents: 12650, payments: 1, extras_paid_cents: 12650, refunded_cents: 2650, refunds: 1, held_now_cents: 10000 });
  assert.deepEqual(last.waiting, { ...todo, extras_to_refund: todo.extras_to_refund + 1 }, 'paid too late: staff must refund it');
  sql(`update public.care_journeys set completion_review_state='confirmed' where id=${q(free)}`);
  assert.equal(read('last_month').waiting.payouts, todo.payouts);
  extra(free);
  assert.equal(read('last_month').waiting.payouts, todo.payouts + 1, 'the technician is still owed for the extra');
}
