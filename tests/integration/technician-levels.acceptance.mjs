import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { barFill, readOwnLevel, stillNeeded } from '../../src/domain/technician/levels.mjs';

// 20270220090000_care_technician_levels.sql (D-048): three levels from finished jobs and ratings. The top one is the 24-hour service's own rule.
export function verifyTechnicianLevels({ sql, quote }) {
  const q = value => `${quote(value)}::uuid`;
  const last = statement => sql(`begin;set local role service_role;${statement};commit;`).split('\n').filter(Boolean).at(-1) ?? '';
  const technician = () => {
    const user = randomUUID(), expert = randomUUID();
    sql(`insert into auth.users(id) values(${q(user)});insert into public.user_roles(user_id,role) values(${q(user)},'technician');
      insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${q(expert)},'Level studio','Synthetic repairer',array['repair'],array['5177'],current_date+90);
      insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)});`);
    return { user, expert };
  };
  // Finished jobs for one technician, the first ones rated with these stars.
  const finish = (who, jobs, stars = []) => { for (let n = 0; n < jobs; n++) {
    const id = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},gen_random_uuid(),repeat('e',64),'{"name":"Level Guest","vehicle":"Synthetic","service":"repair","postcode":"5177"}');
      insert into public.care_journeys(id,guest_request_id,state,customer_details,expert_id,starts_at,ends_at,completion_evidence,completion_review_state)
        values(${q(id)},${q(id)},'completed','{}',${q(who.expert)},now()-interval '90 hours',now()-interval '88 hours','[{}]','confirmed');
      ${stars[n] ? `insert into public.care_technician_reviews(journey_id,expert_id,stars,comment) values(${q(id)},${q(who.expert)},${stars[n]},'');` : ''}`);
  } };
  const level = who => Number(last(`select level from public.care_technician_levels(array[${q(who.expert)}])`));
  const own = who => readOwnLevel({ ...JSON.parse(last(`select public.care_technician_own_level(${q(who.user)})`)), perks: { rush: false, instant: false } });

  // ---- Only the trusted server. ----
  for (const fn of ['care_technician_levels(uuid[])', 'care_technician_own_level(uuid)'])
    assert.equal(sql(`select string_agg(has_function_privilege(r,'public.${fn}','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`), 'false,false,true', fn);
  assert.equal(sql(`select relrowsecurity||','||has_table_privilege('authenticated','public.care_level_settings','select')||','||has_table_privilege('anon','public.care_level_settings','select') from pg_class where oid='public.care_level_settings'::regclass`), 'true,false,false');
  assert.throws(() => last(`select public.care_technician_own_level(gen_random_uuid())`), error => `${error.stderr}`.includes('FORBIDDEN'));

  // ---- New: the first level, with the numbers Marcel chose for the top. ----
  const who = technician();
  assert.deepEqual(own(who), { level: 1, jobs: 0, ratings: 0, average: null, perks: { rush: false, instant: false },
    needs: [{ jobs: 10, ratings: 3, average: 4.5 }, { jobs: 50, ratings: 5, average: 4.8 }] });

  // ---- Pro needs all three: jobs, ratings and the average. ----
  finish(who, 9, [5, 5, 4]); assert.equal(level(who), 1, 'nine jobs');
  finish(who, 1); assert.equal(level(who), 2);
  // A saying-no never counts, a low average does.
  const low = technician(); finish(low, 10, [4, 4, 5]); assert.equal(level(low), 1); assert.deepEqual(stillNeeded(own(low)), ['an average of 4.5 stars (yours is 4.3)']);
  const few = technician(); finish(few, 10, [5, 5]); assert.equal(level(few), 1); assert.deepEqual(stillNeeded(own(few)), ['1 more customer rating']);

  // ---- The top level is exactly care_top_technicians(). ----
  finish(who, 39, [5, 5]); assert.equal(level(who), 2, '49 jobs');
  finish(who, 1); assert.equal(level(who), 3); assert.equal(barFill(own(who)), 100);
  assert.equal(last(`select string_agg(t::text,',') from public.care_top_technicians(array[${q(who.expert)},${q(low.expert)}]) t`), who.expert);
  // An open problem takes that job off again.
  sql(`update public.care_journeys set completion_review_state='issue_reported',completion_issue_details='Synthetic problem' where id=(select id from public.care_journeys where expert_id=${q(who.expert)} limit 1)`);
  assert.equal(level(who), 2);
  // A technician who is switched off has no level.
  sql(`update public.care_experts set active=false where id=${q(few.expert)}`);
  assert.equal(last(`select count(*) from public.care_technician_levels(array[${q(few.expert)}])`), '0');
}
