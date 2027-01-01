import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tomorrowAt, weekOf, publishAvailability } from './availability-fixture.mjs';

// 20270223090000_care_book_free_time.sql (D-056): a free time is booked at once and held for an hour until it is paid.
export async function verifyBookFreeTime({ sql, quote, result }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const last = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1) ?? '';
  const refused = (statement, code) => assert.throws(() => last(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  for (const role of ['anon', 'authenticated']) {
    assert.equal(sql(`select has_table_privilege('${role}','public.care_time_holds','select')`), 'f');
    assert.equal(sql(`select count(*) from pg_proc where pronamespace='public'::regnamespace and proname in ('care_time_hold','care_time_held_until','care_time_book','care_time_hold_paid',
      'care_time_hold_checkout_guard','care_time_unpaid','care_time_release') and has_function_privilege('${role}',oid,'execute')`), '0', role);
  }

  const run = randomUUID().slice(0, 8), user = randomUUID(), expert = randomUUID(), admin = randomUUID();
  sql("alter table auth.users add column if not exists email varchar(255)");
  sql(`insert into auth.users(id,email) values(${q(user)},'free-time@technician.test'),(${q(admin)},'free-time@admin.test');
    insert into public.user_roles(user_id,role) values(${q(user)},'technician'),(${q(admin)},'admin');
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until,active,job_types)
      values(${q(expert)},'Free time technician','Synthetic free time technician',array['repair'],array['5173'],current_date+60,true,array['paint','pdr','wheels']);
    insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)});`);
  sql(publishAvailability(quote, user, weekOf('08:00', '17:00')));
  const chosen = () => {
    const id = randomUUID(), key = randomUUID(), payload = { name: 'Free Guest', email: 'guest@free.test', phone: '0400000000', suburb: 'Synthetic', postcode: '5173', vehicle: 'Synthetic Mazda', service: 'repair', description: 'Synthetic bumper scratch', preferred_window: 'flexible', consent: true };
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},${q(key)},repeat('e',64),${quote(JSON.stringify(payload))})`);
    last(`select public.care_technician_admin_command(${q(admin)},gen_random_uuid(),'invite_technician',${q(id)},${quote(JSON.stringify({ expert_id: expert }))}::jsonb)`);
    const price = JSON.parse(last(`select public.care_technician_job_command(${q(user)},gen_random_uuid(),'quote',${q(id)},'{"scope_summary":"Repair: Front bumper.","total_price_cents":50000}')`)).quote_id;
    last(`select public.care_journey_command('select_quote',${q(id)},null,${q(key)},gen_random_uuid(),${quote(JSON.stringify({ quote_id: price, address: '1 Test Street' }))}::jsonb)`);
    return { id, key, price };
  };
  const book = (job, from, to, tap = randomUUID(), key = job.key) => `select public.care_time_book(null,${q(key)},${q(job.id)},${q(tap)},${from},${to})`;
  const row = job => sql(`select concat_ws(',',state,starts_at is not null,expert_id is not null,selected_quote_id is not null) from public.care_journeys where id=${q(job.id)}`);
  const emails = job => sql(`select coalesce(string_agg(kind,',' order by kind),'') from public.care_journey_notifications where journey_id=${q(job.id)} and status='pending' and kind in ('booking_confirmed','cleaning_booked','booking_released')`);
  const age = (job, minutes) => sql(`update public.care_time_holds set booked_at=booked_at-interval '${minutes} minutes' where journey_id=${q(job.id)}`);
  const unpaid = () => sql(service('select journey_id from public.care_time_unpaid(50)')).split('\n').filter(Boolean);
  const release = (job, session) => last(`select public.care_time_release(${q(job.id)},${session ? quote(session) : 'null'})`);
  const pay = job => JSON.parse(last(`select to_jsonb(p) from public.care_payment_start(${q(job.id)}) p`));
  const attach = (payment, session) => `select public.care_payment_attach_session(${q(payment.payment_id)},${quote(session)})`;

  // ---- Only the customer, and only a time that is really free. ----
  const first = chosen(), tap = randomUUID();
  refused(book(first, tomorrowAt(9), tomorrowAt(12), randomUUID(), randomUUID()), 'NOT_FOUND');
  refused(book(first, tomorrowAt(15), tomorrowAt(18)), 'SLOT_UNAVAILABLE');
  refused(book(first, tomorrowAt(6), tomorrowAt(9)), 'SLOT_UNAVAILABLE');
  refused(book(first, "clock_timestamp()+interval '90 minutes'", "clock_timestamp()+interval '150 minutes'"), 'SLOT_UNAVAILABLE');
  assert.equal(row(first), 'booking_requested,f,t,t'); assert.equal(sql(`select count(*) from public.care_time_offers where journey_id=${q(first.id)}`), '0', 'a refusal leaves nothing behind');
  // A time they suggested themselves doesn't stand in the way of a free one.
  last(`select public.care_time_offer('customer',null,${q(first.key)},${q(first.id)},gen_random_uuid(),${tomorrowAt(19)},${tomorrowAt(21)})`);

  // ---- Two customers tap the same time, and one of them twice. ----
  const second = chosen();
  const race = await Promise.all([result(service(book(first, tomorrowAt(9), tomorrowAt(12), tap))), result(service(book(second, tomorrowAt(9), tomorrowAt(12), randomUUID())))]);
  assert.equal(race.filter(item => !item.error).length, 1); assert.ok(race.find(item => item.error).output.includes('SLOT_UNAVAILABLE'));
  const [winner, loser] = race[0].error ? [second, first] : [first, second];
  const again = randomUUID(); assert.equal(last(book(loser, tomorrowAt(13), tomorrowAt(16), again)), 't'); assert.equal(last(book(loser, tomorrowAt(13), tomorrowAt(16), again)), 'f', 'sent twice, booked once');
  assert.equal(row(winner), 'scheduled,t,t,t'); assert.equal(row(loser), 'scheduled,t,t,t');
  assert.equal(emails(winner), '', 'nobody is told before it is paid');
  assert.equal(last(`select public.care_time_held_until(${q(winner.id)}) between clock_timestamp()+interval '59 minutes' and clock_timestamp()+interval '60 minutes'`), 't');
  assert.deepEqual(unpaid(), []); assert.equal(release(winner, null), 'f', 'not before the hour is over');

  // ---- Paid: both are told, and the time stays. ----
  const paid = pay(winner); last(attach(paid, `cs_test_freepaid${run}`));
  assert.equal(last(`select public.care_payment_mark_held(${q(paid.payment_id)},'cs_test_freepaid${run}','pi_freepaid${run}',${paid.amount_cents},'aud')`), 'held');
  assert.equal(emails(winner), 'booking_confirmed,cleaning_booked'); age(winner, 90);
  assert.equal(last(`select public.care_time_held_until(${q(winner.id)}) is null`), 't'); assert.equal(release(winner, `cs_test_freepaid${run}`), 'f');

  // ---- Someone else was asked to pay: an hour after their link is over. ----
  last(`select public.care_payer_link_create(${q(loser.id)},'Anna',repeat('b',64))`); age(loser, 90);
  assert.deepEqual(unpaid(), []); last(`select public.care_payer_link_end(${q(loser.id)})`); assert.deepEqual(unpaid(), [], 'an hour to pay it themselves');
  sql(`update public.care_payer_links set created_at=created_at-interval '2 hours', ended_at=ended_at-interval '61 minutes' where journey_id=${q(loser.id)}`); age(loser, 60);
  assert.deepEqual(unpaid(), [loser.id]);

  // ---- Not paid: the time opens again, and the customer keeps the technician and the price. ----
  const late = pay(loser); last(attach(late, `cs_test_freelate${run}`));
  assert.equal(release(loser, null), 'f', 'a checkout the server has not closed keeps the time');
  assert.equal(release(loser, `cs_test_freelate${run}`), 't'); assert.equal(release(loser, `cs_test_freelate${run}`), 'f');
  assert.equal(row(loser), 'booking_requested,f,t,t'); assert.equal(emails(loser), 'booking_released');
  assert.equal(sql(`select count(*) from public.care_waits where journey_id=${q(loser.id)} and kind='booking'`), '0', 'nobody is chased: it is the customer’s turn');
  refused(attach(late, `cs_test_freeafter${run}`), 'INVALID_TRANSITION');
  sql(`update public.care_journey_notifications set available_at='2000-01-01' where journey_id=${q(loser.id)} and kind='booking_released'`);
  assert.equal(last(`select email from public.care_claim_journey_notifications(1) where kind='booking_released'`), 'guest@free.test');
  // The same time can be booked again, with a new hour and a new checkout.
  assert.equal(last(book(loser, tomorrowAt(13), tomorrowAt(16))), 't'); last(attach(pay(loser), `cs_test_freeagain${run}`)); assert.equal(row(loser), 'scheduled,t,t,t');

  // ---- A time tapped together with the price has the same hour. A time the technician agreed to by hand has none. ----
  const hand = chosen(), offer = randomUUID();
  last(`select public.care_time_offer('customer',null,${q(hand.key)},${q(hand.id)},${q(offer)},${tomorrowAt(18)},${tomorrowAt(20)})`);
  last(`select public.care_time_accept('technician',${q(user)},null,${q(hand.id)},${q(offer)})`);
  assert.equal(last(`select public.care_time_held_until(${q(hand.id)}) is null`), 't'); assert.equal(emails(hand), 'booking_confirmed');
}
