import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { insurerInvoiceView } from '../../src/domain/care/insurer-invoice.mjs';

// An itemised invoice only explains an issued, fully paid one, only the technician on the job can split the price, and the
// split always adds up to what they quoted.
export function verifyInsurerInvoices({ sql, quote }) {
  for (const table of ['care_insurer_invoices', 'care_insurer_invoice_sends']) for (const role of ['anon', 'authenticated', 'service_role'])
    assert.equal(sql(`select has_table_privilege('${role}','public.${table}','select,insert,update,delete')`), 'f');
  for (const [fn, expected] of [['care_insurer_lines(uuid)', 'false,false,false'], ...['care_insurer_invoice(uuid)', 'care_insurer_details(uuid,text,text)', 'care_insurer_split_ask(uuid)',
    'care_insurer_split_save(uuid,uuid,jsonb)', 'care_insurer_send_begin(uuid,uuid,text)', 'care_insurer_send_finish(uuid,boolean)'].map(name => [name, 'false,false,true'])])
    assert.equal(sql(`select string_agg(has_function_privilege(r,'public.${fn}','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`), expected, fn);

  const service = statement => sql(`begin; set local role service_role; ${statement}; commit;`);
  const reject = (action, code) => assert.throws(action, error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  const technician = randomUUID(), stranger = randomUUID(), expert = randomUUID(), otherExpert = randomUUID();
  sql(`insert into auth.users(id) values(${quote(technician)}),(${quote(stranger)});
    delete from public.user_roles where user_id in (${quote(technician)},${quote(stranger)});
    insert into public.user_roles(user_id,role) values(${quote(technician)},'technician'),(${quote(stranger)},'technician');
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
      select id,name,'Synthetic repairer',array['repair'],array['5000'],'2030-12-31' from (values(${quote(expert)}::uuid,'Itemised studio'),(${quote(otherExpert)}::uuid,'Other studio')) v(id,name);
    insert into public.care_technician_accounts(user_id,expert_id) values(${quote(technician)},${quote(expert)}),(${quote(stranger)},${quote(otherExpert)});`);
  const job = (service = 'repair') => {
    const id = randomUUID(), chosen = randomUUID(), guest = JSON.stringify({ name: 'Claim Owner', phone: '0400000000', email: 'owner@claim.test', postcode: '5000', suburb: 'Adelaide', vehicle: 'Synthetic Corolla', service, description: 'A synthetic scratch' });
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},gen_random_uuid(),repeat('c',64),${quote(guest)});
      insert into public.care_journeys(id,guest_request_id,state,customer_details,expert_id,starts_at,ends_at,completion_evidence)
        values(${quote(id)},${quote(id)},'in_progress','{"name":"Pat Example"}',${quote(expert)},now()-interval '40 hours',now()-interval '38 hours','[{}]');
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${quote(chosen)},${quote(id)},${quote(expert)},'Itemised studio','Synthetic','Repaint the rear bumper',60000,'selected',now()-interval '41 hours',now()-interval '40 hours',now()-interval '38 hours');
      insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
        values(${quote(id)},${quote(chosen)},75900,'held',${quote(`cs_test_${id.replaceAll('-', '')}`)},${quote(`pi_${id.replaceAll('-', '')}`)},now());
      update public.care_journeys set selected_quote_id=${quote(chosen)},state='completed' where id=${quote(id)};
      insert into public.care_journey_events(journey_id,type,occurred_at) values(${quote(id)},'completion_confirmed',now());`);
    return id;
  };
  const issue = () => service(`select public.care_issue_invoices('Example Pty Ltd','51 824 753 556',true,200)`);
  const read = id => JSON.parse(service(`select coalesce(public.care_insurer_invoice(${quote(id)}),'null')`));
  const id = job(), cleaning = job('cleaning');
  assert.equal(read(id), null, 'nothing before the invoice');
  reject(() => service(`select public.care_insurer_split_ask(${quote(id)})`), 'INVALID_TRANSITION');
  issue();
  assert.equal(read(cleaning), null, 'repairs only');
  assert.deepEqual(read(id).lines, [{ source: 'booking', description: 'Repaint the rear bumper', technician_price_cents: 60000 }]);

  service(`select public.care_insurer_details(${quote(id)},'CLM 42','EXAMPLE')`);
  reject(() => service(`select public.care_insurer_details(${quote(id)},'<b>',null)`), 'VALIDATION_FAILED');
  const save = (actor, split) => service(`select public.care_insurer_split_save(${quote(actor)},${quote(id)},${quote(JSON.stringify(split))})`);
  const split = [{ source: 'booking', work: 'Repaint the bumper', labour_cents: 40000, paint_cents: 15000, parts_cents: 0 }, { source: 'booking', work: 'New clips', labour_cents: 0, paint_cents: 0, parts_cents: 5000 }];
  reject(() => save(technician, split), 'INVALID_TRANSITION'); // Not asked for yet.
  assert.equal(service(`select public.care_insurer_split_ask(${quote(id)})`), 't');
  assert.equal(service(`select public.care_insurer_split_ask(${quote(id)})`), 'f', 'the technician is asked once');
  reject(() => save(stranger, split), 'NOT_FOUND');
  for (const bad of [split.slice(0, 1), [{ ...split[0], labour_cents: 40001 }, split[1]], [...split, { ...split[1], source: 'other' }]]) reject(() => save(technician, bad), 'SPLIT_TOTAL');
  for (const bad of [[], {}, [{ ...split[0], labour_cents: -1 }], [{ ...split[0], labour_cents: '40000' }], [{ ...split[0], extra: 1 }], [{ ...split[0], work: ' ' }]]) reject(() => save(technician, bad), 'VALIDATION_FAILED');
  assert.equal(save(technician, split), '1');
  assert.equal(save(technician, split), '1', 'sending the same again changes nothing');
  assert.equal(save(technician, [{ ...split[0], labour_cents: 39000, paint_cents: 16000 }, split[1]]), '2');
  const row = read(id);
  assert.deepEqual([row.claim_number, row.registration, row.repairer, row.split_version], ['CLM 42', 'EXAMPLE', 'Itemised studio', 2]);
  const view = insurerInvoiceView({ ...row, repairer: { name: row.repairer, abn: null }, damage: [] });
  assert.deepEqual(view.rows.map(item => item.amounts.at(-1)), ['$695.75', '$63.25']);

  // Emails: once per press, and not without limit.
  const begin = (key, email = 'claims@example.test') => service(`select public.care_insurer_send_begin(${quote(key)},${quote(id)},${quote(email)})`), key = randomUUID();
  assert.equal(begin(key), 'sending');
  service(`select public.care_insurer_send_finish(${quote(key)},false)`);
  assert.equal(begin(key), 'sending', 'a failed email can be tried again');
  service(`select public.care_insurer_send_finish(${quote(key)},true)`);
  assert.equal(begin(key), 'sent');
  reject(() => begin(key, 'other@example.test'), 'IDEMPOTENCY_CONFLICT');
  for (let more = 0; more < 9; more++) begin(randomUUID());
  reject(() => begin(randomUUID()), 'SEND_LIMIT');
  assert.equal(read(id).sends.length, 10);

  // Money that goes back to the customer can't be claimed from an insurer as well.
  sql(`update public.care_payments set status='refunding',refund_attempt_id=gen_random_uuid(),refund_source='skycar',refund_requested_cents=75900,refunded_by=${quote(technician)},refund_reason='A synthetic refund' where journey_id=${quote(id)}`);
  assert.equal(read(id), null);
  reject(() => begin(randomUUID()), 'INVALID_TRANSITION');
  reject(() => save(technician, split), 'INVALID_TRANSITION');
}
