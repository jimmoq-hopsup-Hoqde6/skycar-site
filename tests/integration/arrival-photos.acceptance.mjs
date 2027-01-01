import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// One verified before photo, for fixtures of jobs that are about to start.
export const ARRIVAL_EVIDENCE = [{ slot: 1, mime_type: 'image/jpeg', size_bytes: 256, sha256: 'b'.repeat(64) }];

// Every repair needs photos on arrival before work can start, and of the finished work, whoever records it. "Something
// else" jobs are repairs too. For cleaning and detailing the photos are optional (Marcel, 2027-01-01).
export function verifyArrivalPhotos({ sql, quote }) {
  let checks = 0;
  const equal = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const fails = (statement, code) => { assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code); checks++; };
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const [staff, tech, otherTech, customer, expert, otherExpert] = Array.from({ length: 6 }, randomUUID);
  sql(`insert into auth.users(id) values(${[staff, tech, otherTech, customer].map(quote).join('),(')});
    insert into public.user_roles(user_id,role) values(${quote(staff)},'admin'),(${quote(tech)},'technician'),(${quote(otherTech)},'technician') on conflict do nothing;
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values
      (${quote(expert)},'Arrival expert','Synthetic arrival specialist',array['repair','cleaning'],array['5000'],'2030-12-31'),
      (${quote(otherExpert)},'Other arrival expert','Synthetic other specialist',array['repair'],array['5000'],'2030-12-31');
    insert into public.care_technician_accounts(expert_id,user_id) values(${quote(expert)},${quote(tech)}),(${quote(otherExpert)},${quote(otherTech)});`);

  function job({ service: kind = 'repair', other = false, state = 'scheduled', startsIn = '-1 hour' } = {}) {
    const id = randomUUID(), quoteId = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},gen_random_uuid(),${quote('f'.repeat(64))},
        ${quote(JSON.stringify({ name: 'Owner', phone: '0400000000', postcode: '5000', suburb: 'Adelaide', vehicle: 'Arrival fixture', service: kind, description: 'Synthetic arrival request' }))});
      insert into public.care_journeys(id,guest_request_id,customer_details,state,expert_id,starts_at,ends_at)
        values(${quote(id)},${quote(id)},'{"postcode":"5000"}',${quote(state)},${quote(expert)},clock_timestamp()+interval '${startsIn}',clock_timestamp()+interval '${startsIn}'+interval '3 hours');
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        select ${quote(quoteId)},id,expert_id,'Arrival expert','Synthetic specialist','Inspect the synthetic work',49500,'selected',starts_at-interval '1 hour',starts_at,ends_at from public.care_journeys where id=${quote(id)};
      update public.care_journeys set selected_quote_id=${quote(quoteId)} where id=${quote(id)};
      ${other ? `insert into public.care_job_dispatches(request_id,needs) values(${quote(id)},array['other']) on conflict (request_id) do update set needs=array['other'];` : ''}`);
    return id;
  }
  const photos = (id, evidence, actor = tech) => service(`select public.care_arrival_photos(${quote(actor)},${quote(id)}${evidence === undefined ? '' : `,${quote(JSON.stringify(evidence))}::jsonb`})`);
  const onMyWay = id => sql(service(`select public.care_trip_command(${quote(tech)},gen_random_uuid(),'arrive',${quote(id)},'{}'::jsonb)`));
  const start = (id, key = randomUUID()) => service(`select public.care_technician_work_command(${quote(tech)},${quote(key)},'start',${quote(id)},'{}'::jsonb)`);
  const startByStaff = id => service(`select public.care_journey_command('start',${quote(id)}::uuid,${quote(staff)}::uuid,null,gen_random_uuid(),'{}'::jsonb)`);
  const state = id => sql(`select state from public.care_journeys where id=${quote(id)}`);

  equal(sql(`select string_agg(has_function_privilege(r,'public.care_arrival_photos(uuid,uuid,jsonb)','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`), 'false,false,true', 'server only');

  const evidenceOf = list => quote(JSON.stringify({ evidence: list })) + '::jsonb';
  const complete = (id, list = []) => service(`select public.care_technician_work_command(${quote(tech)},gen_random_uuid(),'complete',${quote(id)},${evidenceOf(list)})`);
  const completeByStaff = (id, list = []) => service(`select public.care_journey_command('complete',${quote(id)}::uuid,${quote(staff)}::uuid,null,gen_random_uuid(),${evidenceOf(list)})`);
  const signOff = id => service(`select public.care_customer_completion_review_command(null,(select idempotency_key from public.care_guest_requests where id=${quote(id)}),gen_random_uuid(),'confirm_completion',${quote(id)},'{}'::jsonb)`);

  // Repairs and "Something else", started and finished by the technician or by staff, all need the photos.
  for (const other of [false, true]) for (const [begin, finish, actor] of [[start, complete, tech], [startByStaff, completeByStaff, staff]]) {
    const id = job({ other });
    fails(begin(id), 'ARRIVAL_PHOTOS_REQUIRED');
    equal(state(id), 'scheduled');
    equal(sql(`select count(*) from public.care_journey_events where journey_id=${quote(id)}`), '0');
    // Staff who record it don't have to say they're there. The technician does (D-059).
    if (actor === tech) { fails(photos(id, ARRIVAL_EVIDENCE), 'INVALID_TRANSITION'); onMyWay(id); }
    equal(sql(photos(id, undefined, actor)), 't');
    fails(begin(id), 'ARRIVAL_PHOTOS_REQUIRED');
    equal(sql(photos(id, ARRIVAL_EVIDENCE, actor)), 't');
    sql(begin(id));
    equal(state(id), 'in_progress');
    fails(finish(id), 'EVIDENCE_REQUIRED');
    equal(state(id), 'in_progress');
    sql(finish(id, ARRIVAL_EVIDENCE));
    equal(state(id), 'completed');
  }

  // Cleaning starts, finishes and is signed off without photos. Photos that are added are still checked.
  for (const [begin, finish] of [[start, complete], [startByStaff, completeByStaff]]) {
    const id = job({ service: 'cleaning' });
    sql(begin(id));
    fails(finish(id, [{ ...ARRIVAL_EVIDENCE[0], slot: 2 }]), 'EVIDENCE_REQUIRED');
    sql(finish(id));
    equal(sql(`select state||completion_evidence::text from public.care_journeys where id=${quote(id)}`), 'completed[]');
    sql(signOff(id));
    equal(sql(`select completion_review_state from public.care_journeys where id=${quote(id)}`), 'confirmed');
  }
  const shiny = job({ service: 'cleaning' });
  onMyWay(shiny);
  equal(sql(photos(shiny, ARRIVAL_EVIDENCE)), 't');
  sql(start(shiny));
  sql(complete(shiny, ARRIVAL_EVIDENCE));
  equal(state(shiny), 'completed');

  const id = job();
  onMyWay(id);
  for (const actor of [customer, otherTech, randomUUID()]) { fails(photos(id, undefined, actor), actor === otherTech ? 'NOT_FOUND' : 'FORBIDDEN'); fails(photos(id, ARRIVAL_EVIDENCE, actor), actor === otherTech ? 'NOT_FOUND' : 'FORBIDDEN'); }
  const [photo] = ARRIVAL_EVIDENCE;
  for (const evidence of [[], [{ ...photo, slot: 2 }], [{ ...photo, mime_type: 'image/svg+xml' }], [{ ...photo, size_bytes: 12 }], [{ ...photo, sha256: 'x' }], [{ ...photo, url: 'private' }], [{ slot: 1 }], [null], ['photo'], Array.from({ length: 4 }, (_, i) => ({ ...photo, slot: i + 1 }))]) fails(photos(id, evidence), 'ARRIVAL_PHOTOS_REQUIRED');
  equal(sql(`select arrival_evidence is null from public.care_journeys where id=${quote(id)}`), 't');

  // The set is saved once. Sending it again is harmless, even after work has started; a different set is refused.
  const three = Array.from({ length: 3 }, (_, i) => ({ ...photo, slot: i + 1 }));
  equal(sql(photos(id, three)), 't');
  equal(sql(photos(id, three)), 't');
  fails(photos(id, ARRIVAL_EVIDENCE), 'IDEMPOTENCY_CONFLICT');
  const key = randomUUID();
  sql(start(id, key));
  equal(sql(photos(id, three)), 't');
  equal(JSON.parse(sql(start(id, key))).replayed, true);
  fails(photos(id), 'INVALID_TRANSITION');

  // Staff can add them from one hour before the appointment. Nobody can once the booking isn't a confirmed one.
  equal(sql(photos(job({ startsIn: '50 minutes' }), undefined, staff)), 't');
  fails(photos(job({ startsIn: '70 minutes' }), undefined, staff), 'INVALID_TRANSITION');
  fails(photos(job({ startsIn: '50 minutes' })), 'INVALID_TRANSITION');
  for (const other of ['in_progress', 'completed', 'cancellation_requested']) for (const actor of [tech, staff]) fails(photos(job({ state: other }), undefined, actor), 'INVALID_TRANSITION');

  // A job that was already under way before this rule can still be finished.
  const underway = job({ state: 'in_progress' });
  sql(service(`select public.care_technician_work_command(${quote(tech)},gen_random_uuid(),'complete',${quote(underway)},${quote(JSON.stringify({ evidence: ARRIVAL_EVIDENCE }))}::jsonb)`));
  equal(state(underway), 'completed');
  return checks;
}
