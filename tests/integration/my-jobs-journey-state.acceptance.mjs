import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function verifyMyJobsJourneyState({ sql, auth, quote, garageCreate, carePayload }) {
  let checks = 0;
  const equal = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks += 1; };
  const owner = randomUUID();
  sql(`insert into auth.users(id) values (${quote(owner)});`);
  const vehicle = garageCreate(owner, randomUUID(), 'Journey status');
  const submitted = JSON.parse(sql(auth(owner,
    `select public.care_submit_request(${quote(randomUUID())}::uuid, ${quote(carePayload(vehicle.id))}::jsonb)`,
  )).split('\n')[0]);
  const requestId = submitted.request.id;
  const list = () => JSON.parse(sql(auth(owner, 'select public.care_list_requests()')).split('\n')[0]).items.find(item => item.id === requestId);
  equal(list().journey_state, null);
  equal(list().completion_review_state, null);
  sql(`insert into public.care_journeys(id, account_request_id, state) values (${quote(requestId)}::uuid, ${quote(requestId)}::uuid, 'cancellation_requested')`);
  equal(list().journey_state, 'cancellation_requested');
  equal(list().quote_state, submitted.request.quote_state, 'journey projection does not rewrite the request');
  // A confirmed booking asks for payment until it's paid.
  equal(list().payment_due, false);
  const [expert, chosen] = [randomUUID(), randomUUID()];
  sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
      values(${quote(expert)},'Payment studio','Synthetic repairer',array['repair'],array['5000'],'2030-12-31');
    insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
      values(${quote(chosen)},${quote(requestId)},${quote(expert)},'Payment studio','Synthetic','Repaint the bumper',60000,'selected',now(),now()+interval '1 day',now()+interval '26 hours');
    update public.care_journeys set state='scheduled',expert_id=${quote(expert)},selected_quote_id=${quote(chosen)},starts_at=now()+interval '1 day',ends_at=now()+interval '26 hours' where id=${quote(requestId)}::uuid`);
  equal(list().payment_due, true);
  sql(`insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id) values(${quote(requestId)},${quote(chosen)},75900,'awaiting_payment','cs_test_paymentdue')`);
  equal(list().payment_due, true, 'opening the payment form is not paying');
  sql(`update public.care_payments set status='held',stripe_payment_intent_id='pi_paymentdue',held_at=now() where journey_id=${quote(requestId)}`);
  equal(list().payment_due, false);
  sql(`update public.care_journeys set state='completed' where id=${quote(requestId)}::uuid`);
  equal(list().journey_state, 'completed');
  equal(list().completion_review_state, 'awaiting_review');
  sql(`update public.care_journeys set completion_review_state='issue_reported', completion_issue_details='Synthetic private completion issue' where id=${quote(requestId)}::uuid`);
  equal(list().completion_review_state, 'issue_reported');
  assert.equal(JSON.stringify(list()).includes('Synthetic private completion issue'), false);
  checks += 1;
  console.log(`PASS: ${checks} My Jobs journey-state projection assertions (disposable database).`);
}
