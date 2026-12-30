import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// 20270205090000: a booking sent without an account goes into the Garage of whoever owns its email, and nobody else's.
export function verifyGuestGarage({ sql, quote, auth }) {
  sql('alter table auth.users add column if not exists email text; alter table auth.users add column if not exists email_confirmed_at timestamptz;');
  const service = statement => sql(`begin; set local role service_role; ${statement}; commit;`);
  const reject = (statement, code) => assert.throws(() => service(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  for (const table of ['care_guest_cars', 'care_guest_owners']) for (const role of ['anon', 'authenticated']) for (const action of ['select', 'insert', 'update', 'delete'])
    assert.equal(sql(`select has_table_privilege('${role}','public.${table}','${action}')`), 'f');
  assert.equal(sql(`select has_table_privilege('service_role','public.care_guest_cars','select')`), 'f');
  for (const [fn, server] of [['care_keep_guest_car(uuid,jsonb)', 't'], ['care_guest_bookings(uuid)', 't'], ['care_answer_guest_booking(uuid,uuid,boolean,uuid)', 't'], ['care_customer_email(uuid)', 'f'], ['care_guest_history(uuid)', 'f'], ['care_guest_garage_follow()', 'f']]) {
    for (const role of ['anon', 'authenticated']) assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute')`), 'f', fn);
    assert.equal(sql(`select has_function_privilege('service_role','public.${fn}','execute')`), server, fn);
  }

  const email = `${randomUUID()}@garage.test`;
  const user = ({ address = email, confirmed = true, role = 'customer' } = {}) => {
    const id = randomUUID();
    sql(`insert into auth.users(id,email,email_confirmed_at) values(${quote(id)},${quote(address)},${confirmed ? 'now()' : 'null'});
      insert into public.user_roles(user_id,role) values(${quote(id)},'customer') on conflict do nothing; insert into public.user_roles(user_id,role) values(${quote(id)},${quote(role)}) on conflict do nothing`);
    return id;
  };
  const car = { make: 'Mercedes-Benz', model: 'GLC', variant: null, year: 2015, year_to: 2019, registration: 'TEST123', registration_state: 'SA', body_style: 'suv', colour: 'white' };
  const expert = randomUUID();
  sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${quote(expert)},'Garage studio','Synthetic repairer',array['repair'],array['5000'],'2030-12-31')`);
  const booking = () => {
    const id = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},gen_random_uuid(),repeat('e',64),${quote(JSON.stringify({ name: 'Pat Example', phone: '0400000000', email, postcode: '5000', suburb: 'Adelaide', vehicle: '2015–2019 Mercedes-Benz GLC, white (SUV)', service: 'repair', description: 'A synthetic scratch' }))})`);
    return id;
  };
  const keep = (id, value = car) => service(`select public.care_keep_guest_car(${quote(id)},${quote(JSON.stringify(value))}::jsonb)`);
  const list = who => JSON.parse(service(`select public.care_guest_bookings(${quote(who)})`));
  const answer = (who, id, mine, vehicle = null) => `select public.care_answer_guest_booking(${quote(who)},${quote(id)},${mine},${vehicle ? quote(vehicle) : 'null'})`;
  const none = { waiting: [], added: [] };

  const id = booking(); keep(id); keep(id, { ...car, make: 'Other' });
  const mine = user({ address: email.toUpperCase() });
  const found = list(mine).waiting;
  assert.equal(found.length, 1); assert.equal(found[0].id, id); assert.deepEqual(found[0].car, car, 'a repeated request keeps the first car');
  assert.equal(JSON.stringify(found).includes('Pat Example') || JSON.stringify(found).includes('0400000000'), false);
  // Another email, an email nobody confirmed, a technician and a member of staff find nothing and can take nothing.
  for (const who of [user({ address: 'someone@garage.test' }), user({ confirmed: false }), user({ role: 'technician' }), user({ role: 'admin' }), randomUUID()]) {
    assert.deepEqual(list(who), none); reject(answer(who, id, true), 'NOT_FOUND'); reject(answer(who, id, false), 'NOT_FOUND');
  }

  const create = who => JSON.parse(sql(auth(who, `select public.garage_mutate_vehicle('create',null,${quote(JSON.stringify(car))}::jsonb,${quote(id)}::uuid,gen_random_uuid())`)).split('\n')[0]).id;
  const vehicle = create(mine), theirs = create(user({ address: 'neighbour@garage.test' }));
  assert.equal(create(mine), vehicle, 'the car is added once');
  reject(answer(mine, id, true, theirs), 'NOT_FOUND'); reject(answer(mine, id, false, vehicle), 'VALIDATION_FAILED');
  // Said "not mine" by mistake, then changed.
  service(answer(mine, id, false)); assert.deepEqual(list(mine), none);
  sql(`insert into public.care_journeys(id,guest_request_id,state,customer_details,expert_id,starts_at,ends_at) values(${quote(id)},${quote(id)},'scheduled','{}',${quote(expert)},now()+interval '1 day',now()+interval '1 day 2 hours')`);
  service(answer(mine, id, true, vehicle)); service(answer(mine, id, true, vehicle));
  const [added] = list(mine).added;
  assert.deepEqual([added.id, added.vehicle_id, added.journey_state, added.payment_due], [id, vehicle, 'scheduled', true]); assert.deepEqual(list(mine).waiting, []);
  assert.equal(sql(`select count(*) from public.care_guest_cars where request_id=${quote(id)}`), '0', 'the copy with the plate is gone');
  keep(id); assert.equal(sql(`select count(*) from public.care_guest_cars where request_id=${quote(id)}`), '0');
  reject(answer(mine, id, false), 'INVALID_TRANSITION');
  // A second account with the same email later on can't take it over.
  const later = user(); assert.deepEqual(list(later), none); reject(answer(later, id, true), 'NOT_FOUND');

  // What happens next follows: the finished job, the invoice and the technician who is kept.
  const finish = job => sql(`insert into public.care_journey_events(journey_id,type,occurred_at) values(${quote(job)},'work_completed',now())`);
  const invoice = job => sql(`insert into public.care_invoices(number,journey_id,kind,document) select coalesce(max(number),1000)+1,${quote(job)},'invoice','{}' from public.care_invoices; select 1`);
  const save = job => service(`insert into public.care_saved_technicians(device_hash,expert_id,journey_id) values(md5(${quote(job)})||md5(${quote(job)}),${quote(expert)},${quote(job)})`);
  const garage = job => [sql(`select count(*) from public.vehicle_history where vehicle_id=${quote(vehicle)} and event_type='care_service_completed' and payload->>'journey_id'=${quote(job)}`),
    sql(`select owner_user_id||' '||vehicle_id from public.care_invoices where journey_id=${quote(job)}`),
    sql(`select count(*) from public.care_saved_technicians where customer_id=${quote(mine)} and expert_id=${quote(expert)}`)];
  finish(id); invoice(id); save(id); service(answer(mine, id, true));
  assert.deepEqual(garage(id), ['1', `${mine} ${vehicle}`, '1']);

  // The same when all of it happened before the customer opened their Garage.
  sql(`delete from public.care_saved_technicians where customer_id=${quote(mine)}`);
  const old = booking();
  sql(`insert into public.care_journeys(id,guest_request_id,state,customer_details,expert_id) values(${quote(old)},${quote(old)},'review','{}',${quote(expert)})`);
  finish(old); invoice(old); save(old);
  assert.deepEqual(garage(old), ['0', '', '0']);
  service(answer(mine, old, true, vehicle)); assert.deepEqual(garage(old), ['1', `${mine} ${vehicle}`, '1']);

  // Without a car it is still kept as a job, and an unopened car doesn't stay for ever.
  const plain = booking(); service(answer(mine, plain, true)); assert.equal(list(mine).added.find(item => item.id === plain).vehicle_id, null);
  const stale = booking(), fresh = booking(); keep(stale); sql(`update public.care_guest_cars set created_at=now()-interval '13 months' where request_id=${quote(stale)}`); keep(fresh);
  assert.equal(sql(`select string_agg(request_id::text,',') from public.care_guest_cars where request_id in (${quote(stale)},${quote(fresh)})`), fresh);
}
