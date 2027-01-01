import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ARRIVAL_EVIDENCE } from './arrival-photos.acceptance.mjs';

// 20270215090000_care_repair_photos.sql: public only with the customer's yes, covered copies and a job that still counts.
export function verifyRepairPhotos({ sql, quote }) {
  const q = value => value === null ? 'null' : `${quote(value)}::uuid`;
  const call = statement => JSON.parse(sql(`begin;set local role service_role;select coalesce(to_jsonb(${statement}),'null'::jsonb);commit;`).split('\n').filter(Boolean).at(-1));
  const reject = (statement, code) => assert.throws(() => call(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  for (const role of ['anon', 'authenticated']) {
    assert.equal(sql(`select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'care_repair_%' and has_function_privilege('${role}',p.oid,'execute')`), '0', role);
    assert.equal(sql(`select has_table_privilege('${role}','public.care_repair_shares','select')`), 'f');
  }
  const person = role => { const id = randomUUID(); sql(`insert into auth.users(id) values(${q(id)});delete from public.user_roles where user_id=${q(id)};insert into public.user_roles(user_id,role) values(${q(id)},${quote(role)})`); return id; };
  const admin = person('admin'), tech = person('technician'), customer = person('customer'), stranger = person('customer'), expert = randomUUID();
  sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${q(expert)},'Repair photo studio','Synthetic repair photo specialist',array['repair','cleaning'],array['5000'],current_date+30);
    insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(tech)})`);
  function job({ service = 'repair', account = false, review = 'confirmed', arrival = true } = {}) {
    const id = randomUUID(), quoteId = randomUUID(), key = account ? null : randomUUID(), vehicle = randomUUID(), token = id.replaceAll('-', '');
    sql(account ? `insert into public.vehicles(id,owner_id,make,model,year) values(${q(vehicle)},${q(customer)},'Mazda','Synthetic',2020);
        insert into public.care_requests(id,customer_id,vehicle_id,service,description,preferred_window,next_update_at,escalation_minutes) values(${q(id)},${q(customer)},${q(vehicle)},${quote(service)},'Synthetic repair job','flexible',now()+interval '1 hour',30)`
      : `insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},${q(key)},repeat('e',64),${quote(JSON.stringify({ name: 'Test', vehicle: 'Synthetic', service, postcode: '5000' }))})`);
    sql(`insert into public.care_journeys(id,${account ? 'account' : 'guest'}_request_id,expert_id,state,arrival_evidence,completion_evidence,completion_review_state,customer_details,starts_at,ends_at)
        values(${q(id)},${q(id)},${q(expert)},'completed',${arrival ? `${quote(JSON.stringify(ARRIVAL_EVIDENCE))}::jsonb` : 'null'},${quote(JSON.stringify(ARRIVAL_EVIDENCE))}::jsonb,${quote(review)},'{"postcode":"5000"}',now()-interval '3 hours',now()-interval '1 hour');
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${q(quoteId)},${q(id)},${q(expert)},'Repair photo studio','Synthetic specialist','Bumper scratch repair',20000,'selected',now()-interval '4 hours',now()-interval '3 hours',now()-interval '1 hour');
      update public.care_journeys set selected_quote_id=${q(quoteId)} where id=${q(id)};
      insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at) select ${q(id)},${q(quoteId)},total_price_cents,'held','cs_test_${token}','pi_${token}',now() from public.care_reviewed_quotes where id=${q(quoteId)};
      insert into public.audit_events(action,resource_type,resource_id,metadata) values('care.technician_complete','care_journey',${quote(id)},jsonb_build_object('expert_id',${quote(expert)}::text))`);
    return { id, token, set: (allow, actor = account ? customer : null, guest = key) => `public.care_repair_share_set(${q(id)},${q(actor)},${q(guest)},${allow})`, state: () => call(`public.care_repair_share_state(${q(id)})`) };
  }
  const gallery = (limit = 12) => call(`public.care_repair_gallery(array[${q(expert)}],${limit})`)[expert];
  const open = picture => call(`public.care_repair_picture_is_public(${q(picture)})`);
  const queue = () => call(`public.care_repair_share_queue(${q(admin)})`);
  const decide = (id, picture, part, by = admin) => `public.care_repair_share_decide(${q(by)},${q(id)},${q(picture)},${part ? quote(part) : 'null'})`;

  // Nothing is public, or even waiting, without the customer's own yes.
  const repair = job(), picture = randomUUID();
  assert.deepEqual(repair.state(), { expert: 'Repair photo studio', possible: true, status: 'private' });
  assert.equal(queue().waiting.some(item => item.id === repair.id), false);
  reject(decide(repair.id, picture, 'Bumper'), 'REPAIR_PHOTOS_CHANGED');
  reject(repair.set(true, null, randomUUID()), 'NOT_FOUND');
  reject(repair.set(true, stranger, null), 'NOT_FOUND');
  reject(repair.set(true, null, null), 'NOT_FOUND');
  for (const other of [job({ service: 'cleaning' }), job({ review: 'awaiting_review' }), job({ arrival: false })]) { assert.equal(other.state().possible, false); reject(other.set(true), 'INVALID_TRANSITION'); }

  // The yes alone shows nothing: staff cover the plates first.
  call(repair.set(true)); call(repair.set(true));
  assert.equal(repair.state().status, 'waiting'); assert.equal(gallery(), undefined);
  assert.deepEqual(queue().waiting.filter(item => item.id === repair.id).map(({ before, after, business_name }) => ({ before, after, business_name })), [{ before: 1, after: 1, business_name: 'Repair photo studio' }]);
  for (const by of [tech, customer]) { reject(decide(repair.id, picture, 'Bumper', by), 'FORBIDDEN'); reject(`public.care_repair_share_queue(${q(by)})`, 'FORBIDDEN'); }
  reject(decide(repair.id, picture, null), 'VALIDATION_FAILED');
  assert.deepEqual(call(decide(repair.id, picture, 'Bumper')), { remove: null });
  reject(decide(repair.id, randomUUID(), 'Door'), 'REPAIR_PHOTOS_CHANGED');
  assert.deepEqual(gallery(), { total: 1, repairs: [{ picture, part: 'Bumper' }] }, 'only the picture and the part are public');
  assert.equal(open(picture), true); assert.equal(open(randomUUID()), false); assert.equal(open(repair.id), false);

  // It disappears while a problem is open, for a technician who left, and after a refund.
  const while_ = (statement, undo) => { sql(statement); assert.equal(gallery(), undefined); assert.equal(open(picture), false); if (undo) { sql(undo); assert.equal(open(picture), true); } };
  while_(`update public.care_journeys set completion_review_state='issue_reported',completion_issue_details='The paint is lifting again' where id=${q(repair.id)}`, `update public.care_journeys set completion_review_state='confirmed',completion_issue_details=null where id=${q(repair.id)}`);
  while_(`update public.care_experts set active=false where id=${q(expert)}`, `update public.care_experts set active=true where id=${q(expert)}`);

  // An account customer: newest first, the limit keeps the total, and taking it back hands over the files to delete.
  const second = job({ account: true }), secondPicture = randomUUID();
  reject(second.set(true, stranger), 'NOT_FOUND'); call(second.set(true)); call(decide(second.id, secondPicture, 'Door'));
  assert.deepEqual(gallery(1), { total: 2, repairs: [{ picture: secondPicture, part: 'Door' }] });
  reject(second.set(false, stranger), 'NOT_FOUND');
  sql(`insert into public.user_roles(user_id,role) values(${q(customer)},'technician')`); reject(second.set(true), 'NOT_FOUND');
  assert.deepEqual(call(second.set(false)), { remove: secondPicture }); assert.equal(open(secondPicture), false); assert.equal(second.state().status, 'private');
  sql(`delete from public.user_roles where user_id=${q(customer)} and role='technician'`);
  reject(decide(second.id, randomUUID(), 'Door'), 'REPAIR_PHOTOS_CHANGED');
  call(second.set(true)); call(decide(second.id, null, null)); assert.equal(second.state().status, 'declined');

  // Refunded: gone for everyone, and the customer can still take it back.
  call(`public.care_refund_sync('pi_${repair.token}','[{"id":"re_${repair.token}","status":"succeeded","amount":25300,"attempt":null}]'::jsonb)`);
  assert.equal(open(picture), false); assert.equal(gallery(), undefined);
  assert.deepEqual(call(repair.set(false)), { remove: picture });
  // Staff can take a shown repair down.
  const third = job(), thirdPicture = randomUUID(); call(third.set(true)); call(decide(third.id, thirdPicture, 'Guard'));
  assert.equal(queue().shown.find(item => item.id === third.id).part, 'Guard');
  assert.deepEqual(call(decide(third.id, null, null)), { remove: thirdPicture }); assert.equal(open(thirdPicture), false);
}
