import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// D-028: a paid job ends early, with a full refund, only when the customer and the technician both agree.
export async function verifyCancelTogether({ sql, quote, result }) {
  assert.equal(sql(`select string_agg(has_table_privilege(r,'public.care_cancel_offers',a)::text,',' order by r,a) from unnest(array['anon','authenticated','service_role']) r, unnest(array['insert','select']) a`), 'false,false,false,false,false,true');
  assert.equal(sql(`select relrowsecurity from pg_class where oid='public.care_cancel_offers'::regclass`), 't');
  const allowed = { 'care_cancel_offer(uuid,uuid,uuid,text)': true, 'care_cancel_answer(uuid,uuid,uuid,boolean)': true, 'care_agreed_refunds(integer,uuid)': true, 'care_can_cancel_together(uuid)': false, 'care_assert_cancel_actor(uuid,uuid)': false };
  for (const [fn, service] of Object.entries(allowed)) assert.equal(sql(`select string_agg(has_function_privilege(r,'public.${fn}','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`), `false,false,${service}`, fn);

  const [tech, expert, otherTech, otherExpert] = Array.from({ length: 4 }, randomUUID);
  const guest = JSON.stringify({ name: 'Cancel Owner', phone: '0400000000', email: 'owner@cancel.test', postcode: '5000', suburb: 'Adelaide', vehicle: 'Synthetic Corolla', service: 'repair', description: 'A synthetic scratch' });
  for (const [user, id] of [[tech, expert], [otherTech, otherExpert]]) sql(`insert into auth.users(id) values(${quote(user)});
    insert into public.user_roles(user_id,role) values(${quote(user)},'technician') on conflict do nothing;
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${quote(id)},'Cancel studio','Synthetic repairer',array['repair'],array['5000'],'2030-12-31');
    insert into public.care_technician_accounts(user_id,expert_id) values(${quote(user)},${quote(id)});`);
  let count = 0;
  const job = ({ state = 'in_progress', paid = true } = {}) => {
    const id = randomUUID(), chosen = randomUUID(), starts = -400 * ++count;
    const at = hours => quote(new Date(Date.now() + hours * 3600000).toISOString());
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},gen_random_uuid(),repeat('c',64),${quote(guest)});
      insert into public.care_journeys(id,guest_request_id,state,customer_details,expert_id,starts_at,ends_at,completion_evidence)
        values(${quote(id)},${quote(id)},${quote(state)},'{}',${quote(expert)},${at(starts)},${at(starts + 2)},'[{}]');
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${quote(chosen)},${quote(id)},${quote(expert)},'Cancel studio','Synthetic','Synthetic booked quote',20000,'selected',${at(starts - 1)},${at(starts)},${at(starts + 2)});
      update public.care_journeys set selected_quote_id=${quote(chosen)} where id=${quote(id)};
      ${paid ? `insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at) values(${quote(id)},${quote(chosen)},25300,'held','cs_test_cancel${count}','pi_cancel${count}',now());` : ''}`);
    return id;
  };
  const service = statement => sql(`begin; set local role service_role; ${statement}; commit;`);
  const who = actor => actor ? quote(actor) : 'null';
  const offerSql = (actor, id, offer, reason = 'not_possible') => `select status from public.care_cancel_offer(${who(actor)},${quote(offer)},${quote(id)},${quote(reason)})`;
  const answerSql = (actor, id, offer, agree) => `select status from public.care_cancel_answer(${who(actor)},${quote(offer)},${quote(id)},${agree})`;
  const ask = (actor, id, offer = randomUUID()) => { assert.equal(service(offerSql(actor, id, offer)), 'open'); return offer; };
  const answer = (actor, id, offer, agree) => service(answerSql(actor, id, offer, agree));
  const refused = async (statement, code) => {
    const { error } = await result(`begin; set local role service_role; ${statement}; commit;`);
    assert.match(String(error?.stderr), new RegExp(code), statement);
  };
  const state = id => sql(`select state from public.care_journeys where id=${quote(id)}`);
  const events = id => sql(`select count(*) from public.care_journey_events where journey_id=${quote(id)} and type='booking_cancelled'`);
  const due = id => service(`select technician_user_id,reason,booking_status,unsent from public.care_agreed_refunds(100,${quote(id)})`);

  // The technician asks and the customer agrees, during the work.
  const first = job(), asked = ask(tech, first);
  assert.equal(service(offerSql(tech, first, asked)), 'open', 'a repeated send asks once');
  await refused(offerSql(tech, first, asked, 'time'), 'IDEMPOTENCY_CONFLICT');
  await refused(offerSql(null, first, randomUUID()), 'INVALID_TRANSITION');
  await refused(answerSql(tech, first, asked, true), 'VALIDATION_FAILED');
  await refused(answerSql(otherTech, first, asked, true), 'NOT_FOUND');
  assert.equal(state(first), 'in_progress'); assert.equal(due(first), '', 'nothing is refunded while one side has not agreed');
  assert.equal(answer(null, first, asked, true), 'agreed');
  assert.equal(answer(null, first, asked, true), 'agreed', 'a repeated answer changes nothing');
  assert.equal(state(first), 'cancelled'); assert.equal(events(first), '1');
  assert.equal(sql(`select string_agg(kind,',') from public.care_journey_notifications where journey_id=${quote(first)}`), 'booking_cancelled', 'the customer is emailed');
  assert.equal(due(first), `${tech}|not_possible|held|t`);
  sql(`select * from public.care_refund_begin(${quote(first)},${quote(tech)},'The customer and technician agreed to cancel.')`);
  assert.equal(due(first), `${tech}|not_possible|refunding|f`);
  sql(`update public.care_cancel_offers set answered_at=answered_at-interval '8 days' where id=${quote(asked)}`);
  assert.equal(due(first), '', 'left to staff after a week');

  // The customer asks and the technician agrees, before the work. Extra work they paid for goes back too.
  const second = job({ state: 'scheduled' }), extra = randomUUID();
  sql(`insert into public.care_extra_work(id,journey_id,expert_id,description,technician_price_cents,total_price_cents,status) values(${quote(extra)},${quote(second)},${quote(expert)},'Synthetic extra door paint',20000,25300,'sent')`);
  sql(`select public.care_extra_work_mark_paid(${quote(extra)},'cs_test_cancelextra','pi_cancelextra',25300,'aud')`);
  const wish = ask(null, second);
  assert.equal(answer(tech, second, wish, true), 'agreed'); assert.equal(state(second), 'cancelled');
  const [payment, attempt] = sql(`select payment_id,attempt_id from public.care_refund_begin(${quote(second)},${quote(tech)},'The customer and technician agreed to cancel.')`).split('|');
  sql(`select public.care_refund_apply(${quote(payment)},${quote(attempt)},'re_cancelsecond','succeeded',25300)`);
  assert.equal(due(second), `${tech}|not_possible|refunded|t`, 'still waiting for the extra work');

  // No, and taking it back, keep the job.
  const third = job();
  assert.equal(answer(null, third, ask(tech, third), false), 'declined');
  const back = ask(null, third);
  assert.equal(answer(null, third, back, false), 'withdrawn');
  await refused(answerSql(tech, third, back, true), 'INVALID_TRANSITION');
  assert.equal(state(third), 'in_progress'); assert.equal(due(third), '');

  // A finished job closes the question. Done, unpaid and paid-out jobs, and other technicians, are refused.
  const late = ask(tech, third);
  sql(`update public.care_journeys set state='completed',completion_review_state='awaiting_review' where id=${quote(third)}`);
  assert.equal(sql(`select status from public.care_cancel_offers where id=${quote(late)}`), 'closed');
  await refused(answerSql(null, third, late, true), 'INVALID_TRANSITION');
  await refused(offerSql(null, third, randomUUID()), 'INVALID_TRANSITION');
  const unpaid = job({ paid: false }), fourth = job();
  await refused(offerSql(null, unpaid, randomUUID()), 'INVALID_TRANSITION');
  await refused(offerSql(otherTech, fourth, randomUUID()), 'NOT_FOUND');
  await refused(offerSql(null, fourth, randomUUID(), 'call me'), 'VALIDATION_FAILED');
  await refused(offerSql(null, randomUUID(), randomUUID()), 'NOT_FOUND');

  // Agreeing at the same moment as taking it back, or twice, has one outcome.
  const race = ask(tech, fourth);
  await Promise.all([answerSql(null, fourth, race, true), answerSql(tech, fourth, race, false), answerSql(null, fourth, race, true)].map(one => result(`begin; set local role service_role; ${one}; commit;`)));
  const ended = sql(`select status from public.care_cancel_offers where id=${quote(race)}`);
  assert.ok(['agreed', 'withdrawn'].includes(ended), ended);
  assert.equal(state(fourth), ended === 'agreed' ? 'cancelled' : 'in_progress'); assert.equal(events(fourth), ended === 'agreed' ? '1' : '0');
}
