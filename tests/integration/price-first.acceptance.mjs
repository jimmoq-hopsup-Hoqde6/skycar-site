import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tomorrowAt, weekOf, publishAvailability } from './availability-fixture.mjs';

// 20270131090000_care_price_first.sql (D-034): a price first, then the two agree on the day and time.
export async function verifyPriceFirst({ sql, quote, result }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const last = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1) ?? '';
  const refused = (statement, code) => assert.throws(() => last(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);

  for (const role of ['anon', 'authenticated']) {
    assert.equal(sql(`select has_table_privilege('${role}','public.care_time_offers','select')`), 'f');
    for (const fn of ['care_time_party(text,uuid,uuid,uuid)', 'care_time_check(public.care_journeys,timestamptz,timestamptz)',
      'care_time_offer(text,uuid,uuid,uuid,uuid,timestamptz,timestamptz)', 'care_time_accept(text,uuid,uuid,uuid,uuid)', 'care_booking_needs_time()'])
      assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute')`), 'f', `${role} ${fn}`);
  }
  assert.equal(sql("select has_table_privilege('service_role','public.care_time_offers','insert,update,delete')||','||relrowsecurity from pg_class where oid='public.care_time_offers'::regclass"), 'false,true');
  // The change inside care_dispatch_job kept its owner-only rights.
  assert.equal(sql("select has_function_privilege('anon','public.care_dispatch_job(uuid,text[])','execute')||','||has_function_privilege('service_role','public.care_dispatch_job(uuid,text[])','execute')"), 'false,true');

  const technician = name => {
    const user = randomUUID(), expert = randomUUID();
    sql(`insert into auth.users(id) values(${q(user)});
      insert into public.user_roles(user_id,role) values(${q(user)},'technician');
      insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until,active,job_types)
        values(${q(expert)},${quote(name)},'Synthetic price technician',array['repair'],array['5169'],current_date+60,true,array['paint','pdr','wheels']);
      insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)});`);
    // Only open for one early hour: the agreed times below lie outside it, which is the technician's own choice.
    sql(publishAvailability(quote, user, weekOf('06:00', '07:00')));
    return { user, expert };
  };
  const [one, two] = [technician('price-one'), technician('price-two')];
  const admin = randomUUID(), owner = randomUUID();
  sql(`insert into auth.users(id) values(${q(admin)}),(${q(owner)});insert into public.user_roles(user_id,role) values(${q(admin)},'admin')`);
  const invite = (id, who) => last(`select public.care_technician_admin_command(${q(admin)},gen_random_uuid(),'invite_technician',${q(id)},${quote(JSON.stringify({ expert_id: who.expert }))}::jsonb)`);
  const guest = (...who) => {
    const id = randomUUID(), key = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},${q(key)},repeat('c',64),
      ${quote(JSON.stringify({ name: 'Price Guest', email: 'guest@price.test', phone: '0400000000', suburb: 'Synthetic', postcode: '5169', vehicle: 'Synthetic Mazda', service: 'repair', description: 'Synthetic bumper scratch', preferred_window: 'flexible', consent: true }))})`);
    who.forEach(each => invite(id, each));
    return { id, key };
  };
  const price = { scope_summary: 'Repair: Front bumper.', total_price_cents: 49500 };
  const command = (who, action, job, payload = {}, key = randomUUID()) => `select public.care_technician_job_command(${q(who.user)},${q(key)},'${action}',${q(job.id)},${quote(JSON.stringify(payload))}::jsonb)`;
  const journey = (job, action, payload, actor = null) => `select public.care_journey_command('${action}',${q(job.id)},${actor ? q(actor) : 'null'},${actor ? 'null' : q(job.key)},gen_random_uuid(),${quote(JSON.stringify(payload))}::jsonb)`;
  const row = (job, columns) => sql(`select concat_ws(',',${columns}) from public.care_journeys where id=${q(job.id)}`);
  const send = (who, job, payload = price) => JSON.parse(last(command(who, 'quote', job, payload))).quote_id;
  const choose = (job, quoteId) => JSON.parse(last(journey(job, 'select_quote', { quote_id: quoteId, address: '1 Test Street' })));
  const chosen = who => { const job = guest(who); choose(job, send(who, job)); return job; };
  const party = (side, job) => side === 'customer' ? `'customer',${job.owner ? q(job.owner) : 'null'},${job.owner ? 'null' : q(job.key)}` : `'technician',${q(side.user)},null`;
  const offer = (side, job, id, from = tomorrowAt(13), to = tomorrowAt(16)) => `select public.care_time_offer(${party(side, job)},${q(job.id)},${q(id)},${from},${to})`;
  const accept = (side, job, id) => `select public.care_time_accept(${party(side, job)},${q(job.id)},${q(id)})`;
  const status = id => sql(`select status from public.care_time_offers where id=${q(id)}`);
  const waits = job => sql(`select count(*) from public.care_waits where journey_id=${q(job.id)} and kind='booking'`);

  // A price alone is a quote for seven days, whatever the calendar says.
  const job = guest(one, two);
  for (const wrong of [{ total_price_cents: 0 }, { total_price_cents: 1.5 }, { total_price_cents: '49500' }, { scope_summary: 'short' }, { expires_at: '2030-01-01T00:00:00Z' }])
    refused(command(one, 'quote', job, { ...price, ...wrong }), 'VALIDATION_FAILED');
  const key = randomUUID(), first = JSON.parse(last(command(one, 'quote', job, price, key)));
  assert.equal(first.state, 'quotes_ready');
  assert.equal(JSON.parse(last(command(one, 'quote', job, price, key))).replayed, true);
  assert.equal(sql(`select (starts_at is null and ends_at is null)||','||(expires_at between clock_timestamp()+interval '167 hours' and clock_timestamp()+interval '168 hours') from public.care_reviewed_quotes where id=${q(first.quote_id)}`), 'true,true');
  assert.throws(() => sql(`update public.care_reviewed_quotes set starts_at=clock_timestamp()+interval '8 days' where id=${q(first.quote_id)}`), /care_reviewed_quotes_time_pair/);
  const again = send(one, job, { ...price, total_price_cents: 52000 }); send(two, job);
  assert.equal(sql(`select status from public.care_reviewed_quotes where id=${q(first.quote_id)}`), 'superseded');

  // Nothing about a time before the customer has chosen.
  refused(offer(one, job, randomUUID()), 'NOT_FOUND');
  assert.equal(choose(job, again).state, 'booking_requested');
  assert.equal(row(job, "state,starts_at is null,ends_at is null"), 'booking_requested,t,t');
  assert.equal(waits(job), '1', 'the technician answers next');
  // Staff can't confirm a booking without a time either.
  refused(journey(job, 'confirm', { availability_confirmed: true }, admin), 'INVALID_TRANSITION');

  // Only the two of them.
  const a = randomUUID();
  refused(offer(two, job, a), 'NOT_FOUND');
  refused(offer('customer', { ...job, key: randomUUID() }, a), 'NOT_FOUND');
  refused(`select public.care_time_offer('staff',${q(admin)},null,${q(job.id)},${q(a)},${tomorrowAt(13)},${tomorrowAt(16)})`, 'VALIDATION_FAILED');
  // Sensible times only.
  refused(offer(one, job, a, "clock_timestamp()-interval '1 hour'", "clock_timestamp()+interval '1 hour'"), 'TIME_PASSED');
  refused(offer(one, job, a, "clock_timestamp()+interval '91 days'", "clock_timestamp()+interval '91 days 2 hours'"), 'TIME_PASSED');
  refused(offer(one, job, a, "clock_timestamp()+interval '70 days'", "clock_timestamp()+interval '70 days 2 hours'"), 'EXPERT_UNAVAILABLE');
  refused(offer(one, job, a, tomorrowAt(13), tomorrowAt(13)), 'VALIDATION_FAILED');
  refused(offer(one, job, a, tomorrowAt(1), tomorrowAt(12)), 'VALIDATION_FAILED');
  refused(offer(one, job, a, "'infinity'", "'infinity'"), 'VALIDATION_FAILED');

  // The technician offers, the customer offers another, the technician says yes.
  assert.equal(last(offer(one, job, a)), 't'); assert.equal(last(offer(one, job, a)), 'f', 'sent twice, saved once');
  refused(offer(one, job, a, tomorrowAt(14)), 'IDEMPOTENCY_CONFLICT');
  assert.equal(waits(job), '0', 'now it is the customer’s turn');
  refused(accept(one, job, a), 'NOT_FOUND');
  const b = randomUUID();
  assert.equal(last(offer('customer', job, b, tomorrowAt(15), tomorrowAt(18))), 't');
  assert.equal(status(a) + ',' + status(b), 'replaced,open'); assert.equal(waits(job), '1');
  refused(accept('customer', job, a), 'INVALID_TRANSITION');
  assert.equal(last(accept(one, job, b)), 't'); assert.equal(last(accept(one, job, b)), 'f');
  assert.equal(row(job, `state,starts_at=${tomorrowAt(15)},ends_at=${tomorrowAt(18)}`), 'scheduled,t,t');
  assert.equal(sql(`select count(*) from public.care_journey_events where journey_id=${q(job.id)} and type='booking_confirmed'`), '1');
  refused(offer(one, job, randomUUID()), 'INVALID_TRANSITION');

  // The technician can't be booked twice, whoever asks, but the next hour is free.
  const next = chosen(one);
  refused(offer(one, next, randomUUID(), tomorrowAt(17), tomorrowAt(19)), 'SLOT_UNAVAILABLE');
  refused(offer('customer', next, randomUUID(), tomorrowAt(14), tomorrowAt(16)), 'SLOT_UNAVAILABLE');
  const rival = chosen(one), c = randomUUID(), d = randomUUID();
  last(offer(one, next, c, tomorrowAt(18), tomorrowAt(20))); last(offer(one, rival, d, tomorrowAt(19), tomorrowAt(21)));
  const both = await Promise.all([result(service(accept('customer', next, c))), result(service(accept('customer', rival, d)))]);
  assert.equal(both.filter(each => each.error).length, 1);
  assert.match(both.find(each => each.error).output, /SLOT_UNAVAILABLE/);
  assert.equal(sql(`select count(*) from public.care_journeys where id in (${q(next.id)},${q(rival.id)}) and state='scheduled'`), '1');

  // A technician who stopped working can't be chosen or agree on a time.
  const gone = guest(two), stopped = send(two, gone), later = chosen(two);
  sql(`update public.care_technician_accounts set active=false where expert_id=${q(two.expert)}`);
  assert.throws(() => choose(gone, stopped), /EXPERT_UNAVAILABLE/);
  refused(offer(two, later, randomUUID()), 'NOT_FOUND');
  sql(`update public.care_technician_accounts set active=true where expert_id=${q(two.expert)}`);

  // An account booking: the request in the customer's Garage follows.
  const vehicle = randomUUID(), account = { id: randomUUID(), owner };
  sql(`insert into public.vehicles(id,owner_id,make,model,year) values(${q(vehicle)},${q(owner)},'Toyota','Price fixture',2020);
    insert into public.care_requests(id,customer_id,vehicle_id,service,description,preferred_window,next_update_at,escalation_minutes) values(${q(account.id)},${q(owner)},${q(vehicle)},'repair','Synthetic account bumper scratch','flexible',clock_timestamp()+interval '1 hour',30);
    insert into public.care_journeys(id,account_request_id,customer_details) values(${q(account.id)},${q(account.id)},'{"name":"Synthetic Owner","phone":"0400000000","postcode":"5169"}')`);
  invite(account.id, two);
  const accountQuote = send(two, account);
  last(journey(account, 'select_quote', { quote_id: accountQuote, address: '1 Test Street' }, owner));
  const e = randomUUID(); last(offer('customer', account, e));
  refused(accept(one, account, e), 'NOT_FOUND');
  assert.equal(last(accept(two, account, e)), 't');
  assert.equal(sql(`select assignment_state||','||fulfilment_state from public.care_requests where id=${q(account.id)}`), 'accepted,scheduled');

  // A saved technician's price without a time keeps the job theirs.
  const saved = guest(one); send(one, saved);
  sql(`insert into public.care_job_dispatches(request_id,asked_first,asked_first_until) values(${q(saved.id)},${q(one.expert)},clock_timestamp()-interval '1 minute') on conflict (request_id) do update set asked_first=excluded.asked_first,asked_first_until=excluded.asked_first_until`);
  const kept = JSON.parse(last(`select public.care_dispatch_job(${q(saved.id)})`));
  assert.equal(kept.status, 'first');
  assert.equal(sql(`select count(*) from public.care_technician_invitations where journey_id=${q(saved.id)} and expert_id=${q(two.expert)} and active`), '0');
}
