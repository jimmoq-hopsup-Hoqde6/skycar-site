import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// 20270211100000: one surprise reward for a customer who has spent enough.
export function verifyCustomerRewards({ sql, quote }) {
  const service = statement => sql(`begin; set local role service_role; ${statement}; commit;`).split('\n').filter(Boolean).at(-1);
  const reject = (statement, code) => assert.throws(() => service(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  for (const role of ['anon', 'authenticated', 'service_role']) for (const action of ['select', 'insert', 'update', 'delete'])
    assert.equal(sql(`select has_table_privilege('${role}','public.customer_rewards','${action}')`), 'f');
  for (const fn of ['customer_spent_cents(uuid)', 'customer_bonus(uuid)', 'customer_reward_total(uuid)', 'customer_reward(uuid,jsonb,integer)', 'customer_reward_friends()', 'customer_reward_list(uuid)', 'customer_reward_sent(uuid,uuid,timestamptz)'])
    for (const role of ['anon', 'authenticated']) assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute')`), 'f', fn);

  const user = role => { const id = randomUUID(); sql(`insert into auth.users(id) values(${quote(id)}); delete from public.user_roles where user_id=${quote(id)}; insert into public.user_roles(user_id,role) values(${quote(id)},${quote(role)})`); return id; };
  const admin = user('admin'), one = user('customer'), two = user('customer'), worker = user('technician'), expert = randomUUID(), vehicle = randomUUID();
  sql(`insert into public.vehicles(id,owner_id,make,model) values(${quote(vehicle)},${quote(one)},'Kia','Reward');
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${quote(expert)},'Reward studio','Synthetic reward technician',array['repair'],array['5000'],current_date+60)`);
  // cents is what the customer pays by card, credit what was taken off for them.
  const job = (cents, { paid = true, review = 'confirmed', state = 'completed', guestOf, credit = 0 } = {}) => {
    const id = randomUUID(), offer = randomUUID(), token = id.replaceAll('-', ''), kind = guestOf === undefined ? 'account' : 'guest';
    sql(kind === 'account' ? `insert into public.care_requests(id,customer_id,vehicle_id,service,description,preferred_window,next_update_at,escalation_minutes,service_postcode,service_postcode_source)
        values(${quote(id)},${quote(one)},${quote(vehicle)},'repair','Synthetic reward scratch','flexible',now()+interval '1 hour',30,'5000','submit')`
      : `insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},gen_random_uuid(),repeat('f',64),'{"service":"repair"}')`);
    sql(`insert into public.care_journeys(id,${kind}_request_id,expert_id,state,starts_at,ends_at) values(${quote(id)},${quote(id)},${quote(expert)},'${state}',now()-interval '3 hours',now()-interval '1 hour');
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        select ${quote(offer)},id,expert_id,'Reward studio','Repairer','Bumper scratch repair',20000,'selected',starts_at,starts_at,ends_at from public.care_journeys where id=${quote(id)};
      update public.care_journeys set selected_quote_id=${quote(offer)}${review ? `,completion_review_state=${quote(review)}` : ''} where id=${quote(id)}`);
    if (paid) sql(`insert into public.care_payments(journey_id,quote_id,amount_cents,credit_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at) values(${quote(id)},${quote(offer)},${cents},${credit},'held','cs_test_${token}','pi_${token}',now())`);
    if (guestOf) sql(`insert into public.care_guest_owners(request_id,user_id,mine) values(${quote(id)},${quote(guestOf)},true)`);
    return { id, token };
  };
  const own = who => JSON.parse(service(`select public.customer_reward(${quote(who)})`));
  const points = who => { const { total_cents, bonus } = own(who); return [total_cents, bonus.cars, bonus.friends]; };
  const address = { name: 'Sam Example', street: '1 Test Street', suburb: 'Adelaide', state: 'SA', postcode: '5000' };
  const ask = (who, where = address) => `select public.customer_reward(${quote(who)},${quote(JSON.stringify(where))}::jsonb)`;
  const list = () => JSON.parse(service(`select public.customer_reward_list(${quote(admin)})`));
  const sent = (item, actor = admin) => `select public.customer_reward_sent(${quote(actor)},${quote(item.person_id)},${quote(item.asked_at)})`;

  // Not paid, not confirmed, not finished, or somebody else's: none of these count, and credit isn't money spent.
  job(100000, { credit: 5000 }); job(90000, { paid: false }); job(90000, { review: 'awaiting_review' }); job(90000, { state: 'scheduled', review: null }); job(90000, { guestOf: null }); job(7000, { guestOf: two });
  assert.deepEqual(own(one), { total_cents: 100000, from_cents: 0, target_cents: 200000, close_cents: 150000, earned: false, address: null, sent_at: null, previous_sent_at: null, needs_garage: false,
    bonus: { car_points: 50, cars_max: 2, cars: 0, friend_points: 250, friends: 0 },
    friends_gift: { needed: 5, friends: 0, earned: false, address: null, sent_at: null } });
  assert.deepEqual([own(two).total_cents, own(two).needs_garage], [7000, true], 'no car yet, and what was spent is kept');
  // A booking added to the Garage and extra work count, less what was given back.
  const added = job(80000, { guestOf: one });
  sql(`insert into public.care_extra_work(id,journey_id,expert_id,description,technician_price_cents,total_price_cents,status,answered_at,payment_status,stripe_checkout_session_id,stripe_payment_intent_id,paid_at)
      values(gen_random_uuid(),${quote(added.id)},${quote(expert)},'Second scratch on the same door',20000,25300,'approved',now(),'held','cs_test_x${added.token}','pi_x${added.token}',now());
    update public.care_payments set partial_refunded_cents=5301, partial_refund_noted_at=now() where journey_id=${quote(added.id)}`);
  assert.deepEqual([own(one).total_cents, own(one).earned], [199999, false]); reject(ask(one), 'NOT_EARNED');
  const last = job(1); assert.equal(own(one).earned, true); assert.deepEqual(list(), [], 'nothing to do before there is an address');

  const archive = on => sql(`update public.vehicles set archived_at=${on ? 'now()' : 'null'} where id=${quote(vehicle)}`);
  archive(true); assert.equal(own(one).needs_garage, true); reject(ask(one), 'NOT_EARNED'); archive(false);
  service(ask(one)); service(ask(one));
  archive(true); assert.equal(own(one).needs_garage, false, 'a reward with an address stays open without a car');
  const [first] = list(); assert.deepEqual([first.address, first.name, first.total_cents], [address, 'Sam Example', 200000]);
  service(ask(one, { ...address, street: '2 Other Street' })); reject(sent(first), 'ADDRESS_CHANGED');
  service(`select public.care_refund_sync('pi_${last.token}','[{"id":"re_${last.token}","status":"succeeded","amount":1,"attempt":null}]'::jsonb)`);
  assert.deepEqual([own(one).total_cents, own(one).earned], [199999, true], 'a refund after that takes nothing back');
  const [second] = list();
  for (const who of [one, worker, randomUUID()]) { reject(sent(second, who), 'FORBIDDEN'); reject(`select public.customer_reward_list(${quote(who)})`, 'FORBIDDEN'); }
  for (const who of [worker, admin]) reject(`select public.customer_reward(${quote(who)})`, 'FORBIDDEN');
  service(sent(second)); service(sent(second));
  const [done] = list(); assert.deepEqual([done.address, done.name], [null, 'Customer'], 'the address and name are gone'); assert.ok(done.sent_at);
  assert.equal(sql(`select count(*) from public.audit_events where action='customer_reward.sent' and resource_id=${quote(one)}`), '1');
  reject(ask(one), 'ALREADY_SENT'); assert.ok(own(one).sent_at);

  // ---- Bonus points ----
  const car = (plate, id = randomUUID()) => { sql(`insert into public.vehicles(id,owner_id,make,model,registration) values(${quote(id)},${quote(two)},'Kia','Bonus',${plate ? quote(plate) : 'null'})`); return id; };
  car(null); assert.deepEqual(points(two), [7000, 0, 0], 'the first car sets up the Garage');
  car(null); assert.deepEqual(points(two), [7000, 0, 0], 'an extra car needs its plate');
  const extra = car('TST 001'); assert.deepEqual(points(two), [12000, 1, 0]);
  car('tst-001'); assert.deepEqual(points(two), [12000, 1, 0], 'a plate counts once');
  sql(`update public.vehicles set archived_at=now() where id=${quote(extra)}`); car('TST001'); assert.deepEqual(points(two), [12000, 1, 0], 'removing and adding it again gives nothing');
  car('TST002'); car('TST003'); assert.deepEqual(points(two), [17000, 2, 0], 'two at most');
  const friend = job(60000, { guestOf: null }), used = randomUUID(), earned = randomUUID();
  sql(`insert into public.care_credits(id,kind,owner_user_id,amount_cents,expires_at) values(${quote(used)},'referral_friend',null,2000,now()+interval '1 year'),(${quote(earned)},'referral_reward',${quote(two)},2500,now()+interval '1 year');
    insert into public.care_referrals(journey_id,referrer_user_id,friend_credit_id) values(${quote(friend.id)},${quote(two)},${quote(used)})`);
  assert.deepEqual(points(two), [17000, 2, 0], 'not before the friend’s job is confirmed');
  sql(`update public.care_referrals set settled_at=now(),reward_credit_id=${quote(earned)} where journey_id=${quote(friend.id)}`); assert.deepEqual(points(two), [42000, 2, 1]);
  sql(`update public.care_referrals set reward_credit_id=null where journey_id=${quote(friend.id)}`); assert.deepEqual(points(two), [42000, 2, 1], 'also without a discount for it');
  assert.match(service(`select public.care_refund_sync('pi_${friend.token}',jsonb_build_array(jsonb_build_object('id','re_${friend.token}','status','succeeded','amount',60000)))`), /refunded/); assert.deepEqual(points(two), [17000, 2, 0], 'the friend got their money back');
  const plated = randomUUID(); sql(`insert into public.vehicles(id,owner_id,make,model,registration) values(${quote(plated)},${quote(worker)},'Kia','One','TST009')`);
  assert.equal(sql(`select public.customer_bonus(${quote(worker)})->>'cars'`), '0', 'one car with a plate is the first car');
  reject(sent({ person_id: two, asked_at: done.asked_at }), 'NOT_FOUND');

  // ---- The second surprise, for five friends ----
  const gift = who => own(who).friends_gift, askTwo = (who, where = address, which = 2) => `select public.customer_reward(${quote(who)},${quote(JSON.stringify(where))}::jsonb,${which})`;
  const refer = cents => { const made = job(cents, { guestOf: null }); sql(`insert into public.care_credits(id,kind,owner_user_id,amount_cents,expires_at) values(${quote(made.id)},'referral_friend',null,2000,now()+interval '1 year');
    insert into public.care_referrals(journey_id,referrer_user_id,friend_credit_id,settled_at) values(${quote(made.id)},${quote(two)},${quote(made.id)},now())`); return made; };
  const friends = [9000, 9000, 9000, 9000].map(refer);
  assert.deepEqual([gift(two).friends, gift(two).earned], [4, false], 'the refunded friend doesn’t count'); reject(askTwo(two), 'NOT_EARNED');
  friends.push(refer(9000)); assert.deepEqual([gift(two).friends, gift(two).earned], [5, true]);
  assert.deepEqual([own(two).total_cents, own(two).earned], [142000, false], 'on top of the points, and separate from the bar'); reject(ask(two), 'NOT_EARNED');
  for (const which of [0, 3, 'null']) reject(askTwo(two, address, which), 'VALIDATION_FAILED');
  service(askTwo(two)); assert.deepEqual([gift(two).address, own(two).address], [address, null]);
  const giveBack = made => service(`select public.care_refund_sync('pi_${made.token}',jsonb_build_array(jsonb_build_object('id','re_${made.token}','status','succeeded','amount',9000)))`);
  giveBack(friends[0]); assert.deepEqual([gift(two).friends, gift(two).earned], [4, true], 'a refund after that takes nothing back');
  const due = list().find(item => !item.sent_at); assert.deepEqual([due.person_id, due.gift], [two, 2]);
  service(askTwo(two, { ...address, street: '2 Other Street' })); reject(sent(due), 'ADDRESS_CHANGED');
  service(sent(list().find(item => !item.sent_at))); assert.ok(gift(two).sent_at); assert.equal(own(two).sent_at, null); reject(askTwo(two), 'ALREADY_SENT');
  // Both can be waiting at once, and each is marked on its own.
  for (let n = 0; n < 3; n++) refer(9000);
  sql(`update public.vehicles set archived_at=now() where owner_id=${quote(two)}`); job(50000, { guestOf: two });
  assert.equal(own(two).earned, true); reject(ask(two), 'NOT_EARNED'); car('TST010'); service(ask(two)); assert.deepEqual([own(two).address, gift(two).address], [address, null]);
  service(sent(list().find(item => !item.sent_at))); assert.ok(own(two).sent_at); assert.equal(list().length, 3);
}
