import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// 20270203090000: a booking for a Garage car keeps its photos, AI estimate and photo checks, like a guest's.
export function verifyGaragePhotoRequests({ sql, quote, auth, garageCreate, carePayload, owner }) {
  const reject = (statement, code) => assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  const service = statement => `begin; set local role service_role; ${statement}; commit;`;
  const last = output => output.split('\n').filter(Boolean).at(-1);
  const vehicle = garageCreate(owner, randomUUID(), 'HiAce');
  const car = vehicle.vehicle?.id ?? vehicle.id, key = randomUUID();
  const submit = () => JSON.parse(last(sql(auth(owner, `select public.care_submit_request(${quote(key)}::uuid, ${quote(carePayload(car))}::jsonb)`))));
  const saved = submit(), id = quote(saved.request.id);
  const contact = () => JSON.parse(last(sql(service(`select public.care_journey_command('update_details', ${id}, ${quote(owner)}, null, ${quote(key)}, '{"name":"Synthetic Owner","phone":"0400 000 000","suburb":"Adelaide","postcode":"5000"}'::jsonb)`))));
  contact();
  // A phone on a weak signal sends everything again with the same key.
  assert.equal(submit().replayed, true); assert.equal(contact().replayed, true);
  assert.equal(sql(`select customer_details->>'phone' from public.care_journeys where id=${id} and account_request_id=${id}`), '0400 000 000');

  const photos = count => sql(service(`select public.care_record_request_photos(${id}, ${count}, repeat('a',64), 'account')`));
  reject(service(`select public.care_record_request_photos(${id}, 37, repeat('a',64), 'account')`), 'VALIDATION_FAILED');
  photos(36); photos(36);
  assert.equal(sql(`select photo_count from public.care_request_photo_sets where request_id=${id}`), '36');
  reject(`update public.care_request_photo_sets set photo_count=37 where request_id=${id}`, 'check constraint');

  const estimate = request => service(`insert into public.care_request_estimates(request_id,areas,estimate) values(${request},'[{"panel":"left-guard"}]','{"basis":"technician"}')`);
  const check = request => service(`insert into public.care_request_photo_checks(request_id,slot,panel,marks,scan_version) values(${request},36,'left-guard','[{"kind":"dent"}]','v1')`);
  for (const statement of [estimate, check]) { sql(statement(id)); reject(statement(quote(randomUUID())), 'NOT_FOUND'); }

  // They go with the request, whichever kind it is.
  const guest = quote(randomUUID());
  sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${guest},gen_random_uuid(),repeat('d',64),'{"service":"repair"}')`);
  sql(estimate(guest)); sql(check(guest)); sql(`delete from public.care_guest_requests where id=${guest}`);
  const left = request => sql(`select (select count(*) from public.care_request_estimates where request_id=${request}) + (select count(*) from public.care_request_photo_checks where request_id=${request})`);
  assert.equal(left(guest), '0'); assert.equal(left(id), '2');
  for (const role of ['anon', 'authenticated', 'service_role']) for (const fn of ['care_request_must_exist()', 'care_request_quoting_cleanup()'])
    assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute')`), 'f');
}
