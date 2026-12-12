import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// 20261213090000_care_refunds.sql (#54, D-014). Disposable database only.
export async function verifyCareRefunds({sql, quote}) {
  let checks = 0;
  const equal = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const fails = (statement, code, label = code) => {
    assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), label);
    checks++;
  };

  // ---- 1. Only the trusted server can refund. ------------------------------------------------------------
  for (const fn of ['care_refund_begin(uuid,uuid,text)', 'care_refund_apply(uuid,uuid,text,text,integer)', 'care_refund_sync(text,jsonb,boolean)', 'care_payment_summary(uuid)']) {
    equal(sql(`select string_agg(r||':'||has_function_privilege(r,'public.${fn}','execute')::text,',' order by r)
      from unnest(array['anon','authenticated','service_role']) r`), 'anon:false,authenticated:false,service_role:true', `${fn} is server only`);
  }

  // A held $253 payment on a confirmed booking, with a synthetic operations user.
  const setup = (letter) => {
    const expert = randomUUID(), journey = randomUUID(), staff = randomUUID();
    sql(`insert into auth.users(id) values(${quote(staff)});
       insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
         values(${quote(expert)},'Refund expert ${letter}','Synthetic refund specialist',array['repair'],array['5000'],'2030-12-31');
       insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(journey)},gen_random_uuid(),${quote(letter.repeat(64))},
         ${quote(JSON.stringify({name:'Refund Owner',phone:'0400000000',postcode:'5000',suburb:'Adelaide',vehicle:'Synthetic Corolla',service:'repair',description:'A synthetic refund scratch'}))}::jsonb);
       insert into public.care_journeys(id,guest_request_id,state) values(${quote(journey)},${quote(journey)},'scheduled');`);
    const quoteId = sql(`insert into public.care_reviewed_quotes(journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,expires_at,starts_at,ends_at,status)
      values(${quote(journey)},${quote(expert)},'Refund expert','Synthetic','Synthetic refund quote',20000,clock_timestamp()+interval '1 hour',clock_timestamp()+interval '2 hours',clock_timestamp()+interval '3 hours','selected') returning id`).split('\n')[0];
    sql(`update public.care_journeys set selected_quote_id=${quote(quoteId)}::uuid where id=${quote(journey)}::uuid;
       insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
         values(${quote(journey)},${quote(quoteId)},25300,'held','cs_test_refund${letter}','pi_testrefund${letter}',clock_timestamp());`);
    return {expert, journey, staff, payment: sql(`select id from public.care_payments where journey_id=${quote(journey)}::uuid`)};
  };
  const summary = j => sql(`select concat_ws(',',status,amount_cents,(refunded_at is not null)::text,coalesce(refund_reason,'-')) from public.care_payment_summary(${quote(j)}::uuid)`);
  const reason = 'Customer cancelled before the appointment.';

  // ---- 2. A refund needs a reason and a held payment. ------------------------------------------------
  const a = setup('a');
  fails(`select * from public.care_refund_begin(${quote(a.journey)}::uuid,${quote(a.staff)}::uuid,'short')`, 'VALIDATION_FAILED', 'reason is required');
  fails(`select * from public.care_refund_begin(${quote(randomUUID())}::uuid,${quote(a.staff)}::uuid,${quote(reason)})`, 'NOT_FOUND');

  // ---- 3. Begin -> refunding blocks payouts, checkout and work start; finish records the refund. -----
  equal(sql(`select concat_ws(',',stripe_payment_intent_id,amount_cents) from public.care_refund_begin(${quote(a.journey)}::uuid,${quote(a.staff)}::uuid,${quote(reason)})`), 'pi_testrefunda,25300');
  equal(sql(`select resumed from public.care_refund_begin(${quote(a.journey)}::uuid,${quote(a.staff)}::uuid,${quote(reason)})`), 't', 'a second request resumes the same refund (20261214090000)');
  fails(`select * from public.care_payment_start(${quote(a.journey)}::uuid)`, 'INVALID_TRANSITION', 'no new checkout while refunding');
  equal(sql(`select public.care_payment_mark_held(${quote(a.payment)}::uuid,'cs_test_late','pi_testlate',25300,'aud')`), 'duplicate', 'a late paid session is not held');
  const attemptA = sql(`select refund_attempt_id from public.care_payments where id=${quote(a.payment)}::uuid`);
  equal(sql(`select public.care_refund_apply(${quote(a.payment)}::uuid,${quote(attemptA)}::uuid,'re_testa','succeeded',25300)`), 'refunded');
  equal(sql(`select public.care_refund_apply(${quote(a.payment)}::uuid,${quote(attemptA)}::uuid,'re_testa','succeeded',25300)`), 'refunded', 'apply is idempotent');
  equal(summary(a.journey), `refunded,25300,true,${reason}`, 'refund is recorded with its reason');
  equal(sql(`select refunded_by from public.care_payments where id=${quote(a.payment)}::uuid`), a.staff, 'who approved it is recorded');
  fails(`select * from public.care_payment_start(${quote(a.journey)}::uuid)`, 'INVALID_TRANSITION', 'a refunded booking cannot be paid again');

  // ---- 4. If Stripe refuses, the payment is held again. ------------------------------------------------
  const b = setup('b');
  sql(`select * from public.care_refund_begin(${quote(b.journey)}::uuid,${quote(b.staff)}::uuid,${quote(reason)})`);
  equal(sql(`select public.care_refund_sync('pi_testrefundb','[]'::jsonb,true)`), 'held', 'refused refund reverts to held');
  equal(summary(b.journey), 'held,25300,false,-', 'reverted payment has no refund details');

  // ---- 5. No refund once the technician has been paid; a pending payout stops when refunded. --------
  sql(`update public.care_journeys set state='completed' where id=${quote(b.journey)}::uuid;
     update public.care_journeys set completion_review_state='confirmed' where id=${quote(b.journey)}::uuid;
     insert into public.audit_events(action,resource_type,resource_id,metadata) values('care.technician_complete','care_journey',${quote(b.journey)},jsonb_build_object('expert_id',${quote(b.expert)}::text));
     select * from public.care_payout_account_save(${quote(b.expert)}::uuid,'acct_testrefundb',false);
     select public.care_payout_account_set_enabled('acct_testrefundb',true);`);
  const payout = sql(`select payout_id from public.care_payout_prepare(${quote(b.journey)}::uuid)`);
  sql(`select * from public.care_payout_claim(${quote(payout)}::uuid)`);
  sql(`select public.care_payout_record_attempt(${quote(payout)}::uuid,null,'tr_testrefundb','transferred')`);
  fails(`select * from public.care_refund_begin(${quote(b.journey)}::uuid,${quote(b.staff)}::uuid,${quote(reason)})`, 'TECHNICIAN_PAID', 'technician already paid');

  const c = setup('c');
  sql(`update public.care_journeys set state='completed' where id=${quote(c.journey)}::uuid;
     update public.care_journeys set completion_review_state='confirmed' where id=${quote(c.journey)}::uuid;
     insert into public.audit_events(action,resource_type,resource_id,metadata) values('care.technician_complete','care_journey',${quote(c.journey)},jsonb_build_object('expert_id',${quote(c.expert)}::text));
     select * from public.care_payout_account_save(${quote(c.expert)}::uuid,'acct_testrefundc',false);
     select public.care_payout_account_set_enabled('acct_testrefundc',true);`);
  equal(sql(`select coalesce(blocked,status) from public.care_payout_prepare(${quote(c.journey)}::uuid)`), 'pending', 'payout prepared but not sent');
  sql(`select * from public.care_refund_begin(${quote(c.journey)}::uuid,${quote(c.staff)}::uuid,${quote(reason)})`);
  equal(sql(`select coalesce(blocked,status) from public.care_payout_prepare(${quote(c.journey)}::uuid)`), 'not_paid', 'a refunding payment stops the pending payout');

  // ---- 6. Full refunds made in the Stripe dashboard are recorded; partial ones are flagged for staff. ---------------
  const d = setup('d');
  equal(sql(`select public.care_refund_sync('pi_testrefundd','[{"id":"re_testd1","status":"succeeded","amount":10000,"attempt":null}]'::jsonb)`), 'partial', 'partial refund is left for staff');
  equal(sql(`select public.care_refund_sync('pi_testrefundd','[{"id":"re_testd1","status":"succeeded","amount":10000,"attempt":null},{"id":"re_testd2","status":"succeeded","amount":15300,"attempt":null}]'::jsonb)`), 'refunded');
  equal(summary(d.journey), 'refunded,25300,true,Refunded directly in the Stripe dashboard');
  equal(sql(`select public.care_refund_sync('pi_unknownpi','[]'::jsonb)`), 'unknown');

  assert.ok(checks >= 24, `expected the refunds acceptance checks to run (${checks})`);
  return checks;
}
