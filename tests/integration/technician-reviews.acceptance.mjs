import { ARRIVAL_EVIDENCE } from './arrival-photos.acceptance.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Exercise the real start, completion, confirmation and payout checks on synthetic jobs.
export async function verifyTechnicianReviews({ sql, quote, run }) {
  const key = () => quote(randomUUID());
  const [tech, customer, other, expert] = [key(), key(), key(), key()];
  const service = statement => "begin; set local role service_role; " + statement + "; commit;";
  const reject = (statement, code) => assert.throws(() => sql(statement), e => e.message.includes(code), code);
  const evidence = quote(JSON.stringify({ evidence: [{ slot: 1, mime_type: 'image/jpeg', size_bytes: 256, sha256: 'd'.repeat(64) }] }));
  for (const fn of ['public.care_rating_state(uuid)', 'public.care_review_profile(uuid)',
    'public.care_write_technician_review(uuid,uuid,uuid,integer,text)', 'public.care_can_review_technician(uuid)']) {
    assert.equal(sql(`select string_agg(has_function_privilege(r, ${quote(fn)}, 'execute')::text, ',' order by r)
      from unnest(array['anon','authenticated','service_role']) r`), 'false,false,true');
  }
  for (const role of ['anon', 'authenticated']) {
    for (const action of ['select', 'insert', 'update', 'delete']) {
      assert.equal(sql(`select has_table_privilege('${role}', 'public.care_technician_reviews', '${action}')`), 'f');
    }
  }
  sql(`insert into auth.users(id) values(${tech}),(${customer}),(${other});
    insert into public.user_roles(user_id,role) values(${tech},'technician'),(${customer},'customer'),(${other},'customer') on conflict do nothing;
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
      values(${expert},'Paint studio','Synthetic repairer',array['repair'],array['5000'],current_date+30);
    insert into public.care_technician_accounts(expert_id,user_id) values(${expert},${tech})`);
  const profile = () => JSON.parse(sql(service(`select public.care_review_profile(${expert})`)));
  assert.deepEqual(profile(), { name: 'Paint studio', count: 0, average: null, reviews: [] });

  function job(account = false) {
    const id = key(), vehicle = key(), q = key(), token = randomUUID().replaceAll('-', '');
    const actor = account ? customer : 'null', guest = account ? 'null' : key();
    if (account) {
      sql(`insert into public.vehicles(id,owner_id,make,model,year) values(${vehicle},${customer},'Mazda','Synthetic',2020);
        insert into public.care_requests(id,customer_id,vehicle_id,service,description,preferred_window,next_update_at,escalation_minutes)
        values(${id},${customer},${vehicle},'repair','Synthetic repair job','flexible',now()+interval '1 hour',30)`);
    } else {
      sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload)
        values(${id},${guest},repeat('d',64),'{"name":"Test","vehicle":"Synthetic Mazda","service":"repair","postcode":"5000"}')`);
    }
    sql(`insert into public.care_journeys(id,${account ? 'account' : 'guest'}_request_id,expert_id,state,arrival_evidence,customer_details,starts_at,ends_at)
      values(${id},${id},${expert},'scheduled','${JSON.stringify(ARRIVAL_EVIDENCE)}'::jsonb,'{"postcode":"5000"}',now()-interval '1 hour',now()+interval '1 hour');
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
      values(${q},${id},${expert},'Paint studio','Repairer','Bumper scratch repair',20000,'selected',
        now()-interval '2 hours',now()-interval '1 hour',now()+interval '1 hour');
      update public.care_journeys set selected_quote_id=${q} where id=${id};
      insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
      select ${id},${q},total_price_cents,'held','cs_test_${token}','pi_${token}',now() from public.care_reviewed_quotes where id=${q}`);
    assert.equal(sql(service(`select amount_cents from public.care_payment_summary(${id})`)), '25300');
    return {
      id, vehicle, token,
      state: () => JSON.parse(sql(service(`select public.care_rating_state(${id})`))),
      start: () => sql(service(`select public.care_technician_work_command(${tech},gen_random_uuid(),'start',${id},'{}')`)),
      complete: () => sql(service(`select public.care_technician_work_command(${tech},gen_random_uuid(),'complete',${id},${evidence})`)),
      confirm: (issue = false) => sql(service(`select public.care_customer_completion_review_command(${actor},${guest},gen_random_uuid(),
        ${issue ? "'report_completion_issue'" : "'confirm_completion'"},${id},${issue ? '\'{"details":"Private concern about paint"}\'' : "'{}'"})`)),
      publish: (stars = 5, comment = 'Careful repair', user = actor, capability = guest) =>
        service(`select public.care_write_technician_review(${id},${user},${capability},${stars},${quote(comment)})`),
      payout: () => sql(service(`select coalesce(blocked,status) from public.care_payout_prepare(${id})`)),
    };
  }
  const mazda = job();
  reject(mazda.publish(), 'INVALID_TRANSITION');
  mazda.start();
  mazda.complete();
  assert.equal(mazda.state().eligible, false);
  assert.equal(mazda.payout(), 'not_confirmed');
  reject(mazda.publish(), 'INVALID_TRANSITION');
  mazda.confirm();
  assert.equal(mazda.payout(), 'payouts_not_ready');
  assert.equal(mazda.state().eligible, true, 'no Stripe onboarding required to review');
  sql(`select * from public.care_payout_account_save(${expert},'acct_ratingtest',false);
       select public.care_payout_account_set_enabled('acct_ratingtest',true)`);
  assert.equal(mazda.payout(), 'pending');
  reject(mazda.publish(5, '', 'null', key()), 'NOT_FOUND');
  reject(mazda.publish(5, '', other, 'null'), 'NOT_FOUND');
  for (const stars of [0, 6, 'null']) reject(mazda.publish(stars), 'VALIDATION_FAILED');
  reject(mazda.publish(4, 'x'.repeat(501)), 'VALIDATION_FAILED');
  await Promise.all([run(mazda.publish()), run(mazda.publish())]);
  assert.equal(mazda.state().submitted, true);
  reject(mazda.publish(1), 'REVIEW_EXISTS');
  assert.equal(sql(`select status||':'||amount_cents||':'||attempts from public.care_payouts where journey_id=${mazda.id}`),
    'pending:20000:0', 'a review never pays or retries');
  assert.equal(profile().count, 1);
  assert.deepEqual(Object.keys(profile().reviews[0]).sort(), ['comment', 'date', 'stars']);

  const issue = job();
  issue.start();
  issue.complete();
  issue.confirm(true);
  assert.equal(issue.payout(), 'not_confirmed');
  assert.equal(issue.state().eligible, false);
  reject(issue.publish(), 'INVALID_TRANSITION');

  const staff = job();
  sql(`update public.care_journeys set state='completed',completion_evidence=(${evidence}::jsonb->'evidence') where id=${staff.id}`);
  staff.confirm();
  assert.equal(staff.state().eligible, false);
  reject(staff.publish(), 'INVALID_TRANSITION');
  sql(`insert into public.audit_events(action,resource_type,resource_id,metadata)
       values('care.technician_complete','care_journey',${staff.id},jsonb_build_object('expert_id',gen_random_uuid()))`);
  reject(staff.publish(), 'INVALID_TRANSITION');

  const owned = job(true);
  owned.start();
  owned.complete();
  owned.confirm();
  reject(owned.publish(4, '', other), 'NOT_FOUND');
  reject(owned.publish(4, '', 'null', key()), 'NOT_FOUND');
  sql(owned.publish(3, ''));
  for (const role of ['admin', 'technician']) {
    sql(`insert into public.user_roles(user_id,role) values(${customer},'${role}')`);
    reject(owned.publish(3, ''), 'NOT_FOUND');
    sql(`delete from public.user_roles where user_id=${customer} and role='${role}'`);
  }
  // Owner decision (20261216090000): a refunded job gets no review, whether the refund is in progress or done.
  const refunded = job();
  refunded.start();
  refunded.complete();
  refunded.confirm();
  assert.equal(refunded.state().eligible, true);
  const stripe = (status) => sql(service(`select public.care_refund_sync('pi_${refunded.token}',
    '[{"id":"re_${refunded.token}","status":"${status}","amount":25300,"attempt":null}]'::jsonb)`));
  assert.equal(stripe('pending'), 'refunding');
  assert.equal(refunded.state().eligible, false, 'no review while a refund is in progress');
  reject(refunded.publish(), 'INVALID_TRANSITION');
  assert.equal(stripe('succeeded'), 'refunded');
  assert.equal(refunded.state().eligible, false, 'no review once refunded');
  reject(refunded.publish(), 'INVALID_TRANSITION');
  const failed = job();
  failed.start();
  failed.complete();
  failed.confirm();
  assert.equal(sql(service(`select public.care_refund_sync('pi_${failed.token}',
    '[{"id":"re_${failed.token}","status":"failed","amount":25300,"attempt":null}]'::jsonb)`)), 'held');
  assert.equal(failed.state().eligible, true, 'a refund that failed does not block the review');

  sql(`update public.vehicles set archived_at=now() where id=${owned.vehicle}`);
  reject(owned.publish(3, ''), 'NOT_FOUND');
  const summary = profile();
  assert.equal(summary.count, 2);
  assert.equal(summary.average, 4);
  assert.deepEqual(Object.keys(summary).sort(), ['average','count','name','reviews']);
  assert.deepEqual(summary.reviews.map(r => r.comment), ['', 'Careful repair']);
  sql(`update public.care_experts set active=false where id=${expert}`);
  assert.equal(sql(service(`select public.care_review_profile(${expert})`)), '');
}
