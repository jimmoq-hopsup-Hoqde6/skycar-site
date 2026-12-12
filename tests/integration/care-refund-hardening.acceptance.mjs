import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// 20261214090000_care_refund_hardening.sql (review of #197). Disposable database only.
export async function verifyCareRefundHardening({sql, quote}) {
  let checks = 0;
  const equal = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const fails = (statement, code, label = code) => {
    assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), label);
    checks++;
  };
  const service = s => `begin;set local role service_role;${s};commit;`;

  const admin = randomUUID(), tech = randomUUID(), expert = randomUUID(), run = randomUUID().replaceAll('-', '').slice(0, 10);
  sql(`insert into auth.users(id) values(${quote(admin)}),(${quote(tech)});
     insert into public.user_roles(user_id,role) values(${quote(admin)},'admin'),(${quote(tech)},'technician') on conflict do nothing;
     insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
       values(${quote(expert)},'Hardening expert','Synthetic hardening specialist',array['repair'],array['5000'],'2030-12-31');
     insert into public.care_technician_accounts(expert_id,user_id) values(${quote(expert)},${quote(tech)});
     select * from public.care_payout_account_save(${quote(expert)}::uuid,'acct_testhard${run}',true);
     select public.care_payout_account_set_enabled('acct_testhard${run}',true);`);
  let n = 0;
  // A confirmed booking whose appointment has begun, with a held $253 payment (technician $200).
  const booking = ({ held = true } = {}) => {
    const id = randomUUID(); n++;
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},gen_random_uuid(),${quote(String(n % 10).repeat(64))},
         '{"name":"Owner","phone":"0400000000","postcode":"5000","suburb":"Adelaide","vehicle":"Hardening fixture","service":"repair","description":"Synthetic hardening request"}');
       insert into public.care_journeys(id,guest_request_id,customer_details,state,expert_id,starts_at,ends_at)
         values(${quote(id)},${quote(id)},'{"postcode":"5000"}','scheduled',${quote(expert)},clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 hour');`);
    const q = sql(`insert into public.care_reviewed_quotes(journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
      values(${quote(id)},${quote(expert)},'Hardening expert','Synthetic','Synthetic hardening quote',20000,'selected',clock_timestamp()-interval '2 hours',clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 hour') returning id`).split('\n')[0];
    sql(`update public.care_journeys set selected_quote_id=${quote(q)}::uuid where id=${quote(id)}::uuid;`);
    if (held) sql(`insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
         values(${quote(id)},${quote(q)},25300,'held','cs_test_hard${run}${n}','pi_testhard${run}${n}',clock_timestamp())`);
    return { id, quote: q, payment: held ? sql(`select id from public.care_payments where journey_id=${quote(id)}::uuid`) : null, pi: `pi_testhard${run}${n}` };
  };
  const status = b => sql(`select concat_ws(',',status,coalesce(stripe_refund_id,'-'),coalesce(refund_reason,'-'),(refunded_by is not null)::text) from public.care_payments where id=${quote(b.payment)}::uuid`).replaceAll(run, '');
  const reason = 'Customer cancelled before the appointment.';
  const begin = b => sql(`select concat_ws(',',amount_cents,coalesce(stripe_refund_id,'-'),resumed) from public.care_refund_begin(${quote(b.id)}::uuid,${quote(admin)}::uuid,${quote(reason)})`).replaceAll(run, '');
  const apply = (b, refund, st, amount) => sql(`select public.care_refund_apply(${quote(b.payment)}::uuid,${refund ? quote(refund + run) : 'null'},${quote(st)},${amount ?? 'null'})`);

  // ---- 1. Refund outcomes: only a full succeeded refund completes; uncertainty keeps the audit details. --
  const a = booking();
  equal(begin(a), '25300,-,f', 'refund begins');
  equal(apply(a, 're_testa', 'pending', 25300), 'refunding', 'pending is not completed');
  equal(status(a), `refunding,re_testa,${reason},true`, 'pending keeps the refund id, approver and reason');
  equal(apply(a, 're_testa', 'requires_action', 25300), 'refunding', 'requires_action is not completed');
  equal(apply(a, null, 'unknown', null), 'refunding', 'an unknown outcome (timeout) is not reverted');
  equal(status(a), `refunding,re_testa,${reason},true`, 'timeout keeps approver and reason');
  equal(begin(a), '25300,re_testa,t', 'retry resumes with the known refund id');
  equal(apply(a, 're_other', 'succeeded', 25300), 'refunding', 'a result for a different refund is ignored');
  equal(apply(a, 're_testa', 'succeeded', 10000), 'refunding', 'a partial success does not complete');
  equal(apply(a, 're_testa', 'succeeded', 25300), 'refunded', 'delayed success completes');
  equal(apply(a, 're_testa', 'failed', 25300), 'refunded', 'replay after completion changes nothing');

  const b = booking();
  begin(b);
  equal(apply(b, null, 'not_created', null), 'held', 'Stripe refused and lists no refund: held again');
  equal(status(b), 'held,-,-,false', 'reverting clears approver and reason');
  begin(b); apply(b, 're_testb', 'pending', 25300);
  equal(apply(b, null, 'not_created', null), 'refunding', 'not_created cannot override a known refund');
  equal(apply(b, 're_testb', 'failed', 25300), 'held', 'delayed failure restores held');
  begin(b); apply(b, 're_testb2', 'pending', 25300);
  equal(apply(b, 're_testb2', 'canceled', 25300), 'held', 'cancellation restores held');

  // ---- 2. Refunds reported by Stripe (events or the refund list), including dashboard refunds. ---------
  const ext = (b, refund, st, total) => sql(`select public.care_refund_record_external(${quote(b.pi)},${quote(refund + run)},${quote(st)},${total})`);
  const c = booking();
  equal(ext(c, 're_dashp', 'succeeded', 10000), 'partial', 'partial dashboard refund is surfaced');
  equal(sql(`select concat_ws(',',status,partial_refunded_cents,(partial_refund_noted_at is not null)::text) from public.care_payments where id=${quote(c.payment)}::uuid`), 'held,10000,true', 'partial is stored for staff');
  equal(ext(c, 're_dashp', 'succeeded', 10000), 'partial', 'repeated partial event is idempotent');
  equal(sql(`select partial_refunded_cents from public.care_payment_summary(${quote(c.id)}::uuid)`), '10000', 'summary shows the partial refund');
  equal(ext(c, 're_dashpend', 'pending', 25300), 'held', 'a pending dashboard refund does not complete');
  equal(ext(c, 're_dash2', 'succeeded', 25300), 'refunded', 'cumulative full refund completes');
  equal(ext(c, 're_dash2', 'succeeded', 25300), 'refunded', 'repeated event is idempotent');
  const d = booking();
  begin(d);
  equal(ext(d, 're_testd', 'pending', 0), 'refunding', 'event for Skycar\'s own pending refund keeps it refunding');
  equal(ext(d, 're_testd', 'succeeded', 25300), 'refunded', 'event for Skycar\'s own refund completes it');
  equal(sql(`select public.care_refund_record_external('pi_unknownpi','re_x','succeeded',100)`), 'unknown');
  fails(`select public.care_refund_record_external(${quote(d.pi)},null,'succeeded',100)`, 'VALIDATION_FAILED', 'refund details are required');

  // ---- 3. Transfers and refunds are serialised by the payout claim. -----------------------------------
  const payoutFor = b => {
    sql(`update public.care_journeys set state='completed' where id=${quote(b.id)}::uuid;
       update public.care_journeys set completion_review_state='confirmed' where id=${quote(b.id)}::uuid;
       insert into public.audit_events(action,resource_type,resource_id,metadata) values('care.technician_complete','care_journey',${quote(b.id)},jsonb_build_object('expert_id',${quote(expert)}::text));
`);
    return sql(`select payout_id from public.care_payout_prepare(${quote(b.id)}::uuid)`);
  };
  // Transfer first: claimed, Stripe accepted, local record not yet saved -> refunds are blocked.
  const e = booking(); const pe = payoutFor(e);
  equal(sql(`select public.care_payout_claim(${quote(pe)}::uuid)`), 'claimed', 'payout claimed for sending');
  fails(`select * from public.care_refund_begin(${quote(e.id)}::uuid,${quote(admin)}::uuid,${quote(reason)})`, 'PAYOUT_IN_FLIGHT', 'no refund while a transfer is in flight');
  equal(sql(`select public.care_payout_record_attempt(${quote(pe)}::uuid,null,false)`), 'sending', 'unknown transfer outcome stays sending');
  fails(`select * from public.care_refund_begin(${quote(e.id)}::uuid,${quote(admin)}::uuid,${quote(reason)})`, 'PAYOUT_IN_FLIGHT', 'still blocked while unresolved');
  equal(sql(`select coalesce(blocked,status) from public.care_payout_prepare(${quote(e.id)}::uuid)`), 'sending', 'unresolved payout is offered for retry');
  equal(sql(`select public.care_payout_claim(${quote(pe)}::uuid)`), 'claimed', 'retry re-claims the same payout');
  equal(sql(`select public.care_payout_record_attempt(${quote(pe)}::uuid,'tr_testhard${run}',false)`), 'transferred');
  fails(`select * from public.care_refund_begin(${quote(e.id)}::uuid,${quote(admin)}::uuid,${quote(reason)})`, 'TECHNICIAN_PAID', 'no refund after the transfer');
  equal(status(e), 'held,-,-,false', 'payment untouched');
  // Definitive transfer refusal returns to pending, and a refund may then proceed.
  const f = booking(); const pf = payoutFor(f);
  sql(`select public.care_payout_claim(${quote(pf)}::uuid)`);
  equal(sql(`select public.care_payout_record_attempt(${quote(pf)}::uuid,null,true)`), 'pending', 'definitive refusal returns to pending');
  equal(begin(f), '25300,-,f', 'refund allowed once the payout is known unsent');
  equal(sql(`select public.care_payout_claim(${quote(pf)}::uuid)`), 'blocked', 'refund first: the payout can no longer be claimed');
  equal(sql(`select coalesce(blocked,status) from public.care_payout_prepare(${quote(f.id)}::uuid)`), 'not_paid', 'and is not offered for sending');
  equal(sql(`select attempts from public.care_payouts where id=${quote(pe)}::uuid`), '2', 'claims are counted as attempts');

  // ---- 4. Work start re-checks the payment inside the start transaction, for both roles. -------------
  const startTech = (b, key = randomUUID()) => service(`select public.care_technician_work_command(${quote(tech)},${quote(key)},'start',${quote(b.id)},'{}'::jsonb)`);
  const startOps = (b, key = randomUUID()) => service(`select public.care_journey_command('start',${quote(b.id)}::uuid,${quote(admin)}::uuid,null,${quote(key)}::uuid,'{}'::jsonb)`);
  for (const [role, start] of [['technician', startTech], ['operations', startOps]]) {
    const g = booking();
    equal(sql(`select status from public.care_payment_summary(${quote(g.id)}::uuid)`), 'held', `${role}: the server's read sees held`);
    begin(g); // a refund commits between the server's read and the start command
    fails(start(g), 'PAYMENT_REQUIRED', `${role}: start refused after the refund began`);
    equal(sql(`select state from public.care_journeys where id=${quote(g.id)}::uuid`), 'scheduled', `${role}: job not started`);
    const h = booking();
    const key = randomUUID();
    equal(JSON.parse(sql(start(h, key)).split('\n')[0]).state, 'in_progress', `${role}: starts with a held payment`);
    sql(`update public.care_payments set status='refunding',refunded_by=${quote(admin)}::uuid,refund_reason=${quote(reason)} where id=${quote(h.payment)}::uuid`);
    equal(JSON.parse(sql(start(h, key)).split('\n')[0]).replayed, true, `${role}: idempotent replay still returns the saved result`);
  }
  const noPayment = booking({ held: false });
  equal(JSON.parse(sql(startOps(noPayment)).split('\n')[0]).state, 'in_progress', 'journeys without a payment row are left to the server check (#194)');

  // ---- 5. Server-only access. ---------------------------------------------------------------------------
  for (const fn of ['care_refund_begin(uuid,uuid,text)', 'care_refund_apply(uuid,text,text,integer)', 'care_refund_record_external(text,text,text,integer)',
    'care_payout_claim(uuid)', 'care_payout_record_attempt(uuid,text,boolean)']) {
    equal(sql(`select string_agg(r||':'||has_function_privilege(r,'public.${fn}','execute')::text,',' order by r)
      from unnest(array['anon','authenticated','service_role']) r`), 'anon:false,authenticated:false,service_role:true', `${fn} is server only`);
  }

  assert.ok(checks >= 55, `expected the refund hardening checks to run (${checks})`);
  return checks;
}
