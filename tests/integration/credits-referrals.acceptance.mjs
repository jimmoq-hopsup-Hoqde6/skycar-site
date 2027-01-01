import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// 20270104080000_care_credits.sql, 20270105090000_care_referrals.sql and 20270118090000_care_referral_amounts.sql. Disposable database only.
export async function verifyCreditsAndReferrals({ sql, quote, result }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const call = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1);
  const json = statement => JSON.parse(call(statement));
  const reject = (statement, code) => assert.throws(() => sql(service(statement)), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  sql('alter table auth.users add column if not exists email text');

  // ---- Access: no browser role can read or run any of it, and the server only gets the calls it needs. ----
  for (const table of ['care_credits', 'care_booking_credits', 'care_referral_codes', 'care_referrals']) {
    for (const role of ['anon', 'authenticated', 'service_role']) assert.equal(sql(`select has_table_privilege('${role}','public.${table}','select')`), 'f');
  }
  const runnable = role => sql(`select coalesce(string_agg(p.proname,',' order by p.proname),'') from pg_proc p where p.pronamespace='public'::regnamespace
    and (p.proname like 'care_credit%' or p.proname like 'care_referral%') and has_function_privilege('${role}',p.oid,'execute')`);
  assert.equal(runnable('anon'), ''); assert.equal(runnable('authenticated'), '');
  assert.equal(runnable('service_role'), 'care_credit_apply,care_credit_available,care_credit_remove,care_credit_summary,care_referral_enter,care_referral_overview');

  const expert = randomUUID();
  const expertRow = id => sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
    values(${q(id)},'Referral expert','Synthetic referral specialist',array['repair'],array['5000'],'2030-12-31')`);
  expertRow(expert);
  const user = (role = 'customer') => {
    const id = randomUUID();
    sql(`insert into auth.users(id,email) values(${q(id)},${quote(`${id}@skycar.example`)});insert into public.user_roles(user_id,role) values(${q(id)},${quote(role)}) on conflict do nothing`);
    return id;
  };
  let serial = 0;
  // A confirmed booking that hasn't been paid: signed in when `owner` is given, otherwise a guest.
  const booking = ({ owner, total = 40000, email = `guest${++serial}@skycar.example`, phone = `04${String(++serial).padStart(8, '0')}`, by = expert, state = 'scheduled' } = {}) => {
    const id = randomUUID(), proposal = randomUUID(), start = `now()+interval '${++serial} days'`;
    if (owner) {
      const vehicle = randomUUID();
      sql(`insert into public.vehicles(id,owner_id,make,model) values(${q(vehicle)},${q(owner)},'Mazda','3');
        insert into public.care_requests(id,customer_id,vehicle_id,service,description,preferred_window,escalation_minutes,next_update_at)
          values(${q(id)},${q(owner)},${q(vehicle)},'repair','Synthetic referral scratch','flexible',60,now()+interval '1 day');
        insert into public.care_journeys(id,account_request_id,state,customer_details) values(${q(id)},${q(id)},${quote(state)},jsonb_build_object('phone',${quote(phone)}))`);
    } else {
      sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},gen_random_uuid(),repeat('f',64),
          jsonb_build_object('name','Synthetic','email',${quote(email)},'phone',${quote(phone)},'service','repair','vehicle','Synthetic Mazda'));
        insert into public.care_journeys(id,guest_request_id,state) values(${q(id)},${q(id)},${quote(state)})`);
    }
    // An exact customer total: normally the database works it out from the technician's price and locks it.
    sql(`set session_replication_role=replica;insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${q(proposal)},${q(id)},${q(by)},'Referral expert','Synthetic','Synthetic referral quote',${total},'selected',${start},${start},${start}+interval '1 hour');
      update public.care_journeys set selected_quote_id=${q(proposal)},expert_id=${q(by)} where id=${q(id)}`);
    return id;
  };
  const enter = (journey, code) => `select public.care_referral_enter(${q(journey)},${quote(code)})`;
  const overview = (id, create = false) => json(`select public.care_referral_overview(${q(id)},${create})`);
  const startSql = journey => `select concat_ws(',',status,amount_cents) from public.care_payment_start(${q(journey)})`;
  const start = journey => call(startSql(journey));
  const summary = journey => { const s = json(`select public.care_credit_summary(${q(journey)})`); return [s.total_cents, s.card_cents, s.credits.map(c => `${c.kind}:${c.amount_cents}`).join()]; };
  const paymentId = journey => sql(`select id from public.care_payments where journey_id=${q(journey)}`);
  let stripe = 0;
  const pay = (journey, cents) => call(`select public.care_payment_mark_held(${q(paymentId(journey))},'cs_test_credit${++stripe}','pi_credit${stripe}',${cents},'aud')`);
  const confirm = journey => { for (const set of ["state='completed',completion_review_state='awaiting_review'", "completion_review_state='confirmed'"]) sql(`update public.care_journeys set ${set} where id=${q(journey)}`); };
  const refund = journey => {
    const [intent, cents] = sql(`select concat_ws(',',stripe_payment_intent_id,amount_cents) from public.care_payments where journey_id=${q(journey)}`).split(',');
    return call(`select public.care_refund_sync(${quote(intent)},jsonb_build_array(jsonb_build_object('id','re_${intent.slice(3)}','status','succeeded','amount',${cents})))`);
  };
  const credits = journey => sql(`select coalesce(string_agg(c.kind||':'||b.status,',' order by c.kind),'') from public.care_booking_credits b join public.care_credits c on c.id=b.credit_id where b.journey_id=${q(journey)}`);

  // ---- Without credit, a payment is the whole quote, as before. ----
  const plain = booking();
  assert.deepEqual(summary(plain), [40000, 40000, '']);
  assert.equal(start(plain), 'awaiting_payment,40000');
  assert.equal(json(`select coalesce(public.care_credit_summary(${q(randomUUID())}),'null'::jsonb)`), null);

  // ---- The referrer's code: only customers, made once, never confusable characters. ----
  const referrer = user();
  assert.equal(overview(referrer).code, null, 'looking does not make a code');
  const { code } = overview(referrer, true);
  const offer = overview(referrer);
  assert.deepEqual([offer.friend_cents, offer.min_total_cents, offer.reward_cents, offer.reward_min_total_cents], [2000, 20000, 2500, 25000]);
  assert.match(code, /^[A-HJKMNP-Z2-9]{8}$/);
  assert.equal(overview(referrer, true).code, code);
  reject(`select public.care_referral_overview(${q(randomUUID())},true)`, 'FORBIDDEN');

  // ---- A new friend's code, typed any way, doesn't change their price; the reward waits for the finished work. ----
  const friend = booking({ email: 'friend@skycar.example', phone: '0411 111 111' });
  reject(enter(friend, 'NOTACODE'), 'REFERRAL_CODE_UNKNOWN');
  reject(enter(friend, ''), 'REFERRAL_CODE_UNKNOWN');
  call(enter(friend, ` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `));
  call(enter(friend, code));
  assert.deepEqual(summary(friend), [40000, 40000, '']);
  assert.equal(overview(referrer).friends_waiting, 0, 'not paid yet');
  assert.equal(start(friend), 'awaiting_payment,40000');
  assert.equal(pay(friend, 40000), 'held');
  assert.equal(credits(friend), '');
  reject(enter(friend, code), 'INVALID_TRANSITION');
  assert.equal(overview(referrer).friends_waiting, 1);
  assert.deepEqual(overview(referrer).rewards, []);
  assert.equal(sql(`select total_price_cents from public.care_reviewed_quotes where journey_id=${q(friend)}`), '40000', 'the technician’s quote is untouched');
  confirm(friend);
  let mine = overview(referrer);
  assert.equal(mine.friends_waiting, 0);
  assert.deepEqual([mine.friends_counted, mine.rewards], [1, []], 'points, and no money');
  assert.ok(!JSON.stringify(mine).includes('friend@'), 'friends are never named');

  // ---- What the quoting AI learns is the job's price, not the card amount. ----
  const lesson = sql(`select left(encode(sha256(convert_to('skycar-lesson:${friend}','UTF8')),'hex'),32)`);
  const before = sql(`select l from (select left(encode(sha256(convert_to('skycar-lesson:'||id::text,'UTF8')),'hex'),32) l from public.care_journeys) x where l < ${quote(lesson)} order by l desc limit 1`);
  const lessons = json(`select public.care_quoting_lessons(${before ? quote(before) : 'null'},200)`);
  assert.equal(lessons.find(l => l.lesson_id === lesson).customer_paid_cents, 40000);

  // ---- A friend who already had the $20 before referrals gave points only: it stays, and still earns the $25. ----
  const withOldCredit = (owner, total = 40000) => {
    const id = booking({ total }), credit = randomUUID();
    sql(`insert into public.care_credits(id,kind,amount_cents,min_total_cents,expires_at) values(${q(credit)},'referral_friend',2000,20000,now()+interval '1 year');
      insert into public.care_referrals(journey_id,referrer_user_id,friend_credit_id) values(${q(id)},${q(owner)},${q(credit)})`);
    call(`select public.care_credit_apply(${q(id)},${q(credit)})`);
    assert.deepEqual(summary(id), [total, total - 2000, 'referral_friend:2000']);
    assert.equal(start(id), `awaiting_payment,${total - 2000}`); assert.equal(pay(id, total), 'mismatch'); assert.equal(pay(id, total - 2000), 'held'); confirm(id);
    return id;
  };
  const early = withOldCredit(referrer);
  mine = overview(referrer);
  assert.deepEqual([mine.friends_counted, mine.rewards.map(x => [x.state, x.amount_cents])], [2, [['ready', 2500]]]);

  // ---- A $25 reward earned before 2027 comes off the referrer's next booking by itself, once, and only on a job big enough. ----
  const small = booking({ owner: referrer, total: 24999 }), next = booking({ owner: referrer, total: 60000 }), other = booking({ owner: referrer, total: 60000 });
  assert.deepEqual(summary(small), [24999, 24999, '']);
  assert.deepEqual(summary(next), [60000, 57500, 'referral_reward:2500']);
  assert.equal(start(next), 'awaiting_payment,57500');
  assert.deepEqual(summary(other), [60000, 60000, ''], 'set aside by the open checkout');
  sql(`update public.care_booking_credits set reserved_at=now()-interval '26 hours' where journey_id=${q(next)}`);
  assert.deepEqual(summary(other), [60000, 57500, 'referral_reward:2500'], 'an abandoned checkout lets go of it');
  sql(`update public.care_booking_credits set reserved_at=now() where journey_id=${q(next)}`);
  const reward = sql(`select id from public.care_credits where owner_user_id=${q(referrer)}`);
  sql(`update public.care_credits set expires_at=now()-interval '1 minute' where id=${q(reward)}`);
  assert.equal(start(next), 'awaiting_payment,57500', 'expiring during checkout does not change the price');
  assert.equal(pay(next, 57500), 'held');
  assert.equal(overview(referrer).rewards[0].state, 'used');

  // ---- A full refund gives it back with time to use it; the friend's refund does not touch a spent reward. ----
  assert.equal(refund(next), 'refunded');
  assert.equal(credits(next), 'referral_reward:returned');
  assert.equal(overview(referrer).rewards[0].state, 'ready');
  assert.equal(sql(`select expires_at > now()+interval '89 days' from public.care_credits where id=${q(reward)}`), 't');
  assert.deepEqual(summary(next), [60000, 57500, 'referral_reward:2500'], 'the refunded booking still shows what was paid');
  assert.equal(start(other), 'awaiting_payment,57500');
  assert.equal(pay(other, 57500), 'held');

  // ---- Not new: same email, phone or account as a paid booking. A refunded booking doesn't count. ----
  reject(enter(booking({ email: 'Friend+again@SKYCAR.example' }), code), 'REFERRAL_NOT_NEW');
  reject(enter(booking({ phone: '+61 411 111 111' }), code), 'REFERRAL_NOT_NEW');
  assert.equal(refund(friend), 'refunded');
  assert.equal(overview(referrer).friends_counted, 1, 'a refunded job no longer counts');
  assert.equal(refund(early), 'refunded');
  assert.equal(overview(referrer).rewards[0].state, 'used', 'a spent reward stays spent');
  const again = booking({ email: 'friend@skycar.example' });
  call(enter(again, code));
  assert.equal(summary(again)[1], 40000);

  // ---- Not yourself, and not a technician on their own job. ----
  reject(enter(booking({ owner: referrer }), code), 'REFERRAL_OWN_CODE');
  reject(enter(booking({ email: `${referrer}@skycar.example` }), code), 'REFERRAL_OWN_CODE');
  const known = booking({ owner: referrer, phone: '0422 222 222' });
  assert.ok(known);
  reject(enter(booking({ phone: '61422222222' }), code), 'REFERRAL_OWN_CODE');
  const technician = user(), theirs = randomUUID();
  expertRow(theirs);
  sql(`insert into public.user_roles(user_id,role) values(${q(technician)},'technician');insert into public.care_technician_accounts(expert_id,user_id) values(${q(theirs)},${q(technician)})`);
  const techCode = overview(technician, true).code;
  reject(enter(booking({ by: theirs }), techCode), 'REFERRAL_OWN_CODE');
  call(enter(booking(), techCode));

  // ---- One friend, two bookings with a code: only the first one paid for counts, whichever is finished first. ----
  const settled = id => sql(`select (settled_at is not null)||','||(reward_credit_id is not null) from public.care_referrals where journey_id=${q(id)}`);
  const host = user(), hostCode = overview(host, true).code;
  const twins = [1, 2].map(() => booking({ email: 'twin@skycar.example', phone: '0433333333' }));
  for (const twin of twins) call(enter(twin, hostCode));
  for (const twin of twins) { start(twin); assert.equal(pay(twin, 40000), 'held'); }
  assert.equal(overview(host).friends_waiting, 1);
  confirm(twins[1]); confirm(twins[0]);
  assert.deepEqual(twins.map(settled), ['true,false', 'false,false']);
  assert.deepEqual([overview(host).friends_waiting, overview(host).friends_counted], [0, 1]);

  // ---- A first job counts at any price. ----
  for (const total of [8900, 25000]) {
    const id = booking({ total }); call(enter(id, hostCode)); assert.equal(start(id), `awaiting_payment,${total}`); assert.equal(pay(id, total), 'held'); confirm(id);
    assert.equal(settled(id), 'true,false', String(total));
  }
  assert.deepEqual([overview(host).friends_counted, overview(host).rewards], [3, []]);

  // ---- One reward, two of the referrer's bookings at once: one discount. ----
  const sharer = user(); overview(sharer, true);
  const refer = () => withOldCredit(sharer);
  const first = refer();
  const pair = [booking({ owner: sharer, total: 60000 }), booking({ owner: sharer, total: 60000 })];
  const both = await Promise.all(pair.map(id => result(service(startSql(id)))));
  assert.deepEqual(both.map(r => r.value?.split('\n').filter(Boolean).at(-1)).sort(), ['awaiting_payment,57500', 'awaiting_payment,60000']);

  // ---- The friend's refund cancels an unspent reward. ----
  sql(`update public.care_booking_credits set reserved_at=now()-interval '26 hours' where status='reserved'`);
  refund(first);
  assert.equal(overview(sharer).rewards[0].state, 'cancelled');
  assert.deepEqual(summary(pair[0]), [60000, 60000, '']);

  // ---- Ten rewards a year. ----
  for (let n = 0; n < 11; n++) refer();
  mine = overview(sharer);
  assert.equal(mine.rewards.filter(r => r.state === 'ready').length, 10);
  assert.equal(mine.friends_waiting, 0);

  // ---- One referral credit per booking, even with ten ready. ----
  assert.deepEqual(summary(booking({ owner: sharer, total: 60000 })), [60000, 57500, 'referral_reward:2500']);

  // ---- Vouchers: anyone can use one, after the referral credit; what's left stays on it. ----
  const voucher = (cents, expires = "now()+interval '3 years'") => { const id = randomUUID(); sql(`insert into public.care_credits(id,kind,amount_cents,expires_at) values(${q(id)},'voucher',${cents},${expires})`); return id; };
  const apply = (journey, credit) => `select public.care_credit_apply(${q(journey)},${q(credit)})`;
  const available = (credit, journey = randomUUID()) => call(`select public.care_credit_available(${q(credit)},${q(journey)})`);
  const gift = voucher(50000), covered = booking({ owner: sharer, total: 50000 }), gifted = booking({ owner: sharer, total: 60000 });
  call(apply(covered, gift));
  assert.deepEqual(summary(covered), [50000, 0, 'referral_reward:2500,voucher:47500'], 'a voucher can cover it all');
  call(apply(gifted, gift));
  assert.deepEqual(summary(gifted), [60000, 7500, 'referral_reward:2500,voucher:50000']);
  assert.equal(available(gift), '50000', 'adding it sets nothing aside');
  assert.equal(start(gifted), 'awaiting_payment,7500');
  assert.equal(available(gift), '0'); assert.equal(available(gift, gifted), '50000');
  // Taking it off again: the open checkout can no longer be paid at the lower price.
  call(`select public.care_credit_remove(${q(gifted)},${q(gift)})`);
  assert.equal(pay(gifted, 7500), 'mismatch');
  assert.equal(start(gifted), 'awaiting_payment,57500');
  call(apply(gifted, gift));
  assert.equal(start(gifted), 'awaiting_payment,7500');
  assert.equal(pay(gifted, 7500), 'held');
  assert.equal(available(gift), '0');
  reject(`select public.care_credit_remove(${q(gifted)},${q(gift)})`, 'INVALID_TRANSITION');
  assert.equal(refund(gifted), 'refunded');
  assert.equal(refund(gifted), 'refunded', 'reported twice, given back once');
  assert.equal(available(gift), '50000');
  reject(apply(booking(), voucher(1000, "now()-interval '1 day'")), 'CREDIT_UNAVAILABLE');
  reject(apply(booking({ state: 'cancelled' }), gift), 'INVALID_TRANSITION');
  reject(apply(booking(), randomUUID()), 'CREDIT_UNAVAILABLE');

  // ---- A new quote before payment changes the card amount, not the credit. ----
  const keen = user(); withOldCredit(keen);
  const requoted = booking({ owner: keen, total: 40000 });
  assert.equal(start(requoted), 'awaiting_payment,37500');
  sql(`set session_replication_role=replica;update public.care_reviewed_quotes set total_price_cents=30000 where journey_id=${q(requoted)}`);
  assert.equal(start(requoted), 'awaiting_payment,27500');
  assert.equal(pay(requoted, 37500), 'mismatch');
  sql(`set session_replication_role=replica;update public.care_reviewed_quotes set total_price_cents=15000 where journey_id=${q(requoted)}`);
  assert.equal(start(requoted), 'awaiting_payment,15000', 'too small a job for the discount');
}
