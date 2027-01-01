import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';

// 20270218090000_care_payer_links.sql. Disposable database only.
export async function verifyPayerLinks({ sql, quote, result }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const call = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1);
  const reject = (statement, code) => assert.throws(() => sql(service(statement)), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  const hex = () => randomBytes(32).toString('hex');

  // ---- No browser role can read or run any of it, and the server never reads a token from the table. ----
  for (const role of ['anon', 'authenticated']) {
    assert.equal(sql(`select has_any_column_privilege('${role}','public.care_payer_links','select')`), 'f');
    assert.equal(sql(`select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'care_payer%' and has_function_privilege('${role}',p.oid,'execute')`), '0');
  }
  assert.equal(sql(`select has_column_privilege('service_role','public.care_payer_links','token','select')`), 'f');
  assert.equal(sql(`select string_agg(p.proname,',' order by p.proname) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'care_payer%' and not has_function_privilege('service_role',p.oid,'execute')`), 'care_payer_close,care_payer_follow_journey,care_payer_follow_payment,care_payer_lock_unpaid');
  // Earlier kinds of email are still allowed.
  for (const kind of ['quote_ready', 'booking_released', 'payer_paid', 'payer_expired']) assert.match(sql(`select pg_get_constraintdef(oid) from pg_constraint where conname='care_journey_notifications_kind_check'`), new RegExp(kind));

  const expert = randomUUID();
  sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${q(expert)},'Payer expert','Synthetic specialist',array['repair'],array['5000'],'2030-12-31')`);
  let serial = 0;
  const booking = ({ hours = 24 * (600 + ++serial * 2), state = 'scheduled', cents = 50600 } = {}) => {
    const id = randomUUID(), chosen = randomUUID(), start = `now()+interval '${hours} hours'`;
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},gen_random_uuid(),repeat('d',64),'{"name":"Anna Secretname","email":"anna@payer.test","phone":"0400111222","service":"repair","vehicle":"Mazda 3 2021","description":"Private words"}');
      insert into public.care_journeys(id,guest_request_id,state,customer_details) values(${q(id)},${q(id)},${quote(state)},'{"name":"Anna Secretname","phone":"0400111222","address":"1 Hidden Street","suburb":"Adelaide","postcode":"5000"}');
      set session_replication_role=replica;insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,technician_price_cents,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${q(chosen)},${q(id)},${q(expert)},'Payer expert','Synthetic','Repaint the front door',40000,${cents},'selected',${start},${start},${start}+interval '3 hours');
      update public.care_journeys set selected_quote_id=${q(chosen)},expert_id=${q(expert)},starts_at=${start},ends_at=${start}+interval '3 hours' where id=${q(id)}`);
    return id;
  };
  const create = (id, token = hex(), name = 'Dad') => { call(`select public.care_payer_link_create(${q(id)},${quote(name)},${quote(token)})`); return token; };
  const createSql = (id, name = 'Dad') => `select public.care_payer_link_create(${q(id)},${quote(name)},${quote(hex())})`;
  const state = id => JSON.parse(call(`select coalesce(public.care_payer_link_state(${q(id)})::text,'null')`));
  const view = token => JSON.parse(call(`select coalesce(public.care_payer_link_view(${quote(token)})::text,'null')`));
  const openSql = token => `select public.care_payer_link_open(${quote(token)})`;
  const emails = id => sql(`select string_agg(kind||':'||status,',' order by kind) from public.care_journey_notifications where journey_id=${q(id)} and kind like 'payer%'`);
  // What the server does around Stripe: start the payment, then remember which checkout the payer got.
  const checkout = (id, token) => {
    const session = `cs_test_${randomBytes(8).toString('hex')}`;
    const payment = call(`select payment_id from public.care_payment_start(${q(id)})`);
    call(`select public.care_payment_attach_session(${q(payment)},${quote(session)})`);
    if (token) call(`select public.care_payer_link_session(${quote(token)},${quote(session)})`);
    return { payment, session };
  };
  const payText = ({ payment, session }, cents = 50600) => `select public.care_payment_mark_held(${q(payment)},${quote(session)},'pi_${randomBytes(6).toString('hex')}',${cents},'aud')`;

  // ---- Asked, opened, paid. ----
  const id = booking();
  assert.equal(state(id), null);
  const token = create(id);
  assert.deepEqual([state(id).name, state(id).status, state(id).opened, state(id).token], ['Dad', 'waiting', false, token]);
  assert.equal(sql(`select round(extract(epoch from expires_at-created_at)/3600) from public.care_payer_links where token=${quote(token)}`), '48');
  const seen = view(token);
  assert.deepEqual(Object.keys(seen).sort(), ['amount_cents', 'customer', 'ends_at', 'expires_at', 'service', 'starts_at', 'status', 'technician', 'vehicle', 'work']);
  assert.deepEqual([seen.status, seen.customer, seen.vehicle, seen.work, seen.amount_cents], ['ready', 'Anna', 'Mazda 3 2021', 'Repaint the front door', 50600]);
  assert.doesNotMatch(JSON.stringify(seen), /Secretname|0400|Hidden|payer\.test|Private words|Dad/);
  assert.equal(state(id).opened, true);
  assert.equal(view(hex()), null); reject(openSql(hex()), 'PAYER_LINK_UNKNOWN');
  assert.equal(JSON.parse(call(openSql(token))).journey_id, id);
  assert.equal(emails(id), 'payer_expired:pending', 'waits in the queue until the link runs out');
  const dads = checkout(id, token);
  assert.equal(call(`select public.care_payer_link_by_session(${quote(dads.session)})`), token);
  // The webhook and the payer's own return arrive together: one payment, one email.
  const both = await Promise.all([1, 2].map(() => result(service(payText(dads)))));
  assert.ok(both.every(item => !item.error));
  assert.equal(state(id).status, 'paid'); assert.equal(emails(id), 'payer_paid:pending');
  assert.deepEqual(view(token), { status: 'paid', customer: 'Anna', service: 'repair', vehicle: 'Mazda 3 2021', amount_cents: 50600 });
  reject(openSql(token), 'PAYER_LINK_CLOSED'); reject(createSql(id), 'INVALID_TRANSITION'); reject(`select public.care_payer_link_end(${q(id)})`, 'INVALID_TRANSITION');
  // The queue hands out 50 at a time, and other tests leave emails in it, so this one goes to the front.
  sql(`update public.care_journey_notifications set available_at='2000-01-01' where journey_id=${q(id)} and kind='payer_paid'`);
  assert.equal(call(`select email from public.care_claim_journey_notifications(50) where journey_id=${q(id)} and kind='payer_paid'`), 'anna@payer.test');
  // Cancelled and refunded afterwards: the payer's page follows, and who paid stays known.
  sql(`update public.care_journeys set state='cancelled' where id=${q(id)}`);
  sql(`select public.care_refund_sync((select stripe_payment_intent_id from public.care_payments where journey_id=${q(id)}),'[{"id":"re_testpayer","status":"succeeded","amount":50600,"attempt":null}]'::jsonb)`);
  assert.equal(view(token).status, 'refunded'); assert.equal(state(id).status, 'paid');

  // ---- The customer pays after all: the link is over, and nobody is named as the payer. ----
  const own = booking(), old = create(own), replaced = create(own, hex(), 'The other driver');
  assert.equal(view(old).status, 'closed', 'a new link replaces the last one'); assert.equal(state(own).name, 'The other driver');
  const theirs = checkout(own, replaced);
  assert.equal(call(`select public.care_payer_link_end(${q(own)})`), theirs.session);
  assert.equal(state(own), null); assert.equal(emails(own), ''); reject(openSql(replaced), 'PAYER_LINK_CLOSED');
  reject(`select public.care_payer_link_session(${quote(replaced)},'cs_test_late')`, 'PAYER_LINK_CLOSED');
  assert.equal(call(payText(checkout(own))), 'held'); assert.equal(state(own), null); assert.equal(emails(own), '');
  // The customer pays while a link is open.
  const direct = booking(), idle = create(direct); call(payText(checkout(direct)));
  assert.equal(view(idle).status, 'closed'); assert.equal(state(direct), null); assert.equal(emails(direct), '');
  // The payment was already going through when the customer took the link back: it counts, and says who paid.
  const race = booking(), fast = create(race), form = checkout(race, fast);
  call(`select public.care_payer_link_end(${q(race)})`); assert.equal(call(payText(form)), 'held');
  assert.equal(state(race).status, 'paid'); assert.equal(view(fast).status, 'paid');

  // ---- Time limits. ----
  reject(createSql(booking({ hours: 2 })), 'PAYER_TOO_LATE');
  const soon = booking({ hours: 10 }); create(soon);
  assert.equal(sql(`select round(extract(epoch from expires_at-created_at)/3600) from public.care_payer_links where journey_id=${q(soon)}`), '8');
  const late = booking(), gone = create(late);
  sql(`update public.care_payer_links set expires_at=now()-interval '1 minute' where token=${quote(gone)}`);
  assert.deepEqual([view(gone).status, state(late).status], ['expired', 'expired']); reject(openSql(gone), 'PAYER_LINK_CLOSED');
  assert.equal(view(create(late)).status, 'ready', 'a new link can follow');
  for (let i = 0; i < 8; i++) create(late);
  reject(createSql(late), 'PAYER_LIMIT');
  reject(createSql(booking({ state: 'quotes_ready' })), 'INVALID_TRANSITION');
  assert.throws(() => create(booking(), hex(), 'x'.repeat(41)));
  // Cancelled before it was paid.
  const off = booking(), dead = create(off); sql(`update public.care_journeys set state='cancelled' where id=${q(off)}`);
  assert.equal(view(dead).status, 'closed'); assert.equal(emails(off), '');

  // ---- A time from a price list: held for the link, for a day at most, then let go as always. ----
  const listed = booking(); sql(`insert into public.care_cleaning_bookings(journey_id,booked_at) values(${q(listed)},now()-interval '50 minutes')`);
  const due = () => sql(service('select journey_id from public.care_cleaning_unpaid(50)')).split('\n').includes(listed);
  const heldHours = () => Number(sql(`select round(extract(epoch from booked_at+interval '1 hour'-now())/3600) from public.care_cleaning_bookings where journey_id=${q(listed)}`));
  create(listed); assert.equal(heldHours(), 24); assert.equal(emails(listed), '', 'letting the time go sends its own email');
  sql(`update public.care_payer_links set created_at=now()-interval '20 hours' where journey_id=${q(listed)}`);
  create(listed); assert.equal(heldHours(), 4, 'more links don’t hold it longer'); assert.equal(due(), false);
  call(`select public.care_payer_link_end(${q(listed)})`); assert.equal(heldHours(), 1, 'the customer gets the usual hour');
  const last = create(listed); sql(`update public.care_cleaning_bookings set booked_at=now()-interval '61 minutes' where journey_id=${q(listed)};update public.care_payer_links set expires_at=now()-interval '1 minute' where token=${quote(last)}`);
  assert.equal(due(), true);
  sql(`update public.care_cleaning_bookings set closed_at=now() where journey_id=${q(listed)}`);
}
