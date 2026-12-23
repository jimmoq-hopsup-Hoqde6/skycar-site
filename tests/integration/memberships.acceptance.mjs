import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const byHand = randomUUID(), never = randomUUID();
const expertRow = (quote, id, name) => `insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
  values(${quote(id)},${quote(name)},'Synthetic membership technician',array['repair'],array['5169'],current_date+60);`;

/** Before the migration: one technician staff had switched on by hand, and one they hadn't. */
export function seedMembershipBackfill({ sql, quote }) {
  sql(`${expertRow(quote, byHand, 'Switched on by hand')}${expertRow(quote, never, 'Never a member')}
    update public.care_experts set exclusive_member=true where id=${quote(byHand)}`);
}

// 20261225100000_care_memberships.sql
export async function verifyMemberships({ sql, quote, result }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const json = statement => JSON.parse(sql(service(statement)).split('\n').filter(Boolean).at(-1));
  const reject = (statement, code) => assert.throws(() => sql(service(statement)), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  const members = (...ids) => sql(service(`select coalesce(string_agg(m::text,',' order by m),'') from public.care_active_members(array[${ids.map(q)}]) m`)).split(',').filter(Boolean);
  const sixMonths = id => sql(`select free_until = ((joined_at at time zone 'Australia/Adelaide') + interval '6 months') at time zone 'Australia/Adelaide' from public.care_memberships where expert_id=${q(id)}`);

  // ---- Technicians switched on by hand stay members, with six free months from the update. ----
  assert.deepEqual(members(byHand, never), [byHand]);
  assert.equal(sixMonths(byHand), 't');
  assert.equal(sql(`select agreed_price_cents is null from public.care_memberships where expert_id=${q(byHand)}`), 't', 'nobody is signed up to pay');

  // ---- Access: no browser role can read or run any of it. ----
  for (const role of ['anon', 'authenticated']) {
    for (const action of ['select', 'insert', 'update', 'delete']) assert.equal(sql(`select has_table_privilege('${role}','public.care_memberships','${action}')`), 'f');
    assert.equal(sql(`select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname like 'care%membership%' or p.proname in ('care_active_members','care_technician_results')) and has_function_privilege('${role}',p.oid,'execute')`), '0');
  }

  const technician = name => {
    const user = randomUUID(), expert = randomUUID();
    sql(`insert into auth.users(id) values(${q(user)});insert into public.user_roles(user_id,role) values(${q(user)},'technician');
      ${expertRow(quote, expert, name)}insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)})`);
    return { user, expert };
  };
  const admin = randomUUID();
  sql(`insert into auth.users(id) values(${q(admin)});insert into public.user_roles(user_id,role) values(${q(admin)},'admin')`);
  const own = (tech, action) => `select public.care_technician_membership(${q(tech.user)}${action ? `,${quote(action)}` : ''})`;
  const staff = (tech, decision, actor = admin) => `select public.care_decide_membership(${q(actor)},${q(tech.expert)},${quote(decision)})`;
  // Move the free months into the past by this many months (and two days, so clock changes don't matter).
  const age = (tech, months) => sql(`update public.care_memberships set joined_at=joined_at-interval '${months} months 2 days',free_until=free_until-interval '${months} months 2 days' where expert_id=${q(tech.expert)}`);

  // ---- Ask, approve, and end after six months without agreeing to pay. ----
  const asker = technician('Membership asker');
  assert.equal(json(own(asker)).state, 'none');
  assert.equal(json(own(asker)).price_cents, 9900);
  for (const action of ['keep', 'stop', 'leave', 'ask_paid']) reject(own(asker, action), 'MEMBERSHIP_CHANGED');
  reject(own(asker, 'free_forever'), 'VALIDATION_FAILED');
  reject(staff(asker, 'approve'), 'MEMBERSHIP_CHANGED');
  assert.equal(json(own(asker, 'ask')).state, 'requested');
  assert.deepEqual(members(asker.expert), [], 'asking is not joining');
  reject(own(asker, 'ask'), 'MEMBERSHIP_CHANGED');
  reject(staff(asker, 'approve', asker.user), 'FORBIDDEN');
  reject(`select public.care_list_memberships(${q(asker.user)})`, 'FORBIDDEN');
  assert.equal(json(staff(asker, 'approve')).state, 'free');
  reject(staff(asker, 'approve'), 'MEMBERSHIP_CHANGED');
  assert.equal(sixMonths(asker.expert), 't');
  assert.deepEqual(members(asker.expert), [asker.expert]);
  age(asker, 6);
  assert.equal(json(own(asker)).state, 'ended');
  assert.deepEqual(members(asker.expert), [], 'ends by itself');
  reject(own(asker, 'keep'), 'MEMBERSHIP_CHANGED');

  // ---- Coming back after the free months means agreeing to the price; staff cannot agree for them. ----
  reject(own(asker, 'ask'), 'MEMBERSHIP_CHANGED');
  reject(staff(asker, 'give'), 'MEMBERSHIP_CHANGED');
  assert.equal(json(own(asker, 'ask_paid')).agreed_price_cents, 9900);
  assert.deepEqual(members(asker.expert), []);
  assert.equal(json(staff(asker, 'approve')).state, 'continuing');
  assert.deepEqual(members(asker.expert), [asker.expert]);
  assert.equal(json(own(asker, 'leave')).state, 'ended');
  assert.equal(json(own(asker)).agreed_price_cents, null);

  // ---- Choosing to stay, changing their mind, and leaving. Free months never restart. ----
  const keeper = technician('Membership keeper');
  json(staff(keeper, 'give'));
  assert.equal(json(own(keeper, 'keep')).agreed_price_cents, 9900);
  assert.equal(json(own(keeper, 'stop')).agreed_price_cents, null);
  json(own(keeper, 'keep'));
  age(keeper, 2);
  const until = json(own(keeper)).free_until;
  assert.equal(json(own(keeper, 'leave')).state, 'ended');
  json(own(keeper, 'ask'));
  assert.equal(json(staff(keeper, 'decline')).state, 'declined');
  json(own(keeper, 'ask'));
  assert.equal(json(staff(keeper, 'approve')).free_until, until);
  json(own(keeper, 'keep'));
  age(keeper, 4);
  assert.equal(json(own(keeper)).state, 'continuing');
  assert.deepEqual(members(keeper.expert, asker.expert, never), [keeper.expert]);
  assert.equal(json(staff(keeper, 'end')).state, 'ended');
  const withdrawn = technician('Membership withdrawn');
  json(own(withdrawn, 'ask'));
  assert.equal(json(own(withdrawn, 'leave')).state, 'none');

  // ---- Two approvals at once: one works. ----
  json(own(withdrawn, 'ask'));
  const race = await Promise.all([1, 2, 3].map(() => result(service(staff(withdrawn, 'approve')))));
  assert.equal(race.filter(r => !r.error).length, 1);

  // ---- Only an active, linked technician. ----
  sql(`update public.care_technician_accounts set active=false where user_id=${q(withdrawn.user)}`);
  reject(own(withdrawn), 'FORBIDDEN');
  reject(own({ user: admin }), 'FORBIDDEN');

  // ---- What Skycar brought them: sent, quoted, won and value, before and since joining. ----
  const earner = technician('Membership earner');
  const job = (state, price, { days = 0, refunded = false } = {}) => {
    const id = randomUUID(), proposal = randomUUID(), token = id.replaceAll('-', '');
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},gen_random_uuid(),repeat('e',64),'{"name":"Test","vehicle":"Synthetic Mazda","service":"repair","postcode":"5169"}');
      insert into public.care_journeys(id,guest_request_id,state,created_at) values(${q(id)},${q(id)},'review',now()-interval '${days} days');
      insert into public.care_technician_invitations(journey_id,expert_id) values(${q(id)},${q(earner.expert)});`);
    if (!price) return;
    const start = `now()+interval '${++slot} days'`;
    sql(`insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        values(${q(proposal)},${q(id)},${q(earner.expert)},'Earner','Repairer','Bumper scratch repair',${price},${state === 'quotes_ready' ? "'issued'" : "'selected'"},${start},${start},${start}+interval '1 hour');
      update public.care_journeys set state=${quote(state)}${state === 'quotes_ready' ? '' : `,expert_id=${q(earner.expert)},selected_quote_id=${q(proposal)},starts_at=${start},ends_at=${start}+interval '1 hour'`} where id=${q(id)};`);
    if (refunded) sql(`insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at,refunded_at,refund_reason,stripe_refund_id,refund_source)
      select ${q(id)},id,total_price_cents,'refunded','cs_test_${token}','pi_${token}',now(),now(),'Synthetic refund','re_${token}','stripe_dashboard' from public.care_reviewed_quotes where id=${q(proposal)}`);
  };
  let slot = 0;
  job('review');
  job('quotes_ready', 30000);
  job('scheduled', 40000, { days: 20 });
  job('booking_requested', 50000);
  job('cancelled', 60000);
  assert.deepEqual(json(own(earner)).results, { jobs_sent: 5, jobs_quoted: 4, jobs_won: 1, value_cents: 40000 }, 'the technician’s own price, for confirmed work only');
  assert.equal(json(own(earner)).member_results, null);
  json(staff(earner, 'give'));
  sql(`update public.care_memberships set joined_at=joined_at-interval '10 days' where expert_id=${q(earner.expert)}`);
  job('in_progress', 45000);
  job('completed', 70000, { refunded: true });
  const after = json(own(earner));
  assert.deepEqual(after.member_results, { jobs_sent: 6, jobs_quoted: 5, jobs_won: 1, value_cents: 45000 });
  assert.deepEqual(after.results, { jobs_sent: 7, jobs_quoted: 6, jobs_won: 2, value_cents: 85000 });

  const listed = json(`select public.care_list_memberships(${q(admin)})`);
  assert.equal(listed.find(item => item.expert_id === earner.expert).results.jobs_won, 2);
  assert.equal(listed.find(item => item.expert_id === never).state, 'none');
  assert.equal(sql(`select string_agg(action,',' order by id) from public.audit_events where resource_id=${quote(earner.expert)}`), 'care.membership_give');
}
