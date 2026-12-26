import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { invoiceView } from '../../src/domain/care/invoice.mjs';

// One invoice per finished, paid job; one adjustment note per refund; numbers in order; nobody else can read them.
export async function verifyInvoices({ sql, quote, result, garageCreate, carePayload, auth }) {
  for (const role of ['anon', 'authenticated']) for (const action of ['select', 'insert', 'update', 'delete']) {
    assert.equal(sql(`select has_table_privilege('${role}','public.care_invoices','${action}')`), 'f');
  }
  assert.equal(sql(`select string_agg(has_table_privilege('service_role','public.care_invoices',a)::text,',' order by a) from unnest(array['delete','insert','select','update']) a`), 'false,false,true,false');
  for (const fn of ['care_issue_invoices(text,text,boolean,integer)', 'care_invoice_save(uuid,uuid)', 'care_claim_invoice_emails(integer)', 'care_finish_invoice_email(uuid,text,text)']) {
    assert.equal(sql(`select string_agg(has_function_privilege(r,'public.${fn}','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`), 'false,false,true', fn);
  }
  // GST in a quote total always matches one eleventh of it, so an invoice agrees with the price the customer accepted.
  assert.equal(sql(`select count(*) from generate_series(1,200000) p, public.care_job_price(p) x where public.care_gst_within(x.total_cents) <> x.gst_cents`), '0');

  const service = statement => sql(`begin; set local role service_role; ${statement}; commit;`);
  const issueSql = (gst = true) => `select public.care_issue_invoices('Example Pty Ltd','51 824 753 556',${gst},200)`;
  const issue = gst => Number(service(issueSql(gst)));
  const reject = (action, code) => assert.throws(action, error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  reject(() => service(`select public.care_issue_invoices('Example Pty Ltd','51824753556',true,5)`), 'VALIDATION_FAILED');
  reject(() => service(`select public.care_issue_invoices('Example Pty Ltd','51 824 753 556',null,5)`), 'VALIDATION_FAILED');
  issue(); // Clear jobs finished by the earlier suites.

  const customer = randomUUID(), other = randomUUID(), staff = randomUUID(), expert = randomUUID();
  sql(`insert into auth.users(id) values(${quote(customer)}),(${quote(other)}),(${quote(staff)});
    insert into public.user_roles(user_id,role) select u,'customer' from unnest(array[${quote(customer)},${quote(other)}]::uuid[]) u on conflict do nothing;
    insert into public.user_roles(user_id,role) values(${quote(staff)},'admin');
    delete from public.user_roles where user_id=${quote(staff)} and role='customer';
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
      values(${quote(expert)},'Invoice studio','Synthetic repairer',array['repair'],array['5000'],'2030-12-31');`);
  const guest = JSON.stringify({ name: 'Invoice Owner', phone: '0400000000', email: 'owner@invoice.test', postcode: '5000', suburb: 'Adelaide', vehicle: 'Synthetic Corolla', service: 'repair', description: 'A synthetic scratch' });
  const job = ({ account = false, state = 'completed', paid = true, event = 'completion_confirmed' } = {}) => {
    let id = randomUUID(), vehicle = null;
    if (account) {
      vehicle = garageCreate(customer, randomUUID(), 'Invoice car').id;
      id = JSON.parse(sql(auth(customer, `select public.care_submit_request(gen_random_uuid(),${quote(carePayload(vehicle))}::jsonb)`)).split('\n')[0]).request.id;
    } else sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},gen_random_uuid(),repeat('f',64),${quote(guest)})`);
    const chosen = randomUUID();
    sql(`insert into public.care_journeys(id,${account ? 'account_request_id' : 'guest_request_id'},state,customer_details,expert_id,starts_at,ends_at,completion_evidence)
        values(${quote(id)},${quote(id)},'in_progress','{"name":"Pat Example"}',${quote(expert)},now()-interval '30 hours',now()-interval '28 hours','[{}]');
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${quote(chosen)},${quote(id)},${quote(expert)},'Invoice studio','Synthetic','Repaint the rear bumper',60000,'selected',now()-interval '31 hours',now()-interval '30 hours',now()-interval '28 hours');
      ${paid ? `insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
        values(${quote(id)},${quote(chosen)},75900,'held',${quote(`cs_test_${id.replaceAll('-', '')}`)},${quote(`pi_${id.replaceAll('-', '')}`)},now());` : ''}
      update public.care_journeys set selected_quote_id=${quote(chosen)},state=${quote(state)} where id=${quote(id)};
      ${event ? `insert into public.care_journey_events(journey_id,type,occurred_at) values(${quote(id)},${quote(event)},now());` : ''}`);
    return { id, vehicle };
  };
  const rows = j => JSON.parse(sql(`select coalesce(jsonb_agg(to_jsonb(i) order by number),'[]') from public.care_invoices i where journey_id=${quote(j.id)}`));

  // Nothing before the work is completed and paid, then exactly one, even when two servers ask at once.
  const working = job({ state: 'in_progress', event: null }), unpaid = job({ paid: false }), done = job({ account: true });
  const both = await Promise.all([result(issueSql()), result(issueSql())]);
  assert.deepEqual(both.map(answer => Number(answer.value)).sort(), [0, 1]);
  assert.equal(rows(working).length + rows(unpaid).length, 0);
  const [invoice] = rows(done);
  assert.equal(invoice.owner_user_id, customer);
  assert.equal(invoice.vehicle_id, done.vehicle);
  assert.equal(invoice.document.buyer, 'Pat Example');
  assert.deepEqual([invoice.document.total_cents, invoice.document.gst_cents, invoice.document.card_cents], [75900, 6900, 75900]);
  assert.equal(invoiceView(invoice).title, 'Tax invoice');
  assert.equal(issue(), 0);
  assert.equal(sql(`select count(*) = max(number) - min(number) + 1 from public.care_invoices`), 't', 'numbers have no gaps');
  reject(() => sql(`update public.care_invoices set document='{}' where id=${quote(invoice.id)}`), 'INVALID_TRANSITION');

  // The customer signs off first (D-023), or the job finishes by itself. After 7 days it is due without either.
  const waiting = job({ event: 'work_completed' }), untouched = job({ event: null });
  assert.equal(issue(), 0);
  sql(`insert into public.care_journey_events(journey_id,type,occurred_at) values(${quote(waiting.id)},'completion_auto_confirmed',now())`);
  assert.equal(issue(), 1);
  assert.equal(rows(waiting).length, 1);
  sql(`insert into public.care_journey_events(journey_id,type,occurred_at) values(${quote(untouched.id)},'work_completed',now()-interval '8 days')`);
  assert.equal(issue(), 1);
  assert.equal(rows(untouched).length, 1);
  assert.equal(sql(`select string_agg(has_function_privilege(r,'public.care_invoice_due(uuid)','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`), 'false,false,false');

  // Not registered for GST: no GST anywhere.
  const plain = job();
  issue(false);
  const [unregistered] = rows(plain);
  assert.equal(unregistered.document.gst_cents, null);
  assert.doesNotMatch(JSON.stringify(invoiceView(unregistered)), /gst|tax/i);

  // A guest's invoice is in no Garage until a signed-in customer saves it, and then only theirs.
  assert.equal(unregistered.owner_user_id, null);
  reject(() => service(`select public.care_invoice_save(${quote(plain.id)},${quote(staff)})`), 'FORBIDDEN');
  reject(() => service(`select public.care_invoice_save(${quote(working.id)},${quote(customer)})`), 'NOT_FOUND');
  service(`select public.care_invoice_save(${quote(plain.id)},${quote(customer)})`);
  service(`select public.care_invoice_save(${quote(plain.id)},${quote(customer)})`);
  reject(() => service(`select public.care_invoice_save(${quote(plain.id)},${quote(other)})`), 'INVALID_TRANSITION');
  assert.equal(rows(plain)[0].owner_user_id, customer);

  // A refund after the invoice gets one adjustment note, only once Stripe has confirmed it.
  sql(`select * from public.care_refund_begin(${quote(done.id)},${quote(staff)},'The customer asked for a refund.')`);
  assert.equal(issue(), 0);
  sql(`select public.care_refund_apply(p.id,p.refund_attempt_id,'re_testinvoice','succeeded',75900) from public.care_payments p where journey_id=${quote(done.id)}`);
  assert.equal(issue(), 1);
  assert.equal(issue(), 0);
  const note = rows(done)[1];
  assert.deepEqual([note.kind, note.document.total_cents, note.document.gst_cents, note.document.invoice_number, note.owner_user_id], ['adjustment', 75900, 6900, invoice.number, customer]);
  assert.equal(invoiceView(note).title, 'Adjustment note');

  // Extra work, a referral discount and a voucher, against stand-ins with the columns those features use. Rolled back after.
  const mixed = job(), extra = [randomUUID(), randomUUID(), randomUUID(), randomUUID()], friend = randomUUID(), voucher = randomUUID();
  const output = sql(`begin;
    alter table if exists public.care_extra_work rename to care_extra_work_real;
    alter table if exists public.care_booking_credits rename to care_booking_credits_real;
    alter table if exists public.care_credits rename to care_credits_real;
    create table public.care_extra_work(id uuid, journey_id uuid, description text, total_price_cents integer, status text, payment_status text, paid_at timestamptz);
    create table public.care_credits(id uuid, kind text);
    create table public.care_booking_credits(journey_id uuid, credit_id uuid, status text, amount_cents integer);
    alter table public.care_payments add column if not exists credit_cents integer not null default 0;
    insert into public.care_credits values(${quote(friend)},'referral_friend'),(${quote(voucher)},'voucher');
    insert into public.care_booking_credits values(${quote(mixed.id)},${quote(friend)},'used',2000),(${quote(mixed.id)},${quote(voucher)},'used',10000);
    update public.care_payments set amount_cents=63900, credit_cents=12000 where journey_id=${quote(mixed.id)};
    insert into public.care_extra_work values
      (${quote(extra[0])},${quote(mixed.id)},'Dent found under the bumper',12650,'approved','held',now()),
      (${quote(extra[1])},${quote(mixed.id)},'Asked for and said no',5000,'declined',null,null),
      (${quote(extra[2])},${quote(mixed.id)},'Paid too late',5000,'closed','held',now()),
      (${quote(extra[3])},${quote(mixed.id)},'Refund on its way',5000,'approved','refunding',now());
    ${issueSql()};
    update public.care_extra_work set payment_status='refunded' where id=${quote(extra[3])};
    ${issueSql()};
    update public.care_extra_work set payment_status='refunded' where id=${quote(extra[0])};
    ${issueSql()};
    select jsonb_agg(document order by number) from public.care_invoices where journey_id=${quote(mixed.id)};
    rollback;`).split('\n');
  assert.deepEqual(output.slice(0, 3), ['0', '1', '1'], 'waits for the extra refund, then invoices, then adjusts');
  const [full, partly] = JSON.parse(output[3]);
  assert.deepEqual(full.lines.map(line => line.amount_cents), [75900, 12650]);
  // $759.00 + $126.50 - $20.00 off. The voucher pays part of the price, so GST is still on all of it.
  assert.deepEqual([full.discount_cents, full.total_cents, full.gst_cents, full.voucher_cents, full.card_cents], [2000, 86550, 7868, 10000, 76550]);
  assert.deepEqual([partly.total_cents, partly.gst_cents, partly.lines[0].source], [12650, 1150, extra[0]]);

  // Emails: claimed once, retried, then finished.
  sql('alter table auth.users add column if not exists email text');
  const claim = () => JSON.parse(service(`select coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.care_claim_invoice_emails(50) c`));
  const mine = claim().find(row => row.id === unregistered.id);
  assert.equal(mine.email, 'owner@invoice.test');
  assert.equal(claim().length, 0);
  const finish = (outcome, error) => service(`select public.care_finish_invoice_email(${quote(unregistered.id)},'${outcome}',${error ? quote(error) : 'null'})`);
  assert.equal(finish('retry', 'PROVIDER_HTTP_500'), 'pending');
  assert.equal(claim().length, 0, 'waits before trying again');
  sql(`update public.care_invoices set email_due_at=now() where id=${quote(unregistered.id)}`);
  assert.equal(claim().length, 1);
  assert.equal(finish('sent'), 'sent');
  reject(() => finish('sent'), 'INVALID_TRANSITION');
}
