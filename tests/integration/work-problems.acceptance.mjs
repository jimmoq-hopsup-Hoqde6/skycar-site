import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// #183: a reported problem goes to a fix visit, then to staff, and never pays the technician by itself.
export function verifyWorkProblems({ sql, quote }) {
  const [staff, tech, otherTech, expert, otherExpert] = Array.from({ length: 5 }, randomUUID);
  const now = Date.now(), at = hours => new Date(now + hours * 3600000).toISOString();
  const guest = JSON.stringify({ name: 'Problem Owner', phone: '0400000000', email: 'owner@problem.test', postcode: '5000', suburb: 'Adelaide', vehicle: 'Synthetic Corolla', service: 'repair', description: 'A synthetic scratch' });

  for (const role of ['anon', 'authenticated']) for (const action of ['select', 'insert', 'update', 'delete']) {
    assert.equal(sql(`select has_table_privilege('${role}','public.care_work_problems','${action}')`), 'f');
  }
  assert.equal(sql(`select string_agg(has_table_privilege('service_role','public.care_work_problems',a)::text,',' order by a) from unnest(array['delete','insert','select','update']) a`), 'false,false,true,false');
  assert.equal(sql(`select relrowsecurity from pg_class where oid='public.care_work_problems'::regclass`), 't');
  const fn = 'public.care_work_problem_command(uuid,uuid,uuid,text,uuid,jsonb)';
  assert.equal(sql(`select string_agg(has_function_privilege(r,'${fn}','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`), 'false,false,true');

  sql(`insert into auth.users(id) values(${quote(staff)}),(${quote(tech)}),(${quote(otherTech)});
    insert into public.user_roles(user_id,role) values(${quote(staff)},'admin'),(${quote(tech)},'technician'),(${quote(otherTech)},'technician') on conflict do nothing;
    delete from public.user_roles where role='customer' and user_id in (${quote(staff)},${quote(tech)},${quote(otherTech)});
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
      select e,'Problem studio','Synthetic repairer',array['repair'],array['5000'],'2030-12-31' from unnest(array[${quote(expert)},${quote(otherExpert)}]::uuid[]) e;
    insert into public.care_technician_accounts(user_id,expert_id) values(${quote(tech)},${quote(expert)}),(${quote(otherTech)},${quote(otherExpert)});`);
  const job = (state = 'completed', starts = -30, by = expert) => {
    const id = randomUUID(), key = randomUUID(), chosen = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},${quote(key)},repeat('f',64),${quote(guest)});
      insert into public.care_journeys(id,guest_request_id,state,customer_details,expert_id,starts_at,ends_at,completion_evidence)
        values(${quote(id)},${quote(id)},'in_progress','{}',${quote(by)},${quote(at(starts))},${quote(at(starts + 2))},'[{}]');
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${quote(chosen)},${quote(id)},${quote(by)},'Problem studio','Synthetic','Synthetic problem quote',20000,'selected',${quote(at(starts - 1))},${quote(at(starts))},${quote(at(starts + 2))});
      update public.care_journeys set selected_quote_id=${quote(chosen)},state=${quote(state)} where id=${quote(id)};`);
    return { id, key, chosen };
  };
  const service = statement => sql(`begin; set local role service_role; ${statement}; commit;`);
  const review = (j, action, payload = {}) => service(`select public.care_customer_completion_review_command(null,${quote(j.key)},gen_random_uuid(),'${action}',${quote(j.id)},${quote(JSON.stringify(payload))})`);
  const report = j => review(j, 'report_completion_issue', { details: 'The colour does not match the door.' });
  const act = (j, who, action, payload = {}, key = randomUUID()) => JSON.parse(service(`select public.care_work_problem_command(${who ? quote(who) : 'null'},${who ? 'null' : quote(j.key)},${quote(key)},'${action}',${quote(j.id)},${quote(JSON.stringify(payload))})`));
  const reject = (action, code) => assert.throws(action, error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  const latest = j => sql(`select concat_ws(',',round,status,coalesce(outcome,'-'),(starts_at is not null)::text) from public.care_work_problems where journey_id=${quote(j.id)} order by round desc limit 1`);
  const reviewState = j => sql(`select completion_review_state from public.care_journeys where id=${quote(j.id)}`);
  const emails = j => sql(`select coalesce(string_agg(kind||':'||(expert_id is not null)::text,',' order by event_id),'') from public.care_journey_notifications where event_id is not null and journey_id=${quote(j.id)}`);

  // First report: the technician on the job offers a time, and only the customer can accept it.
  const first = job();
  reject(() => act(first, tech, 'offer_time', { starts_at: at(24), ends_at: at(26) }), 'INVALID_TRANSITION');
  report(first);
  assert.equal(latest(first), '1,needs_time,-,false');
  const time = { starts_at: at(24), ends_at: at(26) };
  reject(() => act(first, otherTech, 'offer_time', time), 'NOT_FOUND');
  reject(() => act(first, staff, 'offer_time', time), 'NOT_FOUND');
  reject(() => act(first, tech, 'open_support'), 'FORBIDDEN');
  reject(() => act({ ...first, key: randomUUID() }, null, 'withdraw_issue'), 'NOT_FOUND');
  reject(() => act(first, null, 'offer_time', time), 'NOT_FOUND');
  reject(() => act(first, tech, 'offer_time', { starts_at: at(-1), ends_at: at(1) }), 'VALIDATION_FAILED');
  reject(() => act(first, tech, 'offer_time', { ...time, extra: 'x' }), 'VALIDATION_FAILED');
  const key = randomUUID();
  assert.equal(act(first, tech, 'offer_time', time, key).status, 'time_offered');
  assert.equal(act(first, tech, 'offer_time', time, key).replayed, true);
  reject(() => act(first, tech, 'offer_time', { ...time, ends_at: at(27) }, key), 'IDEMPOTENCY_CONFLICT');
  act(first, null, 'decline_time', { starts_at: time.starts_at });
  assert.equal(latest(first), '1,needs_time,-,false');
  const later = { starts_at: at(48), ends_at: at(50) };
  act(first, tech, 'offer_time', later);
  reject(() => act(first, null, 'accept_time', { starts_at: time.starts_at }), 'INVALID_TRANSITION');
  act(first, null, 'accept_time', { starts_at: later.starts_at });
  assert.equal(latest(first), '1,booked,-,true');
  reject(() => act(first, tech, 'finish_fix', { note: 'Repainted the guard.' }), 'INVALID_TRANSITION');

  // The booked visit takes up the technician's calendar in both directions.
  const clash = job('booking_requested', 49);
  reject(() => sql(`update public.care_journeys set state='scheduled' where id=${quote(clash.id)}`), 'SLOT_UNAVAILABLE');
  const elsewhere = job('booking_requested', 49, otherExpert);
  sql(`update public.care_journeys set state='scheduled' where id=${quote(elsewhere.id)}`);
  const second = job();
  report(second);
  reject(() => act(second, tech, 'offer_time', later), 'SLOT_UNAVAILABLE');

  // The fix is done: the customer looks again. Nothing is confirmed or paid for them.
  sql(`update public.care_work_problems set starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' where journey_id=${quote(first.id)}`);
  // A return visit needs its own before and after photos (D-019), saved by the technician on the job, once, in that order.
  const evidence = ['a', 'b'].map((letter, index) => ({ slot: index + 1, mime_type: 'image/jpeg', size_bytes: 256, sha256: letter.repeat(64) }));
  const fixPhotos = (j, who, set, list) => service(`select public.care_fix_photos(${quote(who)},${quote(j.id)},${quote(set)}${list ? `,${quote(JSON.stringify(list))}::jsonb` : ''})`);
  const finish = () => act(first, tech, 'finish_fix', { note: 'Repainted the guard.' });
  assert.equal(sql(`select string_agg(has_function_privilege(r,'public.care_fix_photos(uuid,uuid,text,jsonb)','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`), 'false,false,true');
  reject(finish, 'FIX_PHOTOS_REQUIRED');
  for (const who of [otherTech, staff, randomUUID()]) reject(() => fixPhotos(first, who, 'before', evidence), 'NOT_FOUND');
  reject(() => fixPhotos(first, tech, 'during', evidence), 'VALIDATION_FAILED');
  reject(() => fixPhotos(first, tech, 'after', evidence), 'FIX_PHOTOS_REQUIRED');
  for (const bad of [[], [evidence[1]], [{ ...evidence[0], sha256: 'x' }], [{ ...evidence[0], url: 'private' }], [null]]) reject(() => fixPhotos(first, tech, 'before', bad), 'VALIDATION_FAILED');
  const visit = sql(`select id from public.care_work_problems where journey_id=${quote(first.id)}`);
  assert.equal(fixPhotos(first, tech, 'before'), visit);
  assert.equal(fixPhotos(first, tech, 'before', evidence), visit);
  assert.equal(fixPhotos(first, tech, 'before', evidence), visit, 'the same photos again are harmless');
  reject(() => fixPhotos(first, tech, 'before', [evidence[0]]), 'IDEMPOTENCY_CONFLICT');
  reject(finish, 'FIX_PHOTOS_REQUIRED');
  fixPhotos(first, tech, 'after', [evidence[0]]);
  // Before photos open one hour before the visit, after photos when it starts.
  const soon = job(), visitIn = wait => sql(`update public.care_work_problems set status='booked',starts_at=now()+interval '${wait}',ends_at=now()+interval '${wait}'+interval '1 hour' where journey_id=${quote(soon.id)}`);
  reject(() => fixPhotos(soon, tech, 'before'), 'INVALID_TRANSITION');
  report(soon); visitIn('70 minutes');
  reject(() => fixPhotos(soon, tech, 'before'), 'INVALID_TRANSITION');
  visitIn('50 minutes');
  fixPhotos(soon, tech, 'before', evidence);
  reject(() => fixPhotos(soon, tech, 'after'), 'INVALID_TRANSITION');
  act(soon, null, 'withdraw_issue');
  reject(() => fixPhotos(soon, tech, 'before', evidence), 'INVALID_TRANSITION');
  // Coming back to a cleaning job: photos are optional there too.
  const wash = job();
  sql(`update public.care_guest_requests set payload=jsonb_set(payload,'{service}','"cleaning"') where id=${quote(wash.id)}`);
  report(wash);
  sql(`update public.care_work_problems set status='booked',starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' where journey_id=${quote(wash.id)}`);
  fixPhotos(wash, tech, 'after', evidence);
  act(wash, tech, 'finish_fix', { note: 'Cleaned the back seats again.' });
  assert.equal(latest(wash), '1,closed,fixed,true');
  finish();
  assert.equal(latest(first), '1,closed,fixed,true');
  assert.equal(reviewState(first), 'awaiting_review');
  assert.equal(sql(`select blocked from public.care_payout_prepare(${quote(first.id)})`) === '', false, 'a fixed job is not paid until the customer confirms');

  // Reported again: straight to staff, who hand it back to the customer.
  report(first);
  assert.equal(latest(first), '2,support,-,false');
  reject(() => act(first, tech, 'offer_time', { starts_at: at(72), ends_at: at(74) }), 'INVALID_TRANSITION');
  reject(() => act(first, null, 'settle_support', { note: 'Agreed by phone.' }), 'NOT_FOUND');
  act(first, staff, 'settle_support', { note: 'Agreed by phone.' });
  assert.equal(reviewState(first), 'awaiting_review');
  review(first, 'confirm_completion');
  assert.equal(reviewState(first), 'confirmed');
  assert.equal(emails(first), 'fix_needed:true,fix_time_offered:false,fix_time_offered:false,fix_booked:true,fix_check:false,fix_check:false');

  // Staff can step in early, and a customer can take a report back.
  act(second, staff, 'open_support');
  assert.equal(latest(second), '1,support,-,false');
  act(second, null, 'withdraw_issue');
  assert.equal(latest(second), '1,closed,withdrawn,false');
  assert.equal(reviewState(second), 'awaiting_review');

  // A refund ends it.
  const third = job();
  report(third);
  sql(`insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
    values(${quote(third.id)},${quote(third.chosen)},20000,'held','cs_test_problem','pi_testproblem',now());
    select * from public.care_refund_begin(${quote(third.id)},${quote(staff)},'The customer asked for a refund.');`);
  reject(() => act(third, tech, 'offer_time', { starts_at: at(96), ends_at: at(98) }), 'INVALID_TRANSITION');
  assert.equal(latest(third), '1,needs_time,-,false', 'nothing is settled until Stripe confirms the refund');
  sql(`select public.care_refund_apply(p.id,p.refund_attempt_id,'re_testproblem','succeeded',20000) from public.care_payments p where journey_id=${quote(third.id)}`);
  assert.equal(latest(third), '1,closed,refunded,false');

  // After the customer has confirmed (D-017): 7 days for any service, 2 years for repairs, never after a refund.
  const finished = (j, days) => sql(`insert into public.care_journey_events(journey_id,type,occurred_at) values(${quote(j.id)},'work_completed',now()-interval '${days} days')`);
  const covered = j => sql(`select (public.care_aftercare(${quote(j.id)})->>'guarantee_until')::timestamptz>now(), (public.care_aftercare(${quote(j.id)})->>'warranty_until')::timestamptz>now()`);
  const recent = job();
  finished(recent, 6); review(recent, 'confirm_completion');
  assert.equal(covered(recent), 't|t');
  reject(() => review(recent, 'confirm_completion'), 'INVALID_TRANSITION');
  report(recent);
  assert.equal(latest(recent), '1,needs_time,-,false');
  reject(() => report(recent), 'INVALID_TRANSITION');
  act(recent, null, 'withdraw_issue'); review(recent, 'confirm_completion'); report(recent);
  assert.equal(latest(recent), '2,needs_time,-,false', 'a problem reported after confirming goes to the technician first');

  // The technician isn't sent new money while the problem is open.
  sql(`insert into public.care_payments(id,journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
      values(${quote(recent.chosen)},${quote(recent.id)},${quote(recent.chosen)},20000,'held','cs_test_aftercare','pi_testaftercare',now());
    insert into public.care_payouts(id,payment_id,journey_id,expert_id,stripe_account_id,technician_price_cents,gst_cents,amount_cents)
      values(${quote(recent.id)},${quote(recent.chosen)},${quote(recent.id)},${quote(expert)},'acct_aftercare',10000,0,10000);`);
  const claim = () => sql(`select outcome,may_send from public.care_payout_claim(${quote(recent.id)})`);
  assert.equal(claim(), 'blocked|f');
  act(recent, null, 'withdraw_issue'); review(recent, 'confirm_completion');
  assert.equal(claim(), 'claimed|t');

  const lastYear = job();
  finished(lastYear, 400); review(lastYear, 'confirm_completion');
  assert.equal(covered(lastYear), 'f|t');
  // The technician has left: Skycar support takes the claim.
  sql(`update public.care_technician_accounts set active=false where user_id=${quote(tech)}`);
  report(lastYear);
  assert.equal(latest(lastYear), '1,support,-,false');
  act(lastYear, staff, 'settle_support', { note: 'Another technician fixed it.' });
  assert.equal(covered(lastYear), 't|t', 'a fix starts a new 7 days');

  const old = job();
  finished(old, 800); review(old, 'confirm_completion');
  assert.equal(covered(old), 'f|f');
  reject(() => report(old), 'INVALID_TRANSITION');
  const clean = job();
  sql(`update public.care_guest_requests set payload=jsonb_set(payload,'{service}','"cleaning"') where id=${quote(clean.id)}`);
  finished(clean, 8); review(clean, 'confirm_completion');
  assert.equal(covered(clean), 'f|', 'cleaning has no repair warranty');
  reject(() => report(clean), 'INVALID_TRANSITION');
  assert.equal(sql(`select public.care_aftercare(${quote(third.id)}) is null`), 't', 'a refunded job has no promises left');
}
