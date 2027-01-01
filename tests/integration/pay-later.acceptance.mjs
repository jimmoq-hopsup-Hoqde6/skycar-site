import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { invoiceView } from '../../src/domain/care/invoice.mjs';

// D-049: bigger jobs paid over time with Zip.
export function verifyPayLater({ sql, quote }) {
  const service = statement => sql(`begin; set local role service_role; ${statement}; commit;`);
  const reject = (statement, code) => assert.throws(() => service(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  assert.equal(sql(`select string_agg(has_table_privilege(r,'public.care_pay_later',a)::text,',' order by r,a) from unnest(array['anon','authenticated','service_role']) r, unnest(array['insert','select']) a`), 'false,false,false,false,false,true');
  for (const fn of ['care_pay_later_record(uuid,text,integer)', 'care_pay_later_figures(uuid,text)'])
    assert.equal(sql(`select string_agg(has_function_privilege(r,'public.${fn}','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`), 'false,false,true', fn);

  const [staff, other, expert] = Array.from({ length: 3 }, randomUUID);
  sql(`insert into auth.users(id) values(${quote(staff)}),(${quote(other)});
    insert into public.user_roles(user_id,role) values(${quote(staff)},'admin'),(${quote(other)},'technician') on conflict do nothing;
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${quote(expert)},'Zip studio','Synthetic repairer',array['repair'],array['5000'],'2030-12-31');`);
  // Last month's figures count from noon on its 10th, in Adelaide.
  const mid = `((date_trunc('month',now() at time zone 'Australia/Adelaide')-interval '1 month'+interval '9 days 12 hours') at time zone 'Australia/Adelaide')`;
  const job = (paid = true) => {
    const id = randomUUID(), chosen = randomUUID(), payment = randomUUID(), token = id.replaceAll('-', '');
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},gen_random_uuid(),repeat('b',64),'{"name":"Zip Owner","vehicle":"Synthetic Corolla","service":"repair","postcode":"5000"}');
      insert into public.care_journeys(id,guest_request_id,state,customer_details,expert_id,starts_at,ends_at,completion_evidence)
        values(${quote(id)},${quote(id)},'in_progress','{"name":"Zip Owner"}',${quote(expert)},now()-interval '900 days',now()-interval '899 days','[{}]');
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${quote(chosen)},${quote(id)},${quote(expert)},'Zip studio','Synthetic','Repaint two doors',100000,'selected',now()-interval '901 days',now()-interval '900 days',now()-interval '899 days');
      insert into public.care_payments(id,journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
        select ${quote(payment)},${quote(id)},${quote(chosen)},total_price_cents,${paid ? `'held','cs_test_${token}','pi_${token}',${mid}` : `'awaiting_payment',null,null,null`} from public.care_reviewed_quotes where id=${quote(chosen)};
      update public.care_journeys set selected_quote_id=${quote(chosen)},state='completed' where id=${quote(id)};
      insert into public.care_journey_events(journey_id,type) values(${quote(id)},'completion_confirmed');`);
    return { id, payment, total: Number(sql(`select amount_cents from public.care_payments where id=${quote(payment)}`)) };
  };
  const record = (payment, fee, method = 'zip') => service(`select public.care_pay_later_record(${quote(payment)},${quote(method)},${fee})`);
  const figuresSql = (actor, period) => `select public.care_pay_later_figures(${quote(actor)},${quote(period)})`;
  const figures = (period = 'last_month') => JSON.parse(service(figuresSql(staff, period)));
  for (const actor of [other, randomUUID()]) reject(figuresSql(actor, 'all'), 'FORBIDDEN');
  reject(figuresSql(staff, 'forever'), 'VALIDATION_FAILED');

  // The fee can arrive later, a repeat changes nothing, and it is never lost again.
  const before = figures(), zip = job(), card = job(), unpaid = job(false);
  assert.equal(record(zip.payment, 'null'), 't');
  assert.deepEqual(figures(), { pay_later_cents: before.pay_later_cents + zip.total, pay_later_payments: before.pay_later_payments + 1, pay_later_fees_cents: before.pay_later_fees_cents, pay_later_fees_missing: before.pay_later_fees_missing + 1 });
  for (const fee of ['5520', 'null', '5520']) record(zip.payment, fee);
  assert.deepEqual(figures(), { pay_later_cents: before.pay_later_cents + zip.total, pay_later_payments: before.pay_later_payments + 1, pay_later_fees_cents: before.pay_later_fees_cents + 5520, pay_later_fees_missing: before.pay_later_fees_missing });
  for (const ignored of [unpaid.payment, randomUUID()]) assert.equal(record(ignored, '100'), 'f', 'unpaid bookings and extra work are not counted');
  reject(`select public.care_pay_later_record(${quote(card.payment)},'card',100)`, 'violates check constraint');

  // The invoice names Zip only on that job, and can still be printed.
  service(`select public.care_issue_invoices('Example Pty Ltd','51 824 753 556',true,200)`);
  const label = item => invoiceView(JSON.parse(sql(`select to_jsonb(i) from public.care_invoices i where journey_id=${quote(item.id)} and kind='invoice'`))).totals.map(([text]) => text).find(text => text.startsWith('Paid'));
  assert.deepEqual([label(zip), label(card)], ['Paid with Zip', 'Paid by card']);
}
