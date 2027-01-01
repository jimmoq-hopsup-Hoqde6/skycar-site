import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// 20270222090000: everyone whose job ended is asked once for a Google review, whatever they rated.
export async function verifyGoogleReviews({ sql, quote, run }) {
  const service = statement => `begin; set local role service_role; ${statement}; commit;`;
  sql('alter table auth.users add column if not exists email text');
  for (const role of ['anon', 'authenticated', 'service_role']) {
    assert.equal(sql(`select has_table_privilege('${role}','public.care_google_review_asks','select,insert,update,delete')`), 'f');
    for (const [fn, server] of [['care_google_review_claim(integer)', true], ['care_google_review_finish(uuid,text)', true], ['care_google_review_mark(uuid,text)', true], ['care_google_review_email(uuid)', false], ['care_google_review_job_ended(uuid)', false]])
      assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute')`), server && role === 'service_role' ? 't' : 'f', `${role} ${fn}`);
  }
  // Earlier tests leave finished jobs behind. Those are too old to ask about.
  sql("update public.care_journeys set updated_at=now()-interval '20 days' where state='completed';update public.care_technician_reviews set created_at=now()-interval '20 days'");
  const expert = randomUUID();
  sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${quote(expert)},'Review studio','Synthetic repairer',array['repair'],array['5000'],'2030-12-31')`);
  const job = ({ email = `${randomUUID()}@review.test`, review = 'confirmed', state = 'completed', days = 1.5, stars = null, rated = days, payment = 'held', refunded = days, account = false } = {}) => {
    const id = randomUUID(), q = randomUUID(), token = id.replaceAll('-', ''), ago = n => `now()-interval '${n * 24} hours'`;
    if (account) {
      const user = randomUUID(), car = randomUUID();
      sql(`insert into auth.users(id,email) values(${quote(user)},${quote(email)});insert into public.user_roles(user_id,role) values(${quote(user)},'customer') on conflict do nothing;
        insert into public.vehicles(id,owner_id,make,model,year) values(${quote(car)},${quote(user)},'Kia','Synthetic',2021);
        insert into public.care_requests(id,customer_id,vehicle_id,service,description,preferred_window,next_update_at,escalation_minutes) values(${quote(id)},${quote(user)},${quote(car)},'repair','Synthetic scratch','flexible',now()+interval '1 hour',30)`);
    } else sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},gen_random_uuid(),repeat('a',64),${quote(JSON.stringify({ name: 'Pat', email, vehicle: 'Synthetic Mazda', service: 'repair', postcode: '5000' }))})`);
    sql(`insert into public.care_journeys(id,${account ? 'account' : 'guest'}_request_id,expert_id,state,customer_details,starts_at,ends_at) values(${quote(id)},${quote(id)},${quote(expert)},'scheduled','{"postcode":"5000"}',${ago(days + 1)},${ago(days)});
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${quote(q)},${quote(id)},${quote(expert)},'Review studio','Repairer','Bumper scratch repair',20000,'selected',${ago(days + 2)},${ago(days + 1)},${ago(days)});
      insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at) select ${quote(id)},${quote(q)},total_price_cents,'held',${quote(`cs_test_${token}`)},${quote(`pi_${token}`)},now() from public.care_reviewed_quotes where id=${quote(q)}`);
    // Only the dates and answers matter here, so the steps in between are skipped.
    sql(`set session_replication_role=replica;
      update public.care_journeys set selected_quote_id=${quote(q)},state=${quote(state)},completion_review_state=${review ? quote(review) : 'null'},completion_issue_details=${review === 'issue_reported' ? "'Synthetic problem'" : 'null'},
        completion_evidence=${state === 'completed' ? `'[{"slot":1,"mime_type":"image/jpeg","size_bytes":256,"sha256":"${'d'.repeat(64)}"}]'::jsonb` : 'null'},updated_at=${ago(days)} where id=${quote(id)};
      ${payment === 'refunded' ? `update public.care_payments set status='refunded',refund_source='stripe_dashboard',stripe_refund_id=${quote(`re_${token}`)},refund_reason='customer_request',refunded_at=${ago(refunded)} where journey_id=${quote(id)};` : ''}
      ${stars ? `insert into public.care_technician_reviews(journey_id,expert_id,stars,comment,created_at) values(${quote(id)},${quote(expert)},${stars},'',${ago(rated)});` : ''}`);
    return id;
  };
  const claimSql = service("select coalesce(jsonb_agg(c),'[]'::jsonb) from public.care_google_review_claim(50) c");
  const parse = out => JSON.parse(out.split('\n').find(line => line.startsWith('[')));
  const claim = () => parse(sql(claimSql)).map(row => row.journey_id).sort();
  const finish = (id, outcome) => sql(service(`select public.care_google_review_finish(${quote(id)},${quote(outcome)})`));
  const mark = (id, what) => sql(service(`select public.care_google_review_mark(${quote(id)},${quote(what)})`));

  const asked = [job({ stars: 1 }), job({ stars: 5 }), job(), job({ account: true }), job({ review: 'issue_reported', payment: 'refunded' }), job({ review: 'awaiting_review', days: 3.5 })];
  // Too soon, a problem still open, not finished, too long ago, no email, and a rating given only now.
  job({ days: 0.5 }); job({ review: 'issue_reported' }); job({ review: 'awaiting_review', days: 1.5 }); job({ state: 'scheduled', review: null }); job({ days: 10 }); job({ email: '' }); job({ stars: 4, rated: 0.2 });
  // One person with two jobs, spelled differently, is asked once, about the latest.
  const email = `${randomUUID()}@review.test`;
  job({ email, days: 3 }); asked.push(job({ email: ` ${email.toUpperCase()} `, days: 2 }));
  // Went to Google already, or said no after an earlier job.
  const opened = job(), stopped = job({ days: 20 });
  mark(opened, 'opened'); mark(stopped, 'stopped');
  job({ email: sql(`select payload->>'email' from public.care_guest_requests where id=${quote(stopped)}`) });

  const both = (await Promise.all([run(claimSql), run(claimSql)])).flatMap(out => parse(typeof out === 'string' ? out : out.stdout)).map(row => row.journey_id).sort();
  assert.deepEqual(both, [...asked].sort(), 'two runs at once share the work');
  assert.deepEqual(claim(), [], 'claimed once');

  finish(asked[0], 'sent'); finish(asked[1], 'retry'); finish(asked[2], 'retry');
  sql("update public.care_google_review_asks set retry_at=now()-interval '1 minute' where retry_at is not null");
  mark(asked[2], 'stopped');
  assert.deepEqual(claim(), [asked[1]], 'tried again, unless they said no in between');
  sql(`update public.care_google_review_asks set attempts=5 where journey_id=${quote(asked[1])}`); finish(asked[1], 'retry');
  assert.equal(sql(`select outcome from public.care_google_review_asks where journey_id=${quote(asked[1])}`), 'failed');
  assert.equal(sql("select count(*) from public.care_google_review_asks a where a::text like '%@%'"), '0', 'no address is kept');
  for (const statement of ['select public.care_google_review_claim(0)', `select public.care_google_review_mark(${quote(opened)},'happy')`, `select public.care_google_review_finish(${quote(opened)},'maybe')`])
    assert.throws(() => sql(service(statement)), /VALIDATION_FAILED/);
}
