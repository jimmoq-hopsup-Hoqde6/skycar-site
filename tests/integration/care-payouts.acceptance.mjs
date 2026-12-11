import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {careTechnicianPayout} from '../../src/domain/care/pricing.mjs';

// 20261212090000_care_payouts.sql (#54, D-013). Disposable database only.
export async function verifyCarePayouts({sql, quote}) {
  let checks = 0;
  const equal = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const fails = (statement, code, label = code) => {
    assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), label);
    checks++;
  };

  // ---- 1. Only the trusted server can use payouts. ----------------------------------------------------
  for (const table of ['care_payout_accounts', 'care_payouts']) {
    equal(sql(`select string_agg(r||':'||has_table_privilege(r,'public.${table}','select')::text,',' order by r)
      from unnest(array['anon','authenticated','service_role']) r`), 'anon:false,authenticated:false,service_role:false', `${table} has no direct access`);
  }
  for (const fn of ['care_payout_account_save(uuid,text,boolean)', 'care_payout_account_set_enabled(text,boolean)', 'care_payout_account_read(uuid)', 'care_payout_expert_for_user(uuid)',
    'care_payout_prepare(uuid)', 'care_payout_record_attempt(uuid,text)', 'care_payout_summary(uuid)']) {
    equal(sql(`select string_agg(r||':'||has_function_privilege(r,'public.${fn}','execute')::text,',' order by r)
      from unnest(array['anon','authenticated','service_role']) r`), 'anon:false,authenticated:false,service_role:true', `${fn} is server only`);
  }

  // ---- Synthetic paid job: technician $200 -> customer $253, payment held. --------------------------
  const expert = randomUUID(), journey = randomUUID();
  sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
       values(${quote(expert)},'Payout expert','Synthetic payout specialist',array['repair'],array['5000'],'2030-12-31');
     insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(journey)},gen_random_uuid(),${quote('e'.repeat(64))},
       ${quote(JSON.stringify({name:'Payout Owner',phone:'0400000000',postcode:'5000',suburb:'Adelaide',vehicle:'Synthetic Corolla',service:'repair',description:'A synthetic payout scratch'}))}::jsonb);
     insert into public.care_journeys(id,guest_request_id,state) values(${quote(journey)},${quote(journey)},'scheduled');`);
  const quoteId = sql(`insert into public.care_reviewed_quotes(journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,expires_at,starts_at,ends_at,status)
    values(${quote(journey)},${quote(expert)},'Payout expert','Synthetic','Synthetic payout quote',20000,clock_timestamp()+interval '1 hour',clock_timestamp()+interval '2 hours',clock_timestamp()+interval '3 hours','selected') returning id`).split('\n')[0];
  sql(`update public.care_journeys set selected_quote_id=${quote(quoteId)}::uuid where id=${quote(journey)}::uuid`);
  const prepare = () => sql(`select concat_ws(',',coalesce(blocked,'-'),coalesce(status,'-'),coalesce(amount_cents::text,'-'),coalesce(stripe_account_id,'-'),coalesce(stripe_payment_intent_id,'-')) from public.care_payout_prepare(${quote(journey)}::uuid)`);

  // ---- 2. Nothing is paid out until the work is completed and confirmed, paid, and the account ready. --
  equal(prepare(), 'not_confirmed,-,-,-,-', 'scheduled job is not ready');
  sql(`update public.care_journeys set state='completed',completion_review_state='awaiting_review' where id=${quote(journey)}::uuid`);
  equal(prepare(), 'not_confirmed,-,-,-,-', 'technician completion alone is not enough');
  sql(`update public.care_journeys set completion_review_state='confirmed' where id=${quote(journey)}::uuid`);
  equal(prepare(), 'not_paid,-,-,-,-', 'unpaid job is not paid out');
  sql(`insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
       values(${quote(journey)},${quote(quoteId)},25300,'held','cs_test_payout','pi_testpayout',clock_timestamp())`);
  equal(prepare(), 'payouts_not_ready,-,-,-,-', 'technician without a payout account');

  // ---- 3. Payout accounts keep their Stripe id and record GST status and readiness. --------------------
  equal(sql(`select concat_ws(',',stripe_account_id,gst_registered,payouts_enabled) from public.care_payout_account_save(${quote(expert)}::uuid,'acct_test123',true)`), 'acct_test123,t,f');
  fails(`select * from public.care_payout_account_save(${quote(expert)}::uuid,'acct_other456',true)`, 'LINK_CONFLICT', 'account id cannot be swapped');
  fails(`select * from public.care_payout_account_save(${quote(expert)}::uuid,'acct_test123',null)`, 'VALIDATION_FAILED', 'GST status is required');
  fails(`select * from public.care_payout_account_save(${quote(expert)}::uuid,'not-an-account',false)`, 'care_payout_accounts_stripe_account_id_check');
  equal(prepare(), 'payouts_not_ready,-,-,-,-', 'account still finishing Stripe setup');
  equal(sql(`select public.care_payout_account_set_enabled('acct_test123',true)`), 't');
  equal(sql(`select public.care_payout_account_set_enabled('acct_unknown',true)`), 'f', 'unknown account is reported');

  // ---- 4. The payout is the technician's price plus GST when registered, matching pricing.mjs. --------
  const expected = careTechnicianPayout(20000, {gstRegistered: true});
  equal(prepare(), `-,pending,${expected.total_cents},acct_test123,pi_testpayout`, 'GST-registered technician gets $220');
  equal(prepare(), `-,pending,${expected.total_cents},acct_test123,pi_testpayout`, 'preparing again returns the same payout');
  equal(sql(`select count(*) from public.care_payouts where journey_id=${quote(journey)}::uuid`), '1', 'one payout per journey');
  const payoutId = sql(`select id from public.care_payouts where journey_id=${quote(journey)}::uuid`);

  // ---- 5. Attempts are counted; the transfer is recorded once and cannot be replaced. -----------------
  equal(sql(`select public.care_payout_record_attempt(${quote(payoutId)}::uuid,null)`), 'pending', 'failed attempt is counted');
  equal(sql(`select public.care_payout_record_attempt(${quote(payoutId)}::uuid,'tr_test1')`), 'transferred');
  equal(sql(`select public.care_payout_record_attempt(${quote(payoutId)}::uuid,'tr_test1')`), 'transferred', 'same transfer is idempotent');
  fails(`select public.care_payout_record_attempt(${quote(payoutId)}::uuid,'tr_test2')`, 'INVALID_TRANSITION', 'a second transfer is refused');
  equal(sql(`select concat_ws(',',status,amount_cents,gst_cents,attempts,(transferred_at is not null)::text) from public.care_payout_summary(${quote(journey)}::uuid)`),
    'transferred,22000,2000,2,true', 'summary records the transfer');
  fails(`update public.care_payouts set amount_cents=1 where id=${quote(payoutId)}::uuid`, 'care_payouts_check', 'amount stays price plus GST');

  // ---- 6. A technician who is not GST-registered is paid their price only. ---------------------------
  const expert2 = randomUUID(), journey2 = randomUUID();
  sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
       values(${quote(expert2)},'Payout expert two','Synthetic payout specialist',array['repair'],array['5000'],'2030-12-31');
     insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(journey2)},gen_random_uuid(),${quote('f'.repeat(64))},
       ${quote(JSON.stringify({name:'Payout Owner',phone:'0400000000',postcode:'5000',suburb:'Adelaide',vehicle:'Synthetic Corolla',service:'repair',description:'A synthetic payout scratch'}))}::jsonb);
     insert into public.care_journeys(id,guest_request_id,state,completion_review_state) values(${quote(journey2)},${quote(journey2)},'completed','confirmed');`);
  const quote2 = sql(`insert into public.care_reviewed_quotes(journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,expires_at,starts_at,ends_at,status)
    values(${quote(journey2)},${quote(expert2)},'Payout expert two','Synthetic','Synthetic payout quote',12345,clock_timestamp()+interval '1 hour',clock_timestamp()+interval '2 hours',clock_timestamp()+interval '3 hours','selected') returning id`).split('\n')[0];
  sql(`update public.care_journeys set selected_quote_id=${quote(quote2)}::uuid where id=${quote(journey2)}::uuid;
     insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
       select ${quote(journey2)},${quote(quote2)},total_price_cents,'held','cs_test_payout2','pi_testpayouttwo',clock_timestamp() from public.care_reviewed_quotes where id=${quote(quote2)}::uuid;
     select * from public.care_payout_account_save(${quote(expert2)}::uuid,'acct_test789',false);
     select public.care_payout_account_set_enabled('acct_test789',true);`);
  equal(sql(`select amount_cents from public.care_payout_prepare(${quote(journey2)}::uuid)`), String(careTechnicianPayout(12345, {gstRegistered: false}).total_cents), 'not GST-registered: price only');

  assert.ok(checks >= 30, `expected the payouts acceptance checks to run (${checks})`);
  return checks;
}
