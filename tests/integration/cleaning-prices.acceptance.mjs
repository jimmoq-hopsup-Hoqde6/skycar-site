import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { publishAvailability, weekOf } from './availability-fixture.mjs';

// 20270121090000_care_cleaning_prices.sql (D-024): price lists for cleaning, booked straight away and paid within the hour.
export async function verifyCleaningPrices({ sql, quote, result }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const last = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1) ?? '';
  const reject = (statement, code) => assert.throws(() => sql(service(statement)), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  const HOME = '5169', SCOPE = 'Inside and out: hand wash, wheels, vacuum and windows.';
  sql("update public.care_job_dispatches set status='closed'");
  sql("update public.care_journey_notifications set status='skipped' where status='pending'");

  const technician = (name, { services = ['cleaning'], hours = weekOf('08:00', '17:00') } = {}) => {
    const user = randomUUID(), expert = randomUUID();
    sql(`insert into auth.users(id,email) values(${q(user)},${quote(`${name}@example.com`)});
      insert into public.user_roles(user_id,role) values(${q(user)},'technician');
      insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until,active,job_types)
        values(${q(expert)},${quote(name)},'Synthetic cleaner',array[${services.map(quote)}],array['${HOME}'],current_date+60,true,array[${services.map(s => s === 'cleaning' ? "'cleaning'" : "'paint'")}]);
      insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)});`);
    sql(publishAvailability(quote, user, hours));
    return { user, expert, email: `${name}@example.com` };
  };
  const setPrices = (tech, prices) => `select public.care_technician_cleaning_prices(${q(tech.user)},${quote(JSON.stringify(prices))}::jsonb)`;
  const price = (price_cents, minutes = 90, pack = 'inside_out', size = 'medium') => ({ package: pack, size, price_cents, minutes });
  const guest = (kind = 'cleaning') => {
    const id = randomUUID(), key = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},${q(key)},repeat('c',64),
      ${quote(JSON.stringify({ name: 'Cleaning Guest', email: 'cleaning.guest@example.com', phone: '0400000000', suburb: 'Synthetic', postcode: HOME, vehicle: 'Synthetic Mazda', service: kind, description: 'Car cleaning, inside and out.', preferred_window: 'flexible', consent: true }))})`);
    return { id, key };
  };
  const as = who => `${q(who.id)},null,${q(who.key)}`;
  const choose = (who, pack = 'inside_out', size = 'medium') => `select public.care_cleaning_choose(${as(who)},${quote(pack)},${quote(size)},${quote(SCOPE)})`;
  const refresh = id => Number(last(`select public.care_cleaning_refresh(${q(id)})`));
  const quotes = id => JSON.parse(sql(`select coalesce(jsonb_agg(to_jsonb(x) order by x.technician_price_cents),'[]') from public.care_reviewed_quotes x where journey_id=${q(id)} and status='issued'`));
  const times = (who, id) => JSON.parse(last(`select public.care_cleaning_times(${as(who)},${q(id)})`));
  const book = (who, id, at, key = randomUUID()) => `select public.care_cleaning_book(${as(who)},${q(key)},${q(id)},${quote(at)}::timestamptz,'1 Synthetic Street')`;
  const state = id => sql(`select state from public.care_journeys where id=${q(id)}`);
  const emails = id => JSON.parse(last(`select coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.care_claim_journey_notifications(50) c where journey_id=${q(id)}`)).map(e => [e.kind, e.email]).sort();
  const open = (...choice) => { const who = guest(); sql(service(choose(who, ...choice))); last(`select public.care_dispatch_job(${q(who.id)})`); refresh(who.id); return who; };

  // ---- No browser role can touch any of it. ----
  for (const role of ['anon', 'authenticated']) {
    for (const table of ['care_technician_cleaning_prices', 'care_cleaning_choices', 'care_cleaning_bookings']) assert.equal(sql(`select has_table_privilege('${role}','public.${table}','select')`), 'f');
    assert.equal(sql(`select count(*) from pg_proc where pronamespace='public'::regnamespace and proname like 'care%cleaning%' and has_function_privilege('${role}',oid,'execute')`), '0');
  }

  // ---- A technician's own list: checked, replaced as a whole, and only for approved cleaners. ----
  const cheap = technician('cleaning-cheap'), dear = technician('cleaning-dear'), byHand = technician('cleaning-by-hand'), painter = technician('cleaning-painter', { services: ['repair'] });
  assert.deepEqual(JSON.parse(last(`select public.care_technician_cleaning_prices(${q(cheap.user)})`)), { offers_cleaning: true, prices: [] });
  assert.deepEqual(JSON.parse(last(setPrices(cheap, [price(10000), price(6000, 45, 'exterior')]))).prices, [{ package: 'exterior', size: 'medium', price_cents: 6000, minutes: 45 }, { package: 'inside_out', size: 'medium', price_cents: 10000, minutes: 90 }]);
  for (const bad of [[price(1999)], [price(500001)], [price(10000, 40)], [price(10000, 15)], [price(10000), price(9000)], [price(10000, 90, 'polish')], [price(10000, 90, 'exterior', 'huge')], [{ package: 'exterior' }], {}]) reject(setPrices(cheap, bad), 'VALIDATION_FAILED');
  assert.equal(sql(`select count(*) from public.care_technician_cleaning_prices where expert_id=${q(cheap.expert)}`), '2', 'a refused save keeps the old list');
  reject(setPrices(painter, [price(10000)]), 'VALIDATION_FAILED');
  reject(setPrices({ user: randomUUID() }, []), 'FORBIDDEN');
  last(setPrices(dear, [price(14000, 120)]));

  // ---- Prices before a request. ----
  const offers = (postcode, size) => JSON.parse(last(`select public.care_cleaning_offers(${quote(postcode)},${quote(size)})`));
  assert.deepEqual(offers(HOME, 'medium').map(o => [o.name, o.package, o.price_cents]), [['cleaning-cheap', 'exterior', 6000], ['cleaning-cheap', 'inside_out', 10000], ['cleaning-dear', 'inside_out', 14000]]);
  assert.deepEqual(offers(HOME, 'small'), []);
  assert.deepEqual(offers('5168', 'medium'), []);

  // ---- A request with a choice: prices are ready at once, the rest are asked to quote. ----
  const first = open();
  const ready = quotes(first.id);
  assert.deepEqual(ready.map(x => [x.expert_name, x.technician_price_cents, x.total_price_cents, x.scope_summary, x.from_price_list]), [['cleaning-cheap', 10000, 12650, SCOPE, true], ['cleaning-dear', 14000, 17710, SCOPE, true]]);
  assert.equal(state(first.id), 'quotes_ready');
  assert.equal(sql(`select string_agg(type,',') from public.care_journey_events where journey_id=${q(first.id)}`), 'prices_ready');
  assert.deepEqual(emails(first.id), [['job_invited', byHand.email]]);
  const revision = sql(`select revision from public.care_journeys where id=${q(first.id)}`);
  refresh(first.id);
  assert.deepEqual(quotes(first.id).map(x => x.id), ready.map(x => x.id), 'nothing changes on a second look');
  assert.equal(sql(`select revision from public.care_journeys where id=${q(first.id)}`), revision);

  // Times are inside the technician's hours, on the half hour, and leave three hours' notice.
  const free = times(first, ready[0].id);
  assert.ok(free.length > 100);
  assert.equal(Date.parse(free[0]), Date.parse(ready[0].starts_at));
  assert.equal(sql(`select bool_and(s>=clock_timestamp()+interval '179 minutes' and (s at time zone 'Australia/Adelaide')::time between '08:00' and '15:30' and extract(minute from s) in (0,30)) from unnest(array[${free.map(quote)}]::timestamptz[]) s`), 't');

  // Only the customer.
  const stranger = { id: first.id, key: randomUUID() };
  for (const statement of [choose(stranger), `select public.care_cleaning_times(${as(stranger)},${q(ready[0].id)})`, book(stranger, ready[0].id, free[0])]) reject(statement, 'NOT_FOUND');
  reject(choose(first, 'polish'), 'VALIDATION_FAILED');
  const repair = guest('repair');
  reject(choose(repair), 'INVALID_TRANSITION');

  // Another package replaces the prices, and back again.
  sql(service(choose(first, 'exterior'))); refresh(first.id);
  assert.deepEqual(quotes(first.id).map(x => x.technician_price_cents), [6000]);
  sql(service(choose(first, 'full_detail'))); refresh(first.id);
  assert.deepEqual([quotes(first.id).length, state(first.id)], [0, 'review'], 'no one has a price, so the job waits for quotes');
  sql(service(choose(first))); refresh(first.id);

  // A changed list never changes a price the customer is looking at.
  last(setPrices(cheap, [price(11000)]));
  refresh(first.id);
  assert.equal(quotes(first.id)[0].technician_price_cents, 10000);

  // ---- Booking: at once, at the time they pick. ----
  const offered = quotes(first.id)[0], slot = times(first, offered.id)[3], key = randomUUID();
  reject(book(first, offered.id, new Date(Date.parse(slot) + 60000).toISOString()), 'SLOT_UNAVAILABLE');
  reject(book(first, offered.id, new Date(Date.now() + 60 * 86400000).toISOString()), 'SLOT_UNAVAILABLE');
  assert.equal(state(first.id), 'quotes_ready');
  const booked = JSON.parse(last(book(first, offered.id, slot, key)));
  assert.deepEqual([booked.state, booked.replayed], ['scheduled', false]);
  const again = JSON.parse(last(book(first, offered.id, slot, key)));
  assert.deepEqual([again.replayed, again.revision], [true, booked.revision], 'the same booking sent twice is one booking');
  assert.equal(sql(`select (starts_at=${quote(slot)}::timestamptz and ends_at-starts_at=interval '90 minutes' and customer_details->>'address'='1 Synthetic Street') from public.care_journeys where id=${q(first.id)}`), 't');
  assert.equal(sql(`select technician_price_cents from public.care_reviewed_quotes q join public.care_journeys j on j.selected_quote_id=q.id where j.id=${q(first.id)}`), '10000');
  assert.deepEqual(emails(first.id), [], 'nothing is certain until it is paid');

  // Everyone else sees that time, and half an hour around it, as taken.
  const second = open(), theirs = quotes(second.id).find(x => x.expert_id === cheap.expert);
  assert.equal(theirs.technician_price_cents, 11000, 'new requests get the new price');
  const left = times(second, theirs.id).map(Date.parse), at = Date.parse(slot);
  assert.ok(left.every(t => t + 90 * 60000 + 30 * 60000 <= at || t >= at + 90 * 60000 + 30 * 60000));

  // ---- Two customers, one time. ----
  const third = open(), both = new Date(left[5]).toISOString();
  const race = await Promise.all([second, third].map(who => result(service(book(who, quotes(who.id).find(x => x.expert_id === cheap.expert).id, both)))));
  assert.equal(race.filter(r => !r.error).length, 1, JSON.stringify(race.map(r => r.output)));
  assert.ok(race.find(r => r.error).output.includes('SLOT_UNAVAILABLE'));
  const [winner, loser] = race[0].error ? [third, second] : [second, third];
  assert.equal(state(loser.id), 'quotes_ready');

  // ---- Paid: customer and technician are told, and the booking is never let go. ----
  const pay = JSON.parse(sql(service(`select to_jsonb(p) from public.care_payment_start(${q(first.id)}) p`)));
  assert.equal(pay.amount_cents, 12650);
  const attach = (payment, session) => `select public.care_payment_attach_session(${q(payment)},${quote(session)})`;
  last(attach(pay.payment_id, 'cs_test_cleaningpaid'));
  assert.equal(last(`select public.care_payment_mark_held(${q(pay.payment_id)},'cs_test_cleaningpaid','pi_cleaningpaid',12650,'aud')`), 'held');
  assert.deepEqual(emails(first.id), [['booking_confirmed', 'cleaning.guest@example.com'], ['cleaning_booked', cheap.email]]);
  const unpaid = () => sql(service('select journey_id from public.care_cleaning_unpaid(50)')).split('\n').filter(Boolean);
  const release = (id, session) => last(`select public.care_cleaning_release(${q(id)},${session ? quote(session) : 'null'})`);
  sql("update public.care_cleaning_bookings set booked_at=booked_at-interval '61 minutes'");
  assert.deepEqual(unpaid(), [winner.id]);
  assert.equal(release(first.id, 'cs_test_cleaningpaid'), 'f');

  // ---- Not paid within the hour: the time is free again and the customer keeps the request. ----
  const late = JSON.parse(sql(service(`select to_jsonb(p) from public.care_payment_start(${q(winner.id)}) p`)));
  last(attach(late.payment_id, 'cs_test_cleaninglate'));
  assert.equal(release(winner.id, null), 'f', 'a checkout the server has not closed keeps the time');
  assert.equal(release(winner.id, 'cs_test_cleaninglate'), 't');
  assert.deepEqual(unpaid(), []);
  assert.equal(state(winner.id), 'quotes_ready');
  assert.equal(quotes(winner.id).length, 2);
  assert.ok(times(loser, quotes(loser.id).find(x => x.expert_id === cheap.expert).id).some(t => Date.parse(t) === left[5]));
  assert.deepEqual(emails(winner.id).filter(e => e[0] !== 'job_invited'), [['booking_released', 'cleaning.guest@example.com']]);
  reject(attach(late.payment_id, 'cs_test_cleaningtoolate'), 'INVALID_TRANSITION');
  reject(`select public.care_payment_start(${q(winner.id)})`, 'INVALID_TRANSITION');

  // They can book again and pay for the new time.
  const retry = quotes(winner.id)[0];
  assert.equal(JSON.parse(last(book(winner, retry.id, times(winner, retry.id)[8]))).state, 'scheduled');
  const paid = JSON.parse(sql(service(`select to_jsonb(p) from public.care_payment_start(${q(winner.id)}) p`)));
  assert.equal(paid.previous_checkout_session_id, 'cs_test_cleaninglate');
  last(attach(paid.payment_id, 'cs_test_cleaningagain'));

  // ---- A time that goes while the customer is looking moves to the next free one, at the same price. ----
  const before = quotes(loser.id).find(x => x.expert_id === dear.expert);
  sql(`insert into public.care_technician_busy_times(id,expert_id,starts_at,ends_at) values(gen_random_uuid(),${q(dear.expert)},${quote(before.starts_at)},${quote(before.ends_at)})`);
  last(setPrices(dear, []));
  refresh(loser.id);
  const moved = quotes(loser.id).find(x => x.expert_id === dear.expert);
  assert.ok(Date.parse(moved.starts_at) > Date.parse(before.starts_at));
  assert.equal(moved.technician_price_cents, 14000);

  // ---- A price sent by hand for this job stands. ----
  const start = times(loser, moved.id)[10];
  last(`select public.care_technician_job_command(${q(dear.user)},gen_random_uuid(),'quote',${q(loser.id)},${quote(JSON.stringify({ scope_summary: 'Inside and out with pet hair', total_price_cents: 20000, expires_at: start, starts_at: start, ends_at: new Date(Date.parse(start) + 7200000).toISOString() }))}::jsonb)`);
  refresh(loser.id);
  const own = quotes(loser.id).find(x => x.expert_id === dear.expert);
  assert.deepEqual([own.technician_price_cents, own.from_price_list], [20000, false]);
  reject(book(loser, own.id, start), 'NOT_FOUND');
  // Declining takes a listed price away, like any quote.
  last(`select public.care_technician_job_command(${q(cheap.user)},gen_random_uuid(),'decline',${q(loser.id)},'{}'::jsonb)`);
  refresh(loser.id);
  assert.deepEqual(quotes(loser.id).map(x => x.expert_id), [dear.expert]);

  // ---- A signed-in customer: the same, once their name and phone are saved. ----
  const customer = randomUUID(), vehicle = randomUUID(), account = randomUUID();
  sql(`insert into auth.users(id,email) values(${q(customer)},${quote(`${customer}@example.com`)});
    insert into public.user_roles(user_id,role) values(${q(customer)},'customer') on conflict do nothing;
    insert into public.vehicles(id,owner_id,make,model,year) values(${q(vehicle)},${q(customer)},'Kia','Cleaning',2021);
    insert into public.care_requests(id,customer_id,vehicle_id,service,description,preferred_window,next_update_at,escalation_minutes,service_postcode,service_postcode_source)
      values(${q(account)},${q(customer)},${q(vehicle)},'cleaning','Synthetic account cleaning','flexible',clock_timestamp()+interval '1 hour',30,'${HOME}','submit')`);
  const mine = `${q(account)},${q(customer)},null`;
  const request = () => sql(`select concat_ws(',',quote_state,assignment_state,coalesce(fulfilment_state,'-')) from public.care_requests where id=${q(account)}`);
  last(`select public.care_dispatch_job(${q(account)})`);
  assert.equal(refresh(account), 0, 'no package yet');
  last(`select public.care_cleaning_choose(${mine},'inside_out','medium',${quote(SCOPE)})`);
  assert.equal(refresh(account), 1);
  assert.equal(request(), 'issued,none,-');
  const listed = quotes(account)[0], when = JSON.parse(last(`select public.care_cleaning_times(${mine},${q(listed.id)})`))[2];
  const bookMine = `select public.care_cleaning_book(${mine},gen_random_uuid(),${q(listed.id)},${quote(when)}::timestamptz,'1 Synthetic Street')`;
  reject(bookMine, 'DETAILS_REQUIRED');
  last(`select public.care_journey_command('update_details',${q(account)},${q(customer)},null,gen_random_uuid(),${quote(JSON.stringify({ name: 'Cleaning Customer', phone: '0400000001', suburb: 'Synthetic', postcode: HOME }))}::jsonb)`);
  last(bookMine);
  assert.equal(request(), 'accepted,accepted,scheduled');
  sql(`update public.care_cleaning_bookings set booked_at=booked_at-interval '61 minutes' where journey_id=${q(account)}`);
  assert.equal(release(account, null), 't');
  assert.equal(request(), 'issued,none,-');
}
