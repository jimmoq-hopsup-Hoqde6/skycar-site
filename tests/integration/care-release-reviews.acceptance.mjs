import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Extend the held A$253 fixture from the checkout acceptance test.
export async function verifyReleaseAndReviews({ sql, quote, journey, expert, payment, run }) {
  const j = quote(journey),
    e = quote(expert),
    p = quote(payment);
  const admin = quote(randomUUID()),
    tech = quote(randomUUID()),
    issue = quote(randomUUID());
  const guest = sql('select idempotency_key from public.care_guest_requests where id=' + j);
  const snapshot = 'public.care_release_snapshot(' + j + ')';
  const prepare = (actor) =>
    'select public.care_prepare_release(' + actor + ',' + j + ',' + snapshot + ",'ch_Source',22000)";
  const review = (key = guest, stars = 5) =>
    'select public.care_write_technician_review(' +
    j +
    ',null,' +
    quote(key) +
    ',' +
    stars +
    ",'Careful repair')";
  const reject = (statement, message) =>
    assert.throws(
      () => sql(statement),
      (e) => String(e.message).includes(message),
    );
  for (const fn of [
    'care_prepare_release(uuid,uuid,jsonb,text,integer)',
    'care_finish_release(uuid,uuid,uuid,text)',
    'care_write_technician_review(uuid,uuid,uuid,integer,text)',
    'care_set_payout_profile(uuid,uuid,text,boolean)',
    'care_operator_job_issue(uuid,uuid,boolean,text,uuid)',
  ]) {
    assert.equal(sql("select has_function_privilege('authenticated','public." + fn + "','execute')"), 'f');
    assert.equal(sql("select has_function_privilege('anon','public." + fn + "','execute')"), 'f');
  }
  sql(
    'insert into auth.users(id) values (' +
      admin +
      '),(' +
      tech +
      '); insert into public.user_roles(user_id,role) values (' +
      admin +
      ",'admin'),(" +
      tech +
      ",'technician');" +
      'insert into public.care_technician_accounts(expert_id,user_id) values (' +
      e +
      ',' +
      tech +
      '); update public.care_journeys set expert_id=' +
      e +
      ' where id=' +
      j,
  );
  sql('select public.care_set_payout_profile(' + admin + ',' + e + ",'acct_Example',true)");
  reject(prepare(tech), 'FORBIDDEN');
  reject(prepare(admin), 'RELEASE_BLOCKED');
  reject(review(), 'INVALID_TRANSITION');
  sql("update public.care_journeys set state='completed',completion_evidence='[{}]' where id=" + j);
  const confirm =
    'set local role service_role; select public.care_customer_completion_review_command(null,' +
    quote(guest) +
    ",gen_random_uuid(),'confirm_completion'," +
    j +
    ",'{}')";
  sql(confirm);
  assert.equal(sql('select ' + snapshot + "->>'blocked'"), 'technician');
  reject(review(), 'INVALID_TRANSITION');
  reject('select public.care_confirm_expert_work(' + admin + ',' + j + ')', 'FORBIDDEN');
  sql('select public.care_confirm_expert_work(' + tech + ',' + j + ')');
  assert.equal(sql('select ' + snapshot + "->>'blocked'"), '');
  reject(review(randomUUID()), 'NOT_FOUND');
  reject(review(guest, 6), 'VALIDATION_FAILED');
  await Promise.all([run(review()), run(review())]);
  reject(review(guest, 2), 'REVIEW_EXISTS');
  const profile = JSON.parse(sql('select public.care_review_profile(' + e + ')'));
  assert.equal(profile.count, 1);
  assert.equal(profile.average, 5);
  assert.deepEqual(Object.keys(profile.reviews[0]).sort(), ['comment', 'created_at', 'stars']);
  assert.equal(sql('select status from public.care_payment_summary(' + j + ')'), 'held');
  const hold =
    'select public.care_operator_job_issue(' +
    admin +
    ',' +
    j +
    ",true,'Customer contacted support'," +
    issue +
    ')';
  sql(hold);
  assert.equal(sql('select ' + snapshot + "->>'blocked'"), 'open_issue');
  reject(prepare(admin), 'RELEASE_BLOCKED');
  sql(
    'select public.care_operator_job_issue(' +
      admin +
      ',' +
      j +
      ",false,'Resolved with customer'," +
      issue +
      ')',
  );
  await Promise.all([run(prepare(admin)), run(prepare(admin))]);
  assert.equal(sql('select count(*) from public.care_payment_releases where payment_id=' + p), '1');
  assert.equal(sql('select status from public.care_payment_summary(' + j + ')'), 'releasing');
  const finish = 'select public.care_finish_release(' + admin + ',' + j + ',' + p + ",'tr_Example')";
  await Promise.all([run(finish), run(finish)]);
  assert.equal(sql('select status from public.care_payment_summary(' + j + ')'), 'released');
  assert.equal(
    sql("select count(*) from public.audit_events where action='care.payment_released' and resource_id=" + j),
    '1',
  );
  assert.equal(sql('select status from public.care_payment_start(' + j + ')'), 'held');
}
