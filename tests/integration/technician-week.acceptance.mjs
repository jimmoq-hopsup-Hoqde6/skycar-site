import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { publishAvailability, tomorrowAt, weekOf } from './availability-fixture.mjs';

// 20270214090000: the technician's week, with what each job pays. The amount must match what the payout sends.
export async function verifyTechnicianWeek({ sql, quote }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const last = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1) ?? '';
  const reject = (statement, code) => assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  const today = sql("select (clock_timestamp() at time zone 'Australia/Adelaide')::date");
  const day = n => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10);
  const HOME = '5171';
  const technician = name => {
    const user = randomUUID(), expert = randomUUID();
    sql(`insert into auth.users(id) values(${q(user)}); insert into public.user_roles(user_id,role) values(${q(user)},'technician');
      insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until,job_types)
        values(${q(expert)},${quote(name)},'Synthetic week technician',array['repair'],array['${HOME}'],current_date+400,array['paint']);
      insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)});`);
    return { user, expert };
  };
  const me = technician('Week studio'), other = technician('Other studio');
  sql(publishAvailability(quote, me.user, weekOf('08:00', '16:00')));
  const week = (date = day(1), reserve = false, who = me) => JSON.parse(last(`select public.care_technician_week(${q(who.user)},${date ? quote(date) : 'null'},${reserve})`));
  const on = (n, reserve) => week(day(n), reserve).days.find(item => item.date === day(n));
  const pay = reserve => { const job = on(1, reserve).jobs[0]; return [job.pay_cents, job.paid]; };

  for (const role of ['anon', 'authenticated'])
    for (const fn of ['care_technician_week_jobs(uuid)', 'care_technician_job_pay(uuid,uuid[],boolean)', 'care_technician_pay_terms(uuid,boolean)', 'care_technician_week(uuid,date,boolean)'])
      assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute')`), 'f', `${role} ${fn}`);
  reject(service('select public.care_technician_week(gen_random_uuid())'), 'FORBIDDEN');
  for (const far of [day(600), day(-400)]) reject(service(`select public.care_technician_week(${q(me.user)},${quote(far)})`), 'VALIDATION_FAILED');

  // ---- An empty week runs Monday to Sunday and holds today. ----
  const now = week(null);
  assert.equal(now.today, today); assert.equal(now.days.length, 7); assert.equal(new Date(now.monday).getUTCDay(), 1);
  assert.ok(now.days.some(item => item.date === today));
  assert.deepEqual([now.published, now.requests, now.untimed, now.terms], [true, 0, [], { gst: null, ready: false, reserve_percent: null }]);
  assert.deepEqual(on(1), { date: day(1), works: true, open: [{ starts: '08:00', ends: '16:00' }], blocks: [], jobs: [] });
  assert.deepEqual(week(day(-7)).days.flatMap(item => item.open), [], 'nothing is free in the past');

  // ---- From a request to a booking. ----
  const id = randomUUID(), key = randomUUID();
  sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},${q(key)},repeat('c',64),
    ${quote(JSON.stringify({ name: 'Week Guest', email: 'guest@example.com', phone: '0400000000', suburb: 'Norwood', postcode: HOME, vehicle: 'Synthetic Mazda', service: 'repair', description: 'Synthetic bumper scratch', preferred_window: 'flexible', consent: true }))})`);
  assert.ok(JSON.parse(last(`select public.care_dispatch_job(${q(id)},array['paint'])`)).asked >= 1);
  assert.equal(week().requests, 1, 'a customer is waiting for a price');
  sql(service(`select public.care_technician_job_command(${q(me.user)},gen_random_uuid(),'quote',${q(id)},jsonb_build_object('scope_summary','Repaint the scratched bumper','total_price_cents',65000,'expires_at',${tomorrowAt(7)},'starts_at',${tomorrowAt(9)},'ends_at',${tomorrowAt(12)}))`));
  const shown = { id, service: 'repair', needs: ['paint'], package: null, vehicle: 'Synthetic Mazda', starts: '09:00', ends: '12:00' };
  assert.deepEqual(on(1).jobs, [{ ...shown, kind: 'offered', place: HOME, pay_cents: null, paid: null }], 'an offer has no pay and no suburb');
  assert.equal(week().requests, 0);
  assert.equal(on(1).open.length, 1, 'an offer does not hold the time');
  const offer = sql(`select id from public.care_reviewed_quotes where journey_id=${q(id)} and status='issued'`);
  sql(service(`select public.care_journey_command('select_quote',${q(id)},null,${q(key)},gen_random_uuid(),jsonb_build_object('quote_id',${quote(offer)},'address','1 Synthetic Street'))`));
  assert.deepEqual(on(1).jobs, [{ ...shown, kind: 'requested', place: HOME, pay_cents: 65000, paid: 'waiting' }]);
  sql(`update public.care_journeys set starts_at=null,ends_at=null where id=${q(id)}`);
  assert.deepEqual([on(1).jobs, week().untimed], [[], [id]]);
  sql(`update public.care_journeys set state='scheduled',starts_at=${tomorrowAt(9)},ends_at=${tomorrowAt(12)} where id=${q(id)}`);
  assert.deepEqual(on(1).jobs, [{ ...shown, kind: 'booked', place: 'Norwood', pay_cents: 65000, paid: 'waiting' }]);
  assert.deepEqual(on(1).open, [{ starts: '08:00', ends: '09:00' }, { starts: '12:00', ends: '16:00' }]);
  assert.deepEqual(week(day(1), false, other).days.flatMap(item => item.jobs), [], 'nobody else sees it');
  assert.ok(!/Week Guest|0400000000|Synthetic Street/.test(JSON.stringify(week())), 'no name, phone or address');

  // ---- What it pays: their own price, GST when they charge it, extra work, and less what the reserve keeps. ----
  const payment = randomUUID(), extra = randomUUID();
  sql(`insert into public.care_payments(id,journey_id,quote_id,amount_cents,status,held_at,stripe_payment_intent_id,stripe_checkout_session_id)
    values(${q(payment)},${q(id)},${q(offer)},82225,'held',now(),'pi_week1','cs_test_week1')`);
  assert.deepEqual(pay(), [65000, 'held']);
  sql(`insert into public.care_payout_accounts(expert_id,stripe_account_id,gst_registered,payouts_enabled) values(${q(me.expert)},'acct_week1',true,true)`);
  assert.deepEqual(pay(), [71500, 'held']);
  assert.deepEqual(week().terms, { gst: true, ready: true, reserve_percent: null });
  sql(`insert into public.care_extra_work(id,journey_id,expert_id,description,technician_price_cents,total_price_cents,status) values(${q(extra)},${q(id)},${q(me.expert)},'Second scratch on the door',10000,12650,'sent')`);
  assert.deepEqual(pay(), [71500, 'held'], 'extra work counts once the customer has paid for it');
  sql(`update public.care_extra_work set status='approved',answered_at=now(),payment_status='held',paid_at=now(),stripe_payment_intent_id='pi_week2' where id=${q(extra)}`);
  assert.deepEqual(pay(), [82500, 'held']);
  assert.deepEqual(pay(true), [82500, 'held'], 'nothing is kept without an agreement');
  sql(`insert into public.care_reserve_agreements(expert_id,percent,cap_cents,agreed_by) values(${q(me.expert)},10,100000,${q(me.user)})`);
  assert.deepEqual([pay(), pay(true), week(day(1), true).terms.reserve_percent], [[82500, 'held'], [74250, 'held'], 10]);
  sql(`update public.care_reserve_agreements set cap_cents=5000 where expert_id=${q(me.expert)}`);
  assert.deepEqual(pay(true), [77500, 'held'], 'never more than what arrives, near the cap');

  // ---- The real payout, and a refund. ----
  sql(`update public.care_journeys set state='completed' where id=${q(id)}`);
  const payout = randomUUID();
  sql(`insert into public.care_payouts(id,payment_id,journey_id,expert_id,stripe_account_id,technician_price_cents,gst_cents,amount_cents,status,stripe_transfer_id,transferred_at)
      values(${q(payout)},${q(payment)},${q(id)},${q(me.expert)},'acct_week1',65000,6500,71500,'transferred','tr_week1',now());
    insert into public.care_reserve_holds(expert_id,journey_id,payout_id,amount_cents) values(${q(me.expert)},${q(id)},${q(payout)},5000);
    update public.care_extra_work set payout_status='transferred',payout_account_id='acct_week1',payout_gst_cents=1000,payout_transfer_id='tr_week2',payout_transferred_at=now() where id=${q(extra)}`);
  assert.deepEqual([on(1).jobs[0].kind, ...pay()], ['done', 77500, 'sent'], 'what was sent, less what was kept');
  assert.equal(on(1).open.length, 1, 'finished early: the time is free again');
  sql(`insert into public.care_work_problems(journey_id,round,details,status,starts_at,ends_at) values(${q(id)},1,'Synthetic fix visit','booked',${tomorrowAt(13)},${tomorrowAt(14)})`);
  assert.deepEqual(on(1).jobs.map(job => [job.kind, job.pay_cents]), [['done', 77500], ['fix', null]], 'a fix visit is never counted twice');
  sql(`delete from public.care_reserve_holds where payout_id=${q(payout)}; delete from public.care_payouts where id=${q(payout)};
    update public.care_payments set status='refunded',refunded_at=now(),refund_source='stripe_dashboard',stripe_refund_id='re_week1',refund_reason='Synthetic refund' where id=${q(payment)}`);
  assert.deepEqual(pay(), [null, null], 'money going back to the customer is never shown as pay');

  // ---- With the 24-hour service installed (20270213090000), its offered times and extra are read too. ----
  const standIn = /^t$/.test(sql("select to_regclass('public.care_quote_times') is null"));
  if (standIn) {
    sql(`create table public.care_quote_times(quote_id uuid,starts_at timestamptz,ends_at timestamptz); grant select on public.care_quote_times to service_role;
      alter table public.care_reviewed_quotes add column rush_cents integer not null default 0;`);
    try {
      sql(`delete from public.care_work_problems where journey_id=${q(id)}; update public.care_payments set status='held',refunded_at=null,refund_source=null,stripe_refund_id=null,refund_reason=null where id=${q(payment)}`);
      sql(`alter table public.care_reviewed_quotes disable trigger user; update public.care_reviewed_quotes set rush_cents=5000 where id=${q(offer)}; alter table public.care_reviewed_quotes enable trigger user`);
      assert.deepEqual(pay(), [88000, 'held'], '$650 and $50 and $100, each with GST');
      sql(`alter table public.care_reviewed_quotes disable trigger user; update public.care_reviewed_quotes set status='issued',expires_at=now()+interval '3 days',starts_at=null,ends_at=null where id=${q(offer)}; alter table public.care_reviewed_quotes enable trigger user;
        update public.care_journeys set state='quotes_ready',expert_id=null,selected_quote_id=null,starts_at=null,ends_at=null where id=${q(id)};
        insert into public.care_quote_times values(${q(offer)},${tomorrowAt(13)},${tomorrowAt(15)})`);
      assert.ok(on(1).jobs.some(job => job.kind === 'offered' && job.starts === '13:00'));
    } finally { sql('drop table public.care_quote_times; alter table public.care_reviewed_quotes drop column rush_cents'); }
  }
}
