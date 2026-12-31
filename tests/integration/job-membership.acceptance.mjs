import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MEMBERSHIP_PRICE_CENTS, readMembership } from '../../src/domain/technician/membership.mjs';
import { OPEN_WEEK, publishAvailability } from './availability-fixture.mjs';

// 20270209090000_care_job_membership.sql: a 6-month trial, then the paid membership is needed for new jobs. Off to begin with.
export function verifyJobMembership({ sql, quote }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const last = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1) ?? '';
  const reject = (statement, code) => assert.throws(() => sql(service(statement)), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  sql("update public.care_job_dispatches set status='closed'");
  for (const role of ['anon', 'authenticated']) {
    for (const table of ['care_membership_rule', 'care_job_memberships']) assert.equal(sql(`select has_table_privilege('${role}','public.${table}','select')`), 'f');
    assert.equal(sql(`select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname like 'care_job_membership%'
      or p.proname in ('care_job_trial_until','care_expert_may_get_jobs','care_expert_can_be_asked','care_invitation_needs_membership')) and has_function_privilege('${role}',p.oid,'execute')`), '0');
  }

  const POSTCODE = '5174';
  const person = role => { const id = randomUUID(); sql(`insert into auth.users(id) values(${q(id)});delete from public.user_roles where user_id=${q(id)};insert into public.user_roles(user_id,role) values(${q(id)},${quote(role)})`); return id; };
  const technician = (name, approved) => {
    const user = person('technician'), expert = randomUUID();
    sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until,job_types) values(${q(expert)},${quote(name)},'Synthetic trial technician',array['repair'],array['${POSTCODE}'],current_date+60,array['paint','pdr','wheels']);
      insert into public.care_technician_accounts(expert_id,user_id,created_at) values(${q(expert)},${q(user)},now()-interval '${approved}')`);
    sql(publishAvailability(quote, user, OPEN_WEEK));
    return { user, expert };
  };
  const own = (tech, action) => `select public.care_job_membership(${q(tech.user)}${action ? `,${quote(action)}` : ''})`;
  const view = (tech, action) => readMembership(JSON.parse(last(own(tech, action))));
  const job = () => { const id = randomUUID(); sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},gen_random_uuid(),repeat('d',64),
    ${quote(JSON.stringify({ name: 'Trial Guest', email: 'trial@example.com', phone: '0400000000', suburb: 'Synthetic', postcode: POSTCODE, vehicle: 'Synthetic Mazda', service: 'repair', description: 'Synthetic bumper scratch', preferred_window: 'flexible', consent: true }))})`);
    sql(`insert into public.care_job_dispatches(request_id) values(${q(id)}) on conflict do nothing`); last(`select public.care_dispatch_job(${q(id)})`); return id; };
  const asked = (id, ...techs) => techs.map(tech => sql(`select count(*) from public.care_technician_invitations where journey_id=${q(id)} and expert_id=${q(tech.expert)}`) === '1');

  const fresh = technician('Trial Fresh', '1 day'), late = technician('Trial Late', '8 months'), promised = technician('Trial Promised', '8 months');
  sql(`insert into public.care_memberships(expert_id,status,joined_at,free_until) values(${q(promised.expert)},'active',now()-interval '1 month',now()+interval '5 months')`);

  // ---- Off: nobody loses a job, and nobody can agree to pay yet. ----
  assert.equal(view(fresh).price_cents, MEMBERSHIP_PRICE_CENTS);
  assert.deepEqual([view(fresh), view(late)].map(item => [item.required, item.state]), [[false, 'trial'], [false, 'finished']]);
  const before = job();
  assert.deepEqual(asked(before, fresh, late, promised), [true, true, true]);
  reject(own(fresh, 'stay'), 'MEMBERSHIP_CHANGED');

  const on = ago => sql(`update public.care_membership_rule set required_from=now()-interval '${ago}'`);
  try {
    // ---- Just switched on: 30 days' notice, even for a trial that is long over. ----
    on('1 day');
    assert.equal(view(late).state, 'trial');
    assert.deepEqual(asked(job(), fresh, late), [true, true]);

    // ---- After the notice: no new jobs by any route, and free months already promised still count. ----
    on('31 days');
    assert.deepEqual([fresh, late, promised].map(tech => view(tech).state), ['trial', 'finished', 'trial']);
    const after = job();
    assert.deepEqual(asked(after, fresh, late, promised), [true, false, true]);
    reject(`insert into public.care_technician_invitations(journey_id,expert_id) values(${q(after)},${q(late.expert)})`, 'MEMBERSHIP_REQUIRED');
    // A job they already have is still theirs, also when staff send it again.
    assert.equal(sql(`select active from public.care_technician_invitations where journey_id=${q(before)} and expert_id=${q(late.expert)}`), 't');
    last(`insert into public.care_technician_invitations(journey_id,expert_id) values(${q(before)},${q(late.expert)}) on conflict(journey_id,expert_id) do update set active=true`);

    // ---- Agreeing brings jobs back; stopping ends them. ----
    assert.equal(view(late, 'stay').state, 'member');
    reject(own(late, 'stay'), 'MEMBERSHIP_CHANGED');
    assert.deepEqual(asked(job(), late), [true]);
    assert.equal(view(late, 'stop').state, 'finished');
    assert.deepEqual(asked(job(), late), [false]);
    assert.equal(view(fresh, 'stay').state, 'staying');
    assert.equal(view(fresh, 'stop').state, 'trial');

    // ---- Access. ----
    const admin = person('admin');
    reject(own(late, 'forever'), 'VALIDATION_FAILED');
    reject(own({ user: admin }), 'FORBIDDEN');
    reject(`select public.care_job_membership_list(${q(late.user)})`, 'FORBIDDEN');
    const listed = JSON.parse(last(`select public.care_job_membership_list(${q(admin)})`));
    assert.equal(listed.find(item => item.expert_id === late.expert).state, 'finished');
  } finally { sql('update public.care_membership_rule set required_from=null'); }
}
