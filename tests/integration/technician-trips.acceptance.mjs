import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// The drive to a confirmed booking: only the technician on the job can say where they are up to.
export function verifyTechnicianTrips({ sql, quote }) {
  const [tech, otherTech, expert, otherExpert] = Array.from({ length: 4 }, randomUUID);
  const now = Date.now(), at = hours => new Date(now + hours * 3600000).toISOString();
  const guest = JSON.stringify({ name: 'Trip Owner', phone: '0400000000', email: 'owner@trip.test', postcode: '5000', suburb: 'Adelaide', vehicle: 'Synthetic Corolla', service: 'repair', description: 'A synthetic scratch' });

  for (const role of ['anon', 'authenticated']) for (const action of ['select', 'insert', 'update', 'delete']) {
    assert.equal(sql(`select has_table_privilege('${role}','public.care_trips','${action}')`), 'f');
  }
  assert.equal(sql(`select string_agg(has_table_privilege('service_role','public.care_trips',a)::text,',' order by a) from unnest(array['delete','insert','select','update']) a`), 'false,false,true,false');
  assert.equal(sql(`select relrowsecurity from pg_class where oid='public.care_trips'::regclass`), 't');
  assert.equal(sql(`select string_agg(has_function_privilege(r,'public.care_trip_command(uuid,uuid,text,uuid,jsonb)','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`), 'false,false,true');

  sql(`insert into auth.users(id) values(${quote(tech)}),(${quote(otherTech)});
    insert into public.user_roles(user_id,role) values(${quote(tech)},'technician'),(${quote(otherTech)},'technician') on conflict do nothing;
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
      select e,'Trip studio','Synthetic repairer',array['repair'],array['5000'],'2030-12-31' from unnest(array[${quote(expert)},${quote(otherExpert)}]::uuid[]) e;
    insert into public.care_technician_accounts(user_id,expert_id) values(${quote(tech)},${quote(expert)}),(${quote(otherTech)},${quote(otherExpert)});`);
  const job = (starts = -0.01, state = 'scheduled') => {
    const id = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},${quote(randomUUID())},repeat('e',64),${quote(guest)});
      insert into public.care_journeys(id,guest_request_id,state,customer_details,expert_id,starts_at,ends_at)
        values(${quote(id)},${quote(id)},${quote(state)},'{}',${quote(expert)},${quote(at(starts))},${quote(at(starts + 2))});`);
    return id;
  };
  const act = (id, action, payload = {}, key = randomUUID(), who = tech) => JSON.parse(sql(`begin; set local role service_role; select public.care_trip_command(${quote(who)},${quote(key)},'${action}',${quote(id)},${quote(JSON.stringify(payload))}); commit;`));
  const reject = (action, code) => assert.throws(action, error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  const trip = id => sql(`select concat_ws(',',status,(expected_at is not null)::text,(arrived_at is not null)::text) from public.care_trips where journey_id=${quote(id)}`);
  const events = id => sql(`select coalesce(string_agg(type,',' order by id),'') from public.care_journey_events where journey_id=${quote(id)}`);
  const email = id => sql(`select coalesce(string_agg(kind||':'||status,','),'') from public.care_journey_notifications where journey_id=${quote(id)}`);
  const eta = { eta_minutes: 20 };

  const first = job();
  reject(() => act(first, 'pause'), 'INVALID_TRANSITION');
  reject(() => act(first, 'set_off', eta, randomUUID(), otherTech), 'NOT_FOUND');
  for (const payload of [{}, { eta_minutes: 0 }, { eta_minutes: 241 }, { eta_minutes: '20' }, { eta_minutes: 2.5 }, { ...eta, latitude: -34.9 }]) reject(() => act(first, 'set_off', payload), 'VALIDATION_FAILED');

  // Setting off is told to the customer once, however often the phone retries.
  const key = randomUUID();
  assert.equal(act(first, 'set_off', eta, key).status, 'driving');
  assert.equal(act(first, 'set_off', eta, key).replayed, true);
  reject(() => act(first, 'set_off', { eta_minutes: 30 }, key), 'IDEMPOTENCY_CONFLICT');
  reject(() => act(first, 'set_off', eta), 'INVALID_TRANSITION');
  assert.equal(trip(first), 'driving,true,false');
  assert.equal(events(first), 'technician_on_the_way');
  assert.equal(email(first), 'technician_on_the_way:pending');
  assert.equal(sql(`select round(extract(epoch from expected_at-set_off_at)/60) from public.care_trips where journey_id=${quote(first)}`), '20');

  // A pause hides the arrival time, stays until the technician carries on, and leaves no trace for the customer.
  act(first, 'pause');
  assert.equal(trip(first), 'paused,false,false');
  reject(() => act(first, 'pause'), 'INVALID_TRANSITION');
  act(first, 'resume', { eta_minutes: null });
  assert.equal(trip(first), 'driving,false,false');
  act(first, 'pause');
  act(first, 'arrive');
  assert.equal(trip(first), 'arrived,false,true');
  assert.equal(events(first), 'technician_on_the_way,technician_arrived');
  assert.equal(email(first), 'technician_on_the_way:skipped', 'an unsent email is dropped once they are there');
  for (const action of ['pause', 'arrive']) reject(() => act(first, action), 'INVALID_TRANSITION');
  assert.equal(sql(`select state from public.care_journeys where id=${quote(first)}`), 'scheduled', 'driving never starts the work');

  // The email goes to the customer, and nothing can change once work has started.
  const second = job();
  act(second, 'set_off', eta);
  // First in line, ahead of what earlier tests left unsent.
  sql(`update public.care_journey_notifications set available_at='2000-01-01' where journey_id=${quote(second)}`);
  const claimed = sql(`select kind||':'||email from public.care_claim_journey_notifications(50) where journey_id=${quote(second)}`);
  assert.equal(claimed, 'technician_on_the_way:owner@trip.test');
  sql(`update public.care_journeys set arrival_evidence='[{}]',state='in_progress' where id=${quote(second)}`);
  for (const action of ['pause', 'arrive']) reject(() => act(second, action), 'INVALID_TRANSITION');

  // Only on the day, before the booked time is over, for a confirmed booking that isn't being refunded.
  for (const id of [job(48), job(-3), job(-0.01, 'booking_requested'), job(-0.01, 'cancellation_requested')]) reject(() => act(id, 'set_off', eta), 'INVALID_TRANSITION');
  const unpaid = job(), chosen = randomUUID();
  sql(`insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
      values(${quote(chosen)},${quote(unpaid)},${quote(expert)},'Trip studio','Synthetic','Synthetic trip quote',20000,'selected',${quote(at(-1))},${quote(at(-0.01))},${quote(at(2))});
    insert into public.care_payments(journey_id,quote_id,amount_cents,status) values(${quote(unpaid)},${quote(chosen)},20000,'awaiting_payment');`);
  for (const [action, payload] of [['set_off', eta], ['arrive', {}]]) reject(() => act(unpaid, action, payload), 'PAYMENT_REQUIRED');

  // Someone at the door who forgot to tap says so there, even after the booked time. The customer gets no late "on the way".
  const photos = id => sql(`begin; set local role service_role; select public.care_arrival_photos(${quote(tech)},${quote(id)}); commit;`);
  const forgot = job(-3);
  reject(() => photos(forgot), 'INVALID_TRANSITION');
  act(forgot, 'arrive');
  assert.equal(trip(forgot), 'arrived,false,true');
  assert.equal(events(forgot), 'technician_arrived');
  assert.equal(email(forgot), '');
  assert.equal(photos(forgot), 't');
  reject(() => act(forgot, 'arrive'), 'INVALID_TRANSITION');
  for (const id of [job(48), job(-3, 'booking_requested')]) reject(() => act(id, 'arrive'), 'INVALID_TRANSITION');

  // The tap opens the photos, however long the drive. Within four hours it works on either side of midnight.
  const early = job(3.9);
  reject(() => photos(early), 'INVALID_TRANSITION');
  act(early, 'set_off', eta);
  assert.equal(photos(early), 't');

  // Only one job is the next one. The others are paused, and carrying on with one pauses the rest.
  const next = () => sql(`select coalesce(string_agg(t.journey_id::text,','),'') from public.care_trips t join public.care_journeys j on j.id=t.journey_id where j.expert_id=${quote(expert)} and j.state='scheduled' and t.status<>'paused'`);
  assert.equal(next(), early);
  assert.equal(trip(forgot), 'paused,false,false');
  const third = job();
  act(third, 'set_off', eta);
  assert.equal(next(), third);
  assert.equal(email(early), 'technician_on_the_way:skipped', 'not told "on the way" while the technician goes elsewhere');
  act(early, 'resume', eta);
  assert.equal(next(), early);
  assert.equal(email(early), 'technician_on_the_way:pending');
  act(forgot, 'arrive');
  assert.equal(next(), forgot);
  assert.equal(sql(`select status from public.care_trips where journey_id=${quote(second)}`), 'driving', 'a job under way is left alone');
  sql(`update public.care_technician_accounts set active=false where user_id=${quote(tech)}`);
  reject(() => act(unpaid, 'set_off', eta), 'FORBIDDEN');
}
