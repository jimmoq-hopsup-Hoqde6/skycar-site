import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// D-020: the customer answers on the day the work is done, or the job finishes by itself that night.
export async function verifyFinishOnTheDay({ sql, quote, result }) {
  const due = at => sql(`select to_char(public.care_answer_due(${quote(at)}::timestamp at time zone 'Australia/Adelaide') at time zone 'Australia/Adelaide','YYYY-MM-DD HH24:MI')`);
  assert.equal(due('2026-12-24 15:00'), '2026-12-25 00:00', 'midnight at the end of that day');
  assert.equal(due('2026-12-24 19:59'), '2026-12-25 00:00');
  assert.equal(due('2026-12-24 20:00'), '2026-12-26 00:00', 'late work gets the next day too');
  assert.equal(due('2026-12-25 00:10'), '2026-12-26 00:00');
  assert.equal(due('2026-10-04 10:00'), '2026-10-05 00:00', 'the day the clocks change');

  assert.equal(sql(`select string_agg(has_table_privilege(r,'public.care_finish_deadlines',a)::text,',' order by r,a) from unnest(array['anon','authenticated','service_role']) r, unnest(array['insert','select']) a`), 'false,false,false,false,false,true');
  assert.equal(sql(`select relrowsecurity from pg_class where oid='public.care_finish_deadlines'::regclass`), 't');
  for (const fn of ['care_unanswered_jobs(integer)', 'care_finish_unanswered(uuid)']) {
    assert.equal(sql(`select string_agg(has_function_privilege(r,'public.${fn}','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`), 'false,false,true', fn);
  }

  const [staff, tech, expert] = Array.from({ length: 3 }, randomUUID);
  const guest = JSON.stringify({ name: 'Finish Owner', phone: '0400000000', email: 'owner@finish.test', postcode: '5000', suburb: 'Adelaide', vehicle: 'Synthetic Corolla', service: 'repair', description: 'A synthetic scratch' });
  sql(`insert into auth.users(id) values(${quote(staff)}),(${quote(tech)});
    insert into public.user_roles(user_id,role) values(${quote(staff)},'admin'),(${quote(tech)},'technician') on conflict do nothing;
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${quote(expert)},'Finish studio','Synthetic repairer',array['repair'],array['5000'],'2030-12-31');
    insert into public.care_technician_accounts(user_id,expert_id) values(${quote(tech)},${quote(expert)});
    select * from public.care_payout_account_save(${quote(expert)},'acct_finish',true);
    select public.care_payout_account_set_enabled('acct_finish',true);`);
  let count = 0;
  const job = ({ paid = true } = {}) => {
    const id = randomUUID(), key = randomUUID(), chosen = randomUUID(), starts = -300 * ++count;
    const at = hours => quote(new Date(Date.now() + hours * 3600000).toISOString());
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},${quote(key)},repeat('f',64),${quote(guest)});
      insert into public.care_journeys(id,guest_request_id,state,customer_details,expert_id,starts_at,ends_at,completion_evidence)
        values(${quote(id)},${quote(id)},'in_progress','{}',${quote(expert)},${at(starts)},${at(starts + 2)},'[{}]');
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${quote(chosen)},${quote(id)},${quote(expert)},'Finish studio','Synthetic','Synthetic booked quote',20000,'selected',${at(starts - 1)},${at(starts)},${at(starts + 2)});
      update public.care_journeys set selected_quote_id=${quote(chosen)} where id=${quote(id)};
      ${paid ? `insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at) values(${quote(id)},${quote(chosen)},25300,'held','cs_test_finish${count}','pi_finish${count}',now());` : ''}
      update public.care_journeys set state='completed',completion_review_state='awaiting_review' where id=${quote(id)};
      insert into public.care_journey_events(journey_id,type) values(${quote(id)},'work_completed');
      insert into public.audit_events(action,resource_type,resource_id,metadata) values('care.technician_complete','care_journey',${quote(id)},jsonb_build_object('expert_id',${quote(expert)}::text));`);
    return { id, key };
  };
  const service = statement => sql(`begin; set local role service_role; ${statement}; commit;`);
  const wait = (j, ago) => sql(`update public.care_finish_deadlines set due_at=clock_timestamp()-interval '${ago}' where journey_id=${quote(j.id)}`);
  const listed = j => service(`select count(*) from public.care_unanswered_jobs(100) id where id=${quote(j.id)}`) === '1';
  const finishSql = j => `select public.care_finish_unanswered(${quote(j.id)})`;
  const finish = j => service(finishSql(j)) === 't';
  const state = j => sql(`select completion_review_state from public.care_journeys where id=${quote(j.id)}`);
  const deadline = j => sql(`select count(*) from public.care_finish_deadlines where journey_id=${quote(j.id)}`);
  const reminder = j => sql(`select string_agg(status,',' order by created_at) from public.care_journey_notifications where journey_id=${quote(j.id)} and kind='finish_reminder'`);
  const reviewSql = (j, action, payload = {}) => `select public.care_customer_completion_review_command(null,${quote(j.key)},gen_random_uuid(),'${action}',${quote(j.id)},${quote(JSON.stringify(payload))})`;
  const report = j => service(reviewSql(j, 'report_completion_issue', { details: 'The door colour does not match.' }));
  const withdraw = j => service(`select public.care_work_problem_command(null,${quote(j.key)},gen_random_uuid(),'withdraw_issue',${quote(j.id)},'{}')`);

  // Finishes only after its day, once, and the technician can then be paid.
  const first = job();
  assert.equal(sql(`select d.due_at=public.care_answer_due(clock_timestamp()) and n.available_at between clock_timestamp()+interval '59 minutes' and d.due_at
    from public.care_finish_deadlines d join public.care_journey_notifications n using(journey_id) where d.journey_id=${quote(first.id)} and n.kind='finish_reminder'`), 't', 'reminded before the deadline');
  assert.equal(listed(first), false); assert.equal(finish(first), false, 'not before the day ends'); assert.equal(state(first), 'awaiting_review');
  wait(first, '1 minute');
  assert.equal(listed(first), true); assert.equal(finish(first), true); assert.equal(finish(first), false);
  assert.equal(state(first), 'confirmed'); assert.equal(deadline(first), '0'); assert.equal(reminder(first), 'skipped');
  assert.equal(sql(`select count(*) from public.care_journey_events where journey_id=${quote(first.id)} and type='completion_auto_confirmed'`), '1');
  assert.equal(sql(`select count(*) from public.care_journey_notifications where journey_id=${quote(first.id)} and kind='finished_automatically'`), '1');
  assert.equal(sql(`select count(*) from public.audit_events where resource_id=${quote(first.id)} and action='care.finish_unanswered'`), '1');
  const payout = j => service(`select coalesce(blocked,'-') from public.care_payout_prepare(${quote(j.id)})`);
  assert.equal(payout(first), '-', 'the payout is ready');
  // The guarantee still works afterwards, and the payout waits again.
  report(first); assert.equal(state(first), 'issue_reported'); assert.equal(payout(first), 'not_confirmed');

  // Never while a problem is open. Taking the problem back starts a new day.
  const problem = job(); wait(problem, '1 minute'); report(problem);
  assert.equal(listed(problem), false); assert.equal(finish(problem), false); assert.equal(deadline(problem), '0');
  withdraw(problem); assert.equal(state(problem), 'awaiting_review'); assert.equal(deadline(problem), '1'); assert.equal(finish(problem), false);
  assert.equal(reminder(problem), 'skipped,pending');

  // Once Skycar support has settled a problem, only the customer finishes the job.
  const settled = job(); report(settled);
  sql(`update public.care_work_problems set status='support' where journey_id=${quote(settled.id)}`);
  service(`select public.care_work_problem_command(${quote(staff)},null,gen_random_uuid(),'settle_support',${quote(settled.id)},'{"note":"We agreed on a repaint with the customer."}')`);
  assert.equal(state(settled), 'awaiting_review'); assert.equal(deadline(settled), '0'); assert.equal(finish(settled), false);

  // Unpaid, refunded or long overdue jobs are left alone.
  const unpaid = job({ paid: false }); wait(unpaid, '1 minute'); assert.equal(listed(unpaid), false); assert.equal(finish(unpaid), false);
  const old = job(); wait(old, '3 days'); assert.equal(listed(old), false); assert.equal(finish(old), false);
  const refunded = job(); wait(refunded, '1 minute');
  sql(`select * from public.care_refund_begin(${quote(refunded.id)},${quote(staff)},'The customer asked for a refund.')`);
  assert.equal(listed(refunded), false); assert.equal(finish(refunded), false); assert.equal(reminder(refunded), 'skipped');

  // The customer's answer and the end of the day at the same moment: exactly one wins, and a reported problem is never lost.
  for (let round = 0; round < 6; round++) {
    const j = job(); wait(j, '1 minute');
    const action = round % 2 ? 'report_completion_issue' : 'confirm_completion';
    const [auto, answer] = await Promise.all([result(finishSql(j)), result(`begin; set local role service_role; ${reviewSql(j, action, round % 2 ? { details: 'The door colour does not match.' } : {})}; commit;`)]);
    assert.ifError(auto.error);
    if (round % 2) { assert.ifError(answer.error); assert.equal(state(j), 'issue_reported'); }
    else {
      if (answer.error) assert.match(`${answer.error.stderr}`, /INVALID_TRANSITION/);
      assert.equal(state(j), 'confirmed'); assert.equal(sql(`select count(*) from public.care_journey_events where journey_id=${quote(j.id)} and type in ('completion_confirmed','completion_auto_confirmed')`), '1');
    }
  }
}
