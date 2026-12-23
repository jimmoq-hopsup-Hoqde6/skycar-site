import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { newVoucherSecrets } from '../../src/server/vouchers/voucher-core.mjs';

// 20270104090000_care_gift_vouchers.sql. Disposable database only.
export async function verifyGiftVouchers({ sql, quote, result }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const call = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1);
  const json = statement => JSON.parse(call(statement));
  const reject = (statement, code) => assert.throws(() => sql(service(statement)), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  const tag = () => randomBytes(8).toString('hex');

  // ---- No browser role can read or run any of it. ----
  for (const table of ['care_vouchers', 'care_voucher_emails']) for (const role of ['anon', 'authenticated', 'service_role']) assert.equal(sql(`select has_table_privilege('${role}','public.${table}','select')`), 'f');
  const names = "p.proname like '%voucher%' or p.proname in ('care_payment_hold_without_card','care_refund_without_card','care_payout_funding','care_payout_count_refusal','care_credit_plan')";
  for (const role of ['anon', 'authenticated']) assert.equal(sql(`select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and (${names}) and has_function_privilege('${role}',p.oid,'execute')`), '0');
  assert.equal(sql(`select string_agg(p.proname,',' order by p.proname) from pg_proc p where p.pronamespace='public'::regnamespace and (${names}) and not has_function_privilege('service_role',p.oid,'execute')`), 'care_credit_plan,care_payout_count_refusal,care_voucher_json,care_voucher_unused');

  const admin = randomUUID(), customer = randomUUID(), expert = randomUUID();
  sql(`insert into auth.users(id) values(${q(admin)}),(${q(customer)});insert into public.user_roles(user_id,role) values(${q(admin)},'admin'),(${q(customer)},'customer') on conflict do nothing;
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${q(expert)},'Voucher expert','Synthetic voucher specialist',array['repair'],array['5000'],'2030-12-31')`);
  const order = (change = {}) => {
    const { code, token } = newVoucherSecrets();
    const details = { amount_cents: 10000, recipient_name: 'Sam', buyer_name: 'Alex', buyer_email: `${tag()}@skycar.example`, recipient_email: null, message: null, ...change };
    const id = call(`select public.care_voucher_create(${quote(code)},${quote(token)},${quote(JSON.stringify(details))}::jsonb)`);
    return { id, code, token, ...details, session: `cs_test_${tag()}`, intent: `pi_${tag()}` };
  };
  const paid = (v, { cents = v.amount_cents, session = v.session, emails = false } = {}) => `select public.care_voucher_mark_paid(${q(v.id)},${quote(session)},${quote(v.intent)},${cents},'aud',${emails})`;
  const buy = (change, options) => { const v = order(change); assert.equal(call(paid(v, options)), 'paid'); return { ...v, credit: sql(`select credit_id from public.care_vouchers where id=${q(v.id)}`) }; };
  const view = v => { const text = call(`select coalesce(public.care_voucher_view(${quote(v.token)})::text,'null')`); return JSON.parse(text); };
  const balance = v => view(v).balance_cents;

  // ---- Buying: nothing works until Stripe says it is paid, and then once only. ----
  const first = order();
  assert.equal(view(first), null, 'an unpaid voucher can’t be opened');
  assert.equal(call(paid(first, { cents: 9900 })), 'mismatch');
  const race = await Promise.all([1, 2, 3].map(() => result(service(paid(first)))));
  assert.equal(race.filter(r => !r.error).length, 3);
  assert.equal(call(paid(first, { session: 'cs_test_other' })), 'duplicate');
  assert.equal(call(paid({ ...first, id: randomUUID() })), 'unknown');
  assert.equal(sql(`select count(*) from public.care_credits c join public.care_vouchers v on v.credit_id=c.id where v.id=${q(first.id)}`), '1');
  assert.equal(call(`select public.care_voucher_token(${quote(first.session)})`), first.token);
  assert.deepEqual([view(first).code, view(first).amount_cents, balance(first)], [first.code, 10000, 10000]);
  // Works to the end of the same date three years on, so never less than the law's three years.
  assert.equal(sql(`select (c.expires_at at time zone 'Australia/Adelaide') = ((v.paid_at at time zone 'Australia/Adelaide')::date + 1 + interval '3 years') from public.care_vouchers v join public.care_credits c on c.id=v.credit_id where v.id=${q(first.id)}`), 't');
  for (const amount_cents of [1900, 100100, 5050]) assert.throws(() => order({ amount_cents }));
  const email = `${tag()}@skycar.example`;
  for (let i = 0; i < 10; i++) order({ buyer_email: email });
  assert.throws(() => order({ buyer_email: email }), error => `${error.stderr}`.includes('RATE_LIMITED'));
  sql(`update public.care_vouchers set created_at=now()-interval '8 days' where buyer_email=${quote(email)} or id=${q(first.id)}`);
  order();
  assert.equal(sql(`select count(*) from public.care_vouchers where buyer_email=${quote(email)}`), '0', 'old unpaid orders are dropped');
  assert.equal(balance(first), 10000, 'paid ones stay');

  // ---- Bookings: an exact customer total (normally worked out from the technician's price). ----
  let serial = 0;
  const booking = (total, state = 'scheduled') => {
    const id = randomUUID(), proposal = randomUUID(), start = `now()+interval '${400 + ++serial} days'`;
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},gen_random_uuid(),repeat('d',64),'{"name":"Synthetic","service":"repair","vehicle":"Synthetic Mazda"}');
      insert into public.care_journeys(id,guest_request_id,state) values(${q(id)},${q(id)},${quote(state)});
      set session_replication_role=replica;insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,technician_price_cents,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${q(proposal)},${q(id)},${q(expert)},'Voucher expert','Synthetic','Synthetic voucher quote',${Math.round(total * 0.7)},${total},'selected',${start},${start},${start}+interval '1 hour');
      update public.care_journeys set selected_quote_id=${q(proposal)},expert_id=${q(expert)} where id=${q(id)}`);
    return id;
  };
  const apply = (journey, code) => `select public.care_voucher_apply(${q(journey)},${quote(code)})`;
  const startSql = journey => `select concat_ws(',',status,amount_cents) from public.care_payment_start(${q(journey)})`;
  const payment = journey => sql(`select concat_ws(',',status,amount_cents,credit_cents) from public.care_payments where journey_id=${q(journey)}`);
  const paymentId = journey => sql(`select id from public.care_payments where journey_id=${q(journey)}`);
  const hold = journey => call(`select public.care_payment_hold_without_card(${q(paymentId(journey))})`);
  const payCard = (journey, cents, session = `cs_test_${tag()}`) => call(`select public.care_payment_mark_held(${q(paymentId(journey))},${quote(session)},'pi_${tag()}',${cents},'aud')`);

  // ---- Part use: the rest stays on the voucher; a dearer job is topped up by card. ----
  const cheap = booking(6000);
  reject(apply(cheap, '222222222222'), 'VOUCHER_NOT_FOUND');
  call(apply(cheap, first.code));
  assert.equal(call(startSql(cheap)), 'awaiting_payment,0');
  assert.equal(balance(first), 4000, 'set aside while paying');
  hold(cheap); hold(cheap);
  assert.equal(payment(cheap), 'held,0,6000');
  assert.equal(call(startSql(cheap)), 'held,0');
  assert.equal(balance(first), 4000);
  reject(`select public.care_voucher_remove(${q(cheap)},${q(first.credit ?? sql(`select credit_id from public.care_vouchers where id=${q(first.id)}`))})`, 'INVALID_TRANSITION');
  const dear = booking(30000);
  call(apply(dear, first.code));
  assert.equal(call(startSql(dear)), 'awaiting_payment,26000');
  reject(`select public.care_payment_hold_without_card(${q(paymentId(dear))})`, 'INVALID_TRANSITION');
  assert.equal(payCard(dear, 26000), 'held');
  assert.equal(balance(first), 0);
  reject(apply(booking(5000), first.code), 'VOUCHER_EMPTY');

  // ---- The card pays nothing or at least 50 cents, never 1 to 49 cents. ----
  const near = buy(), almost = booking(10020);
  call(apply(almost, near.code));
  assert.equal(call(startSql(almost)), 'awaiting_payment,50');
  assert.equal(sql(`select credit_cents from public.care_payments where journey_id=${q(almost)}`), '9970');
  const extra = buy({ amount_cents: 2000 });
  call(apply(almost, extra.code));
  assert.equal(call(startSql(almost)), 'awaiting_payment,0', 'a second voucher covers the rest');
  assert.equal(balance(near) + balance(extra), 12000 - 10020);

  // ---- Two bookings can't spend the same voucher, and taking it off gives it back. ----
  const shared = buy(), one = booking(10000), two = booking(10000);
  call(apply(one, shared.code)); call(apply(two, shared.code));
  await Promise.all([one, two].map(journey => result(service(startSql(journey)))));
  assert.deepEqual([payment(one), payment(two)].sort(), ['awaiting_payment,0,10000', 'awaiting_payment,10000,0']);
  const winner = payment(one).startsWith('awaiting_payment,0,') ? one : two;
  reject(`select public.care_voucher_remove(${q(winner)},${q(randomUUID())})`, 'VOUCHER_NOT_FOUND');
  call(`select public.care_voucher_remove(${q(winner)},${q(shared.credit)})`);
  assert.equal(balance(shared), 10000);
  assert.equal(payment(winner), 'awaiting_payment,10000,0');

  // ---- A card checkout paid late, after a voucher covered the booking, is reported for refund. ----
  const late = booking(8000), lateSession = `cs_test_${tag()}`;
  call(startSql(late));
  call(`select public.care_payment_attach_session(${q(paymentId(late))},${quote(lateSession)})`);
  call(apply(late, shared.code)); call(startSql(late));
  assert.equal(payCard(late, 8000, lateSession), 'mismatch');
  hold(late);
  assert.equal(payCard(late, 8000, lateSession), 'duplicate');

  // ---- Staff refund a voucher-only booking: no Stripe, and the value goes back once. ----
  const refundBooking = (journey, reason = 'Customer cancelled') => call(`select coalesce(public.care_refund_without_card(${q(journey)},${q(admin)},${quote(reason)}),'card')`);
  assert.equal(refundBooking(dear), 'card', 'card payments are refunded through Stripe');
  reject(`select public.care_refund_without_card(${q(late)},${q(admin)},'short')`, 'VALIDATION_FAILED');
  assert.equal(balance(shared), 2000);
  assert.equal(refundBooking(late), 'refunded');
  assert.equal(refundBooking(late), 'refunded');
  assert.equal(balance(shared), 10000);
  assert.equal(payment(late), 'refunded,0,8000');
  reject(startSql(late), 'INVALID_TRANSITION');

  // ---- Expired. ----
  const old = buy();
  sql(`update public.care_credits set expires_at=now()-interval '1 minute' where id=${q(old.credit)}`);
  reject(apply(booking(5000), old.code), 'VOUCHER_EXPIRED');

  // ---- Payouts: from the charge when it covers them, otherwise Skycar's balance, with a new key per refusal. ----
  sql(`select * from public.care_payout_account_save(${q(expert)},'acct_voucher',false);select public.care_payout_account_set_enabled('acct_voucher',true);
    insert into public.audit_events(action,resource_type,resource_id,metadata) values('care.technician_complete','care_journey',${quote(cheap)},jsonb_build_object('expert_id',${quote(expert)}::text))`);
  for (const set of ["state='completed',completion_review_state='awaiting_review'", "completion_review_state='confirmed'"]) sql(`update public.care_journeys set ${set} where id=${q(cheap)}`);
  const [payout, amount, intent] = call(`select concat_ws(',',payout_id,amount_cents,coalesce(stripe_payment_intent_id,'none')) from public.care_payout_prepare(${q(cheap)})`).split(',');
  assert.deepEqual([amount, intent], ['4200', 'none'], 'the technician still gets their full price');
  const funding = () => call(`select concat_ws(',',card_cents,refusals) from public.care_payout_funding(${q(payout)})`);
  const claim = () => call(`select claim_token from public.care_payout_claim(${q(payout)})`);
  const record = (token, outcome) => call(`select public.care_payout_record_attempt(${q(payout)},${q(token)},null,${quote(outcome)})`);
  assert.equal(funding(), '0,0');
  record(claim(), 'unknown');
  assert.equal(funding(), '0,0', 'an unsure send keeps its key');
  reject(`select public.care_refund_without_card(${q(cheap)},${q(admin)},'Customer cancelled')`, 'PAYOUT_IN_FLIGHT');
  record(claim(), 'not_sent');
  assert.equal(funding(), '0,1');
  call(`select public.care_payout_record_attempt(${q(payout)},${q(claim())},'tr_voucher','transferred')`);
  reject(`select public.care_refund_without_card(${q(cheap)},${q(admin)},'Customer cancelled')`, 'TECHNICIAN_PAID');

  // ---- Refunding a voucher: staff only, unused only, and it stops working at once. ----
  const begin = (v, actor = admin, reason = 'Buyer changed their mind') => `select concat_ws(',',payment_intent,status) from public.care_voucher_refund_begin(${q(v.id)},${q(actor)},${reason === null ? 'null' : quote(reason)})`;
  const sync = (v, succeeded, pending = 0, failed = false, refused = false) => call(`select public.care_voucher_refund_sync(${quote(v.intent)},${succeeded},${pending},${failed},${refused})`);
  const unwanted = buy();
  reject(begin(unwanted, customer), 'FORBIDDEN');
  reject(begin(unwanted, admin, 'short'), 'VALIDATION_FAILED');
  reject(begin(first), 'VOUCHER_USED');
  reject(begin(order()), 'NOT_FOUND');
  const waiting = booking(5000);
  call(apply(waiting, unwanted.code)); call(startSql(waiting));
  reject(begin(unwanted), 'VOUCHER_USED');
  call(`select public.care_voucher_remove(${q(waiting)},${q(unwanted.credit)})`);
  call(apply(waiting, unwanted.code));
  assert.equal(call(begin(unwanted)), `${unwanted.intent},refunding`);
  assert.equal(call(startSql(waiting)), 'awaiting_payment,5000', 'it no longer comes off the booking it was on');
  reject(apply(booking(5000), unwanted.code), 'VOUCHER_NOT_FOUND');
  assert.equal(call(begin(unwanted, admin, null)), `${unwanted.intent},refunding`, 'checking again needs no reason');
  assert.equal(sync(unwanted, 0, 0, false, true), 'paid', 'Stripe refused: it works again');
  assert.equal(call(startSql(waiting)), 'awaiting_payment,0');
  call(`select public.care_voucher_remove(${q(waiting)},${q(unwanted.credit)})`);
  call(begin(unwanted));
  assert.equal(sync(unwanted, 0), 'refunding', 'no news changes nothing');
  assert.equal(sync(unwanted, 0, 10000), 'refunding');
  assert.equal(sync(unwanted, 10000), 'refunded');
  assert.equal(sync(unwanted, 10000), 'refunded');
  assert.equal(view(unwanted).status, 'refunded');
  // A refund made in the Stripe dashboard, even of part, stops the voucher too.
  assert.equal(sync(near, 1000), 'refunded');
  assert.equal(sync({ intent: 'pi_notavoucher' }, 1000), 'unknown');
  // A refund and a checkout at the same moment: only one gets the money.
  for (let i = 0; i < 4; i++) {
    const contested = buy(), journey = booking(10000);
    call(apply(journey, contested.code));
    const [, began] = await Promise.all([result(service(startSql(journey))), result(service(begin(contested)))]);
    assert.equal(payment(journey) === 'awaiting_payment,0,10000', !!began.error);
  }

  // ---- Emails: one each, only when asked for, never for a refunded voucher. ----
  const claimEmails = () => sql(service('select public.care_claim_voucher_emails(50)')).split('\n').filter(Boolean).map(line => JSON.parse(line));
  assert.deepEqual(claimEmails(), []);
  const sent = buy({ recipient_email: 'sam@skycar.example', message: 'Enjoy' }, { emails: true });
  const copy = buy({}, { emails: true }), dropped = buy({}, { emails: true });
  call(begin(dropped));
  const emails = claimEmails();
  assert.deepEqual(emails.map(e => [e.kind, e.to]).sort(), [['buyer', copy.buyer_email], ['buyer', sent.buyer_email], ['recipient', 'sam@skycar.example']].sort());
  assert.deepEqual(claimEmails(), [], 'claimed once');
  const finish = (e, outcome) => call(`select public.care_finish_voucher_email(${q(e.email_id)},${quote(outcome)},${outcome === 'sent' ? 'null' : "'PROVIDER_HTTP_500'"})`);
  assert.equal(finish(emails[0], 'retry'), 'pending');
  assert.equal(finish(emails[1], 'sent'), 'sent');
  assert.equal(finish(emails[2], 'failed'), 'failed');
  reject(`select public.care_finish_voucher_email(${q(emails[1].email_id)},'sent',null)`, 'INVALID_TRANSITION');

  // ---- Staff find vouchers. ----
  const list = (search, actor = admin) => json(`select public.care_list_vouchers(${q(actor)},${search ? quote(search) : 'null'})`);
  reject(`select public.care_list_vouchers(${q(customer)})`, 'FORBIDDEN');
  assert.deepEqual(list(`sky-${sent.code.slice(0, 4).toLowerCase()}-${sent.code.slice(4)}`).map(v => v.id), [sent.id]);
  assert.deepEqual(list(sent.buyer_email.toUpperCase()).map(v => v.refundable), [true]);
  assert.deepEqual(list(first.buyer_email).map(v => [v.refundable, v.balance_cents]), [[false, 0]]);
  assert.deepEqual(list('nobody at all'), []);
  assert.ok(list().length > 5);
}
