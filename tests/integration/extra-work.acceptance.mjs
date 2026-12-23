import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { careJobPrice, careTechnicianPayout } from '../../src/domain/care/pricing.mjs';

// D-018: extra work found on site is approved by paying for it, and never touches the booked job's money.
export async function verifyExtraWork({ sql, quote, result }) {
  const [staff, tech, otherTech, expert, otherExpert] = Array.from({ length: 5 }, randomUUID);
  const at = hours => new Date(Date.now() + hours * 3600000).toISOString();
  const guest = JSON.stringify({ name: 'Extra Owner', phone: '0400000000', email: 'owner@extra.test', postcode: '5000', suburb: 'Adelaide', vehicle: 'Synthetic Corolla', service: 'repair', description: 'A synthetic scratch' });
  const reject = (action, code) => assert.throws(action, error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);

  for (const role of ['anon', 'authenticated', 'service_role']) {
    assert.equal(sql(`select string_agg(has_table_privilege('${role}','public.care_extra_work',a)::text,',' order by a) from unnest(array['delete','insert','select','update']) a`),
      role === 'service_role' ? 'false,false,true,false' : 'false,false,false,false');
  }
  assert.equal(sql(`select relrowsecurity from pg_class where oid='public.care_extra_work'::regclass`), 't');
  assert.equal(sql(`select count(*) filter (where has_function_privilege('anon',oid,'execute') or has_function_privilege('authenticated',oid,'execute')), count(*) filter (where has_function_privilege('service_role',oid,'execute'))
    from pg_proc where pronamespace='public'::regnamespace and proname like 'care\\_extra\\_%'`), '0|10', 'only the server can use extra work');

  sql(`insert into auth.users(id) values(${quote(staff)}),(${quote(tech)}),(${quote(otherTech)});
    insert into public.user_roles(user_id,role) values(${quote(staff)},'admin'),(${quote(tech)},'technician'),(${quote(otherTech)},'technician') on conflict do nothing;
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
      select e,'Extra studio','Synthetic repairer',array['repair'],array['5000'],'2030-12-31' from unnest(array[${quote(expert)},${quote(otherExpert)}]::uuid[]) e;
    insert into public.care_technician_accounts(user_id,expert_id) values(${quote(tech)},${quote(expert)}),(${quote(otherTech)},${quote(otherExpert)});
    select * from public.care_payout_account_save(${quote(expert)},'acct_extra',true);`);
  let count = 0;
  // Jobs sit in separate weeks, so the technician's calendar never clashes.
  const job = ({ state = 'in_progress', starts = -200 * ++count, paid = true } = {}) => {
    const id = randomUUID(), key = randomUUID(), chosen = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},${quote(key)},repeat('e',64),${quote(guest)});
      insert into public.care_journeys(id,guest_request_id,state,customer_details,expert_id,starts_at,ends_at,completion_evidence)
        values(${quote(id)},${quote(id)},${quote(state)},'{}',${quote(expert)},${quote(at(starts))},${quote(at(starts + 2))},'[{}]');
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${quote(chosen)},${quote(id)},${quote(expert)},'Extra studio','Synthetic','Synthetic booked quote',20000,'selected',${quote(at(starts - 1))},${quote(at(starts))},${quote(at(starts + 2))});
      update public.care_journeys set selected_quote_id=${quote(chosen)} where id=${quote(id)};
      ${paid ? `insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
        values(${quote(id)},${quote(chosen)},25300,'held','cs_test_booked${count}x${id.slice(0, 4)}','pi_booked${count}x${id.slice(0, 4)}',now());` : ''}`);
    return { id, key };
  };
  const service = statement => sql(`begin; set local role service_role; ${statement}; commit;`);
  const send = (j, { who = tech, id = randomUUID(), description = 'The dent runs into the rear door.', price = 10000 } = {}) => {
    service(`select public.care_extra_work_send(${quote(who)},${quote(id)},${quote(j.id)},${quote(description)},${price})`);
    return id;
  };
  const end = (j, extra, who) => service(`select public.care_extra_work_end(${who ? quote(who) : 'null'},${quote(extra)},${quote(j.id)})`);
  const pay = (j, extra) => service(`select public.care_extra_work_pay(${quote(extra)},${quote(j.id)})`);
  const total = careJobPrice(10000).total_cents;
  const paidSql = (extra, ref, amount = total) => `select public.care_extra_work_mark_paid(${quote(extra)},'cs_test_${ref}','pi_${ref}',${amount},'aud')`;
  const markPaid = (extra, ref, amount) => service(paidSql(extra, ref, amount));
  const shown = extra => sql(`select status,payment_status,payout_status from public.care_extra_work where id=${quote(extra)}`);

  // Who can send it, and when.
  const first = job();
  reject(() => send(first, { who: otherTech }), 'NOT_FOUND');
  reject(() => send(first, { who: staff }), 'NOT_FOUND');
  reject(() => send(first, { description: 'Dent' }), 'VALIDATION_FAILED');
  reject(() => send(first, { price: 0 }), 'VALIDATION_FAILED');
  reject(() => send(job({ paid: false })), 'PAYMENT_REQUIRED');
  reject(() => send(job({ state: 'scheduled', starts: 3000 })), 'INVALID_TRANSITION');
  send(job({ state: 'scheduled', starts: 0.5 }));
  sql(`update public.care_journeys set state='cancelled' where state='scheduled' and expert_id=${quote(expert)}`);

  // Sent once, at the customer's full price. A no leaves the booked job as it was.
  const declined = send(first);
  assert.equal(send(first, { id: declined }), declined);
  reject(() => send(first, { id: declined, price: 20000 }), 'IDEMPOTENCY_CONFLICT');
  assert.equal(sql(`select count(*),max(total_price_cents) from public.care_extra_work where journey_id=${quote(first.id)}`), `1|${total}`);
  reject(() => send(first), 'INVALID_TRANSITION');
  reject(() => end(first, declined, otherTech), 'NOT_FOUND');
  const before = sql(`select to_jsonb(p) from public.care_payments p where journey_id=${quote(first.id)}`);
  end(first, declined); end(first, declined);
  assert.equal(shown(declined), 'declined|none|none');
  reject(() => pay(first, declined), 'INVALID_TRANSITION');
  assert.equal(sql(`select state from public.care_journeys where id=${quote(first.id)}`), 'in_progress');

  // Approved only by paying the exact price, once.
  const extra = send(first);
  reject(() => pay(job(), extra), 'NOT_FOUND');
  pay(first, extra);
  service(`select public.care_extra_work_attach_session(${quote(extra)},'cs_test_extraone')`);
  assert.equal(markPaid(extra, 'extraone', total - 1), 'mismatch');
  assert.equal(shown(extra), 'sent|none|none');
  assert.equal(markPaid(extra, 'extraone'), 'held');
  assert.equal(markPaid(extra, 'extraone'), 'held');
  assert.equal(markPaid(extra, 'extratwo'), 'duplicate');
  assert.equal(markPaid(randomUUID(), 'nothing'), 'unknown');
  assert.equal(shown(extra), 'approved|held|none');
  reject(() => end(first, extra), 'INVALID_TRANSITION');
  reject(() => service(`select public.care_extra_work_attach_session(${quote(extra)},'cs_test_extrathree')`), 'INVALID_TRANSITION');

  // Taken back or unanswered: a payment that still lands is never approval.
  const withdrawn = send(first);
  end(first, withdrawn, tech);
  assert.equal(markPaid(withdrawn, 'latewithdrawn'), 'late');
  assert.equal(shown(withdrawn), 'withdrawn|held|none');
  const unanswered = send(first);
  sql(`update public.care_journeys set state='completed',completion_review_state='awaiting_review' where id=${quote(first.id)}`);
  assert.equal(shown(unanswered), 'closed|none|none');
  assert.equal(markPaid(unanswered, 'lateclosed'), 'late');
  assert.equal(markPaid(unanswered, 'lateclosed'), 'late');
  reject(() => send(first), 'INVALID_TRANSITION');
  assert.equal(sql(`select to_jsonb(p) from public.care_payments p where journey_id=${quote(first.id)}`), before, 'the booked payment never changes');

  // The technician is paid for it only once both sides confirm, and never while a problem is open.
  const prepare = id => service(`select concat_ws(',',coalesce(blocked,'-'),coalesce(status,'-'),coalesce(amount_cents::text,'-'),coalesce(stripe_payment_intent_id,'-')) from public.care_extra_payout_prepare(${quote(id)})`);
  const claim = id => service(`select outcome,reconcile,may_send from public.care_extra_payout_claim(${quote(id)})`);
  const record = (id, transfer, outcome) => service(`select public.care_extra_payout_record(${quote(id)},(select payout_claim_token from public.care_extra_work where id=${quote(id)}),${transfer ? quote(transfer) : 'null'},'${outcome}')`);
  const review = (j, action, payload = {}) => service(`select public.care_customer_completion_review_command(null,${quote(j.key)},gen_random_uuid(),'${action}',${quote(j.id)},${quote(JSON.stringify(payload))})`);
  const problem = j => service(`select public.care_work_problem_command(null,${quote(j.key)},gen_random_uuid(),'withdraw_issue',${quote(j.id)},'{}')`);
  assert.equal(prepare(extra), 'not_confirmed,-,-,-');
  review(first, 'report_completion_issue', { details: 'The door colour does not match.' });
  assert.equal(prepare(extra), 'not_confirmed,-,-,-', 'an open problem holds it');
  problem(first);
  sql(`insert into public.care_journey_events(journey_id,type) values(${quote(first.id)},'work_completed')`);
  review(first, 'confirm_completion');
  assert.equal(prepare(extra), 'not_technician_completed,-,-,-');
  sql(`insert into public.audit_events(action,resource_type,resource_id,metadata) values('care.technician_complete','care_journey',${quote(first.id)},jsonb_build_object('expert_id',${quote(expert)}::text))`);
  assert.equal(prepare(extra), 'payouts_not_ready,-,-,-');
  sql(`select public.care_payout_account_set_enabled('acct_extra',true)`);
  assert.equal(claim(extra), 'blocked|f|f', 'nothing is sent before it is prepared');
  assert.equal(prepare(extra), `-,pending,${careTechnicianPayout(10000, { gstRegistered: true }).total_cents},pi_extraone`);
  assert.equal(prepare(withdrawn), 'not_paid,-,-,-', 'unapproved work is never paid out');
  review(first, 'report_completion_issue', { details: 'The door paint is lifting now.' });
  assert.equal(claim(extra), 'blocked|f|f', 'a problem reported after confirming holds it again');
  problem(first); review(first, 'confirm_completion');

  // A refund and a payout can never both go through.
  const begin = (j, id, reason = 'The customer asked for a refund.') => service(`select resumed,requested_cents,amount_cents from public.care_extra_refund_begin(${quote(id)},${quote(j.id)},${quote(staff)},${reason ? quote(reason) : 'null'})`);
  const attempt = id => sql(`select refund_attempt_id from public.care_extra_work where id=${quote(id)}`);
  const sync = (ref, refunds, notCreated = false) => service(`select public.care_extra_refund_sync('pi_${ref}',${quote(JSON.stringify(refunds))},${notCreated})`);
  assert.equal(claim(extra), 'claimed|f|t');
  assert.equal(claim(extra), 'busy|f|f');
  reject(() => begin(first, extra), 'PAYOUT_IN_FLIGHT');
  assert.equal(record(extra, null, 'unknown'), 'sending');
  reject(() => begin(first, extra), 'PAYOUT_IN_FLIGHT');
  assert.equal(claim(extra), 'claimed|t|t', 'an unresolved send is looked up first');
  assert.equal(record(extra, null, 'not_sent'), 'pending');
  assert.equal(claim(extra), 'claimed|f|t');
  assert.equal(record(extra, 'tr_extraone', 'transferred'), 'transferred');
  assert.equal(record(extra, 'tr_extraone', 'transferred'), 'transferred');
  reject(() => record(extra, 'tr_other', 'transferred'), 'INVALID_TRANSITION');
  assert.equal(claim(extra), 'transferred|f|f');
  reject(() => begin(first, extra), 'TECHNICIAN_PAID');

  // Refunds: a reason, then Stripe's word for it.
  reject(() => begin(first, withdrawn, null), 'VALIDATION_FAILED');
  reject(() => begin(first, withdrawn, 'short'), 'VALIDATION_FAILED');
  reject(() => begin(job(), withdrawn), 'NOT_FOUND');
  assert.equal(begin(first, withdrawn), `f|${total}|${total}`);
  assert.equal(begin(first, withdrawn, null), `t|${total}|${total}`);
  const refund = (id, status, amount = total, ref = 're_mine') => ({ id: ref, status, amount, attempt: id ? attempt(id) : null });
  assert.equal(sync('latewithdrawn', []), 'refunding', 'not visible yet is not a failure');
  assert.equal(sync('latewithdrawn', [refund(withdrawn, 'pending')]), 'refunding');
  assert.equal(sync('latewithdrawn', [refund(withdrawn, 'failed')]), 'held');
  begin(first, withdrawn);
  assert.equal(sync('latewithdrawn', [], true), 'held', 'Stripe refused to create it');
  begin(first, withdrawn);
  assert.equal(sync('latewithdrawn', [refund(withdrawn, 'succeeded')]), 'refunded');
  assert.equal(shown(withdrawn), 'withdrawn|refunded|none');
  reject(() => begin(first, withdrawn), 'INVALID_TRANSITION');
  assert.equal(sync('nothing', []), 'unknown');
  // Started in Stripe itself, in part and then in full.
  assert.equal(sync('lateclosed', [refund(null, 'pending', 500, 're_dash')]), 'refunding');
  assert.equal(sync('lateclosed', [refund(null, 'succeeded', 500, 're_dash')]), 'partial');
  assert.equal(begin(first, unanswered), `f|${total - 500}|${total}`, 'the rest is refunded');
  assert.equal(sync('lateclosed', [refund(null, 'succeeded', 500, 're_dash'), refund(unanswered, 'succeeded', total - 500, 're_rest')]), 'refunded');

  // Once the whole job is being refunded, its extra work can't be paid for or paid out.
  const second = job();
  const open = send(second);
  sql(`select * from public.care_refund_begin(${quote(second.id)},${quote(staff)},'The customer asked for a refund.')`);
  reject(() => pay(second, open), 'INVALID_TRANSITION');
  assert.equal(markPaid(open, 'refundedjob'), 'late');

  // A no and a payment at the same moment: whichever is first wins, and money without approval is never lost.
  for (let round = 0; round < 5; round++) {
    const j = job(), id = send(j);
    await Promise.all([result(paidSql(id, `race${round}x`)), result(`select public.care_extra_work_end(null,${quote(id)},${quote(j.id)})`)]);
    assert.ok(['approved|held|none', 'declined|held|none'].includes(shown(id)), shown(id));
  }
}
