import assert from 'node:assert/strict';
import {verifyReleaseAndReviews} from './care-release-reviews.acceptance.mjs';
import {randomUUID} from 'node:crypto';

// 20261211090000_care_payments.sql (#54, D-012). Disposable database only.
export async function verifyCarePayments({sql, quote, run}) {
  let checks = 0;
  const equal = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const fails = (statement, code, label = code) => {
    assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), label);
    checks++;
  };

  // ---- 1. Only the trusted server can use payments. -------------------------------------------------------
  equal(sql(`select string_agg(r||':'||has_table_privilege(r,'public.care_payments','select')::text,',' order by r)
    from unnest(array['anon','authenticated','service_role']) r`), 'anon:false,authenticated:false,service_role:false', 'no direct table access');
  for (const fn of ['care_payment_start(uuid)', 'care_payment_attach_session(uuid,text)',
    'care_payment_mark_held(uuid,text,text,integer,text)', 'care_payment_summary(uuid)']) {
    equal(sql(`select string_agg(r||':'||has_function_privilege(r,'public.${fn}','execute')::text,',' order by r)
      from unnest(array['anon','authenticated','service_role']) r`), 'anon:false,authenticated:false,service_role:true', `${fn} is server only`);
  }

  // ---- Synthetic confirmed booking: technician $200 -> customer total $253. ---------------------------
  const expert = randomUUID(), journey = randomUUID();
  sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
       values(${quote(expert)},'Payments expert','Synthetic payments specialist',array['repair'],array['5000'],'2030-12-31');
     insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(journey)},gen_random_uuid(),${quote('d'.repeat(64))},
       ${quote(JSON.stringify({name:'Payments Owner',phone:'0400000000',postcode:'5000',suburb:'Adelaide',vehicle:'Synthetic Corolla',service:'repair',description:'A synthetic payments scratch'}))}::jsonb);
     insert into public.care_journeys(id,guest_request_id,state) values(${quote(journey)},${quote(journey)},'booking_requested');`);
  const quoteId = sql(`insert into public.care_reviewed_quotes(journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,expires_at,starts_at,ends_at,status)
    values(${quote(journey)},${quote(expert)},'Payments expert','Synthetic','Synthetic payments quote',20000,clock_timestamp()+interval '1 hour',clock_timestamp()+interval '2 hours',clock_timestamp()+interval '3 hours','selected') returning id`).split('\n')[0];
  sql(`update public.care_journeys set selected_quote_id=${quote(quoteId)}::uuid where id=${quote(journey)}::uuid`);
  const start = () => sql(`select concat_ws(',',status,amount_cents,currency,coalesce(previous_checkout_session_id,'-')) from public.care_payment_start(${quote(journey)}::uuid)`);
  const paymentId = () => sql(`select id from public.care_payments where journey_id=${quote(journey)}::uuid`);

  // ---- 2. Payment only starts once Skycar has confirmed the booking. ---------------------------------
  fails(`select * from public.care_payment_start(${quote(journey)}::uuid)`, 'INVALID_TRANSITION', 'unconfirmed booking cannot be paid');
  fails(`select * from public.care_payment_start(${quote(randomUUID())}::uuid)`, 'NOT_FOUND', 'unknown journey');
  sql(`update public.care_journeys set state='scheduled' where id=${quote(journey)}::uuid`);
  equal(start(), 'awaiting_payment,25300,AUD,-', 'payment is the quote customer total');
  equal(start(), 'awaiting_payment,25300,AUD,-', 'starting again resumes the same payment');
  equal(sql(`select count(*) from public.care_payments where journey_id=${quote(journey)}::uuid`), '1', 'one payment per journey');

  // ---- 3. Checkout Sessions are recorded and the previous one is offered for expiry. -------------------
  sql(`select public.care_payment_attach_session(${quote(paymentId())}::uuid,'cs_test_first')`);
  equal(start(), 'awaiting_payment,25300,AUD,cs_test_first', 'previous session returned while awaiting');
  sql(`select public.care_payment_attach_session(${quote(paymentId())}::uuid,'cs_test_second')`);
  fails(`select public.care_payment_attach_session(${quote(paymentId())}::uuid,'not-a-session')`, 'care_payments_stripe_checkout_session_id_check', 'session ids are validated');

  // ---- 4. Marking held checks amount and currency, and is idempotent. --------------------------------
  const mark = (session, intent, amount, currency = 'aud', id = paymentId()) =>
    sql(`select public.care_payment_mark_held(${quote(id)}::uuid,${quote(session)},${quote(intent)},${amount},${quote(currency)})`);
  equal(mark('cs_test_second', 'pi_test1', 25299), 'mismatch', 'wrong amount is not held');
  equal(mark('cs_test_second', 'pi_test1', 25300, 'usd'), 'mismatch', 'wrong currency is not held');
  equal(mark('cs_test_x', 'pi_test9', 25300, 'aud', randomUUID()), 'unknown', 'unknown payment');
  equal(sql(`select status from public.care_payments where id=${quote(paymentId())}::uuid`), 'awaiting_payment');
  equal(mark('cs_test_first', 'pi_test1', 25300), 'held', 'an earlier session completed in another tab still pays this booking');
  equal(mark('cs_test_first', 'pi_test1', 25300), 'held', 'repeat webhook is idempotent');
  equal(mark('cs_test_second', 'pi_test2', 25300), 'duplicate', 'a second paid session must be refunded');
  equal(sql(`select concat_ws(',',status,stripe_checkout_session_id,stripe_payment_intent_id,(held_at is not null)::text) from public.care_payments where id=${quote(paymentId())}::uuid`),
    'held,cs_test_first,pi_test1,true', 'held payment records Stripe ids');

  // ---- 5. Once held, starting returns held and sessions cannot be replaced. --------------------------
  equal(start(), 'held,25300,AUD,-', 'held payment is reported, not restarted');
  fails(`select public.care_payment_attach_session(${quote(paymentId())}::uuid,'cs_test_third')`, 'INVALID_TRANSITION', 'held payment keeps its session');
  equal(sql(`select concat_ws(',',status,amount_cents,currency) from public.care_payment_summary(${quote(journey)}::uuid)`), 'held,25300,AUD', 'summary for the journey snapshot');
  fails(`update public.care_payments set held_at=null where id=${quote(paymentId())}::uuid`, 'care_payments_check', 'held state stays consistent');

  assert.ok(checks >= 24, `expected the payments acceptance checks to run (${checks})`);
  await verifyReleaseAndReviews({sql,quote,run,journey,expert,payment:paymentId()});
  return checks;
}
