import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// 20261208090000_care_stripe_payments.sql (#54). Disposable database only.
export async function verifyStripePaymentsSchema({sql, quote}) {
  let checks = 0;
  const equal = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const fails = (statement, code, label = code) => {
    assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), label);
    checks++;
  };

  // ---- 1. Only the service role can touch payment data; no new sequence. -----------------------------
  for (const table of ['care_expert_payout_accounts', 'care_journey_payments', 'care_stripe_events']) {
    equal(sql(`select string_agg(r||':'||has_table_privilege(r,'public.${table}','select')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`),
      'anon:false,authenticated:false,service_role:true', table);
    equal(sql(`select relrowsecurity::text from pg_class where oid='public.${table}'::regclass`), 'true', `${table} has RLS`);
  }
  equal(sql("select count(*) from pg_class where relkind='S' and (relname like 'care_journey_payments%' or relname like 'care_expert_payout%' or relname like 'care_stripe_events%')"), '0');

  // ---- 2. Seed a booked journey with a quote. ---------------------------------------------------------
  const customer = randomUUID(), vehicle = randomUUID(), journey = randomUUID(), expert = randomUUID(), quoteId = randomUUID();
  sql(`insert into auth.users(id) values(${quote(customer)});
    insert into public.vehicles(id,owner_id,make,model,year) values(${quote(vehicle)},${quote(customer)},'Kia','Payments',2021);
    insert into public.care_requests(id,customer_id,vehicle_id,service,description,preferred_window,next_update_at,escalation_minutes)
      values(${quote(journey)},${quote(customer)},${quote(vehicle)},'cleaning','Synthetic payment request','flexible',clock_timestamp()+interval '1 hour',30);
    insert into public.care_journeys(id,account_request_id,state) values(${quote(journey)},${quote(journey)},'review');
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${quote(expert)},'Payments expert','Synthetic payments expert',array['cleaning'],array['5000'],'2030-12-31');
    insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
      values(${quote(quoteId)},${quote(journey)},${quote(expert)},'Payments expert','Synthetic payments expert','Synthetic cleaning scope',20000,'issued',clock_timestamp()+interval '1 hour',clock_timestamp()+interval '2 days',clock_timestamp()+interval '2 days 1 hour');`);

  // ---- 3. Payout accounts. ---------------------------------------------------------------------------
  fails(`insert into public.care_expert_payout_accounts(expert_id,stripe_account_id) values(${quote(expert)},'not_an_account')`, 'care_expert_payout_accounts_stripe_account_id_check');
  sql(`insert into public.care_expert_payout_accounts(expert_id,stripe_account_id) values(${quote(expert)},'acct_1TestPayments')`);
  fails(`insert into public.care_expert_payout_accounts(expert_id,stripe_account_id) values(${quote(expert)},'acct_2TestPayments')`, 'care_expert_payout_accounts_pkey', 'one connected account per expert');

  // ---- 4. Payments: one open checkout, one paid payment, consistent states. --------------------------
  const payment = session => `insert into public.care_journey_payments(journey_id,quote_id,expert_id,stripe_account_id,amount_cents,platform_fee_cents,technician_cents,stripe_checkout_session_id,session_expires_at)
    values(${quote(journey)},${quote(quoteId)},${quote(expert)},'acct_1TestPayments',20000,3000,17000,${quote(session)},clock_timestamp()+interval '1 hour')`;
  sql(payment('cs_test_first1'));
  fails(payment('cs_test_second'), 'care_journey_payments_one_open_idx', 'only one open checkout per journey');
  fails(`update public.care_journey_payments set status='paid' where stripe_checkout_session_id='cs_test_first1'`, 'care_journey_payments_check', 'paid needs paid_at and a payment intent');
  sql(`update public.care_journey_payments set status='paid',paid_at=clock_timestamp(),stripe_payment_intent_id='pi_test_first1' where stripe_checkout_session_id='cs_test_first1'`);
  sql(payment('cs_test_second'));
  fails(`update public.care_journey_payments set status='paid',paid_at=clock_timestamp(),stripe_payment_intent_id='pi_test_second' where stripe_checkout_session_id='cs_test_second'`,
    'care_journey_payments_one_paid_idx', 'a journey can never be paid twice');
  fails(`insert into public.care_journey_payments(journey_id,quote_id,expert_id,stripe_account_id,amount_cents,platform_fee_cents,technician_cents,stripe_checkout_session_id,session_expires_at,status)
    values(${quote(journey)},${quote(quoteId)},${quote(expert)},'acct_1TestPayments',20000,20000,1,'cs_test_feeall','2030-01-01','expired')`, 'violates check constraint "care_journey_payments', 'Skycar fee is always less than the amount');
  fails(payment('bad_session'), 'care_journey_payments_stripe_checkout_session_id_check');
  // Released needs a transfer; the paid payment can then be released (money held until the customer confirms).
  fails(`update public.care_journey_payments set status='released' where stripe_checkout_session_id='cs_test_first1'`, 'violates check constraint "care_journey_payments', 'release needs a transfer');
  sql(`update public.care_journey_payments set status='released',released_at=clock_timestamp(),stripe_transfer_id='tr_test_first1',stripe_charge_id='ch_test_first1' where stripe_checkout_session_id='cs_test_first1'`);
  equal(sql(`select status from public.care_journey_payments where stripe_checkout_session_id='cs_test_first1'`), 'released');
  fails(`update public.care_journey_payments set status='paid',paid_at=clock_timestamp(),stripe_payment_intent_id='pi_test_second' where stripe_checkout_session_id='cs_test_second'`,
    'care_journey_payments_one_paid_idx', 'a released journey cannot be paid again');

  // ---- 5. Webhook events are recorded once. ----------------------------------------------------------
  sql("insert into public.care_stripe_events(id,type) values('evt_test_once1','checkout.session.completed')");
  fails("insert into public.care_stripe_events(id,type) values('evt_test_once1','checkout.session.completed')", 'care_stripe_events_pkey');
  fails("insert into public.care_stripe_events(id,type) values('not_evt','x.y')", 'care_stripe_events_id_check');

  assert.ok(checks >= 19, `ran ${checks} checks`);
}
