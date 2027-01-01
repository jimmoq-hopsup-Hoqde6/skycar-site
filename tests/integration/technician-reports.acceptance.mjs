import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readReports } from '../../src/domain/care/technician-report.mjs';

// 20270301090000_care_technician_reports.sql: customers and guests report a technician, only staff read it, and the job shows nothing.
export function verifyTechnicianReports({ sql, quote }) {
  const q = value => value ? `${quote(value)}::uuid` : 'null';
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const json = statement => JSON.parse(sql(service(statement)).split('\n').filter(Boolean).at(-1));
  const reject = (statement, code) => assert.throws(() => sql(service(statement)), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  for (const role of ['anon', 'authenticated', 'service_role']) assert.equal(sql(`select has_table_privilege('${role}','public.care_technician_reports','select')`), 'f');
  for (const role of ['anon', 'authenticated']) assert.equal(sql(`select count(*) from pg_proc p where p.pronamespace='public'::regnamespace
    and (p.proname like 'care_technician_report%' or p.proname='care_report_technician') and has_function_privilege('${role}',p.oid,'execute')`), '0');

  const person = role => { const id = randomUUID(); sql(`insert into auth.users(id) values(${q(id)});delete from public.user_roles where user_id=${q(id)};insert into public.user_roles(user_id,role) values(${q(id)},${quote(role)})`); return id; };
  const technician = name => { const expert = randomUUID(), user = person('technician');
    sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${q(expert)},${quote(name)},'Synthetic reported technician',array['repair'],array['5176'],current_date+60);
      insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)})`); return { expert, user }; };
  const chosen = technician('Report Repairs'), offered = technician('Report Dents'), stranger = technician('Report Stranger'), admin = person('admin'), customer = person('customer');
  const job = owner => {
    const id = randomUUID(), key = randomUUID(), picked = randomUUID(), car = randomUUID();
    sql(owner ? `insert into public.vehicles(id,owner_id,make,model,year) values(${q(car)},${q(owner)},'Synthetic','Corolla',2020);
        insert into public.care_requests(id,customer_id,vehicle_id,service,description,preferred_window,next_update_at,escalation_minutes) values(${q(id)},${q(owner)},${q(car)},'repair','A synthetic scratch','flexible',now()+interval '1 hour',60)`
      : `insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},${q(key)},repeat('f',64),'{"name":"Report Guest","service":"repair"}')`);
    sql(`insert into public.care_journeys(id,${owner ? 'account_request_id' : 'guest_request_id'},state,customer_details,expert_id,starts_at,ends_at) values(${q(id)},${q(id)},'in_progress','{}',${q(chosen.expert)},now(),now()+interval '2 hours') on conflict (id) do update set state=excluded.state,expert_id=excluded.expert_id,starts_at=excluded.starts_at,ends_at=excluded.ends_at;
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${q(picked)},${q(id)},${q(chosen.expert)},'Report Repairs','Synthetic','Synthetic reported quote',20000,'selected',now()-interval '1 hour',now(),now()+interval '2 hours'),
          (gen_random_uuid(),${q(id)},${q(offered.expert)},'Report Dents','Synthetic','Synthetic other quote',21000,'superseded',now()-interval '1 hour',now(),now()+interval '2 hours');
      update public.care_journeys set selected_quote_id=${q(picked)} where id=${q(id)};`);
    return { id, key };
  };
  const send = (actor, guest, id, { key = randomUUID(), expert = chosen.expert, reason = 'behaviour', details = 'Shouted at me.' } = {}) =>
    `select public.care_report_technician(${q(actor)},${q(guest)},${q(key)},${q(id)},${q(expert)},${quote(reason)},${quote(details)})`;
  const list = actor => `select public.care_technician_reports_list(${q(actor)})`;
  const guest = job(), own = job(customer);

  // Everything else about the job stays exactly as it was: nothing for a technician to notice.
  const trace = id => sql(`select md5(concat((select j::text from public.care_journeys j where id=${q(id)}),
    (select string_agg(e::text,'' order by id) from public.care_journey_events e where journey_id=${q(id)}),
    (select count(*) from public.care_journey_notifications where journey_id=${q(id)}), (select count(*) from public.care_messages where journey_id=${q(id)}), (select count(*) from public.audit_events)))`);
  const before = trace(guest.id), key = randomUUID();
  assert.deepEqual(json(send(null, guest.key, guest.id, { key })), { saved: true });
  assert.deepEqual(json(send(null, guest.key, guest.id, { key })), { saved: true }, 'sent twice, saved once');
  assert.equal(trace(guest.id), before);
  reject(send(null, guest.key, guest.id, { key, details: 'Different words.' }), 'IDEMPOTENCY_CONFLICT');
  json(send(customer, null, own.id, { reason: 'payment', details: '' }));
  json(send(customer, null, own.id, { expert: offered.expert }));

  // Only the customer of that booking, and only about someone who priced it.
  reject(send(null, randomUUID(), guest.id), 'NOT_FOUND'); reject(send(null, null, guest.id), 'NOT_FOUND');
  reject(send(chosen.user, null, guest.id), 'NOT_FOUND'); reject(send(admin, null, own.id), 'NOT_FOUND'); reject(send(customer, null, guest.id), 'NOT_FOUND');
  reject(send(customer, null, own.id, { expert: stranger.expert }), 'NOT_FOUND');
  reject(send(customer, null, own.id, { reason: 'boring' }), 'check constraint'); reject(send(customer, null, own.id, { reason: 'other', details: '' }), 'check constraint');
  for (let i = 0; i < 4; i++) json(send(null, guest.key, guest.id));
  reject(send(null, guest.key, guest.id), 'REPORT_LIMIT');

  // Staff read and close them. Technicians and customers can't.
  const close = (actor, id, note = 'Called the customer.') => `select public.care_technician_report_close(${q(actor)},${q(id)},${quote(note)})`;
  for (const who of [chosen.user, customer, null]) { reject(list(who), 'FORBIDDEN'); reject(close(who, key), 'FORBIDDEN'); }
  const first = readReports(json(list(admin)));
  assert.equal(first.open, 7);
  assert.deepEqual([first.items[0].id, first.items[0].technician, first.items[0].request_id, first.items[0].others], [key, 'Report Repairs', guest.id, 5]);
  reject(close(admin, key, ' '), 'VALIDATION_FAILED'); reject(close(admin, randomUUID()), 'NOT_FOUND');
  const after = readReports(json(close(admin, key)));
  assert.equal(after.open, 6);
  assert.deepEqual([after.items.at(-1).id, after.items.at(-1).note], [key, 'Called the customer.']);
  assert.equal(readReports(json(close(admin, key, 'Again.'))).items.at(-1).note, 'Called the customer.', 'the first note stays');
}
