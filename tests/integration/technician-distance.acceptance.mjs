import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { OPEN_WEEK, publishAvailability } from './availability-fixture.mjs';

// 20270124090000_care_technician_distance.sql: technicians choose how far they go, and only nearer jobs are sent to them.
export function verifyTechnicianDistance({ sql, quote }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const last = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1) ?? '';
  const reject = (statement, code) => assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  sql('alter table auth.users add column if not exists email text');
  sql("update public.care_job_dispatches set status='closed'");

  for (const role of ['anon', 'authenticated']) {
    assert.equal(sql(`select has_table_privilege('${role}','public.care_postcode_points','select')`), 'f');
    assert.equal(sql(`select has_table_privilege('${role}','public.care_technician_locations','select')`), 'f');
    for (const fn of ['care_postcode_km(text,text)', 'care_technician_travel(uuid,text,integer)', 'care_technician_distances(uuid[],text[])', 'care_expert_can_be_asked(uuid,text,text,uuid,text[])',
      'care_technician_km(uuid,text)', 'care_technician_location(uuid,double precision,double precision)', 'care_forget_old_locations()', 'care_technician_job_distances(uuid,text[])'])
      assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute')`), 'f', `${role} ${fn}`);
  }

  // Gawler, and Willunga about 80 km south of it. No other test's technicians cover both.
  const [NORTH, SOUTH] = ['5118', '5172'];
  const km = (from, to) => Number(last(`select public.care_postcode_km(${quote(from)},${quote(to)})`));
  assert.equal(km(NORTH, NORTH), 0);
  assert.equal(km(NORTH, SOUTH), km(SOUTH, NORTH));
  assert.ok(km(NORTH, SOUTH) > 70 && km(NORTH, SOUTH) < 85, String(km(NORTH, SOUTH)));
  assert.equal(last("select public.care_postcode_km('5118','9999') is null"), 't');

  const technician = name => {
    const user = randomUUID(), expert = randomUUID();
    sql(`insert into auth.users(id,email) values(${q(user)},${quote(`${name}@example.com`)});
      insert into public.user_roles(user_id,role) values(${q(user)},'technician');
      insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until,active,job_types)
        values(${q(expert)},${quote(name)},'Synthetic distance technician',array['repair'],array['${NORTH}','${SOUTH}','9999'],current_date+60,true,array['paint','pdr','wheels']);
      insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)})`);
    sql(publishAvailability(quote, user, OPEN_WEEK));
    return { user, expert };
  };
  const summary = ({ base_postcode, travel_km, postcodes, in_reach }) => ({ base_postcode, travel_km, postcodes, in_reach });
  const travel = (tech, base, distance) => summary(full(tech, base, distance));
  const full = (tech, base, distance) => JSON.parse(last(`select public.care_technician_travel(${q(tech.user)}${base ? `,${quote(base)},${distance}` : ''})`));
  const guest = postcode => {
    const id = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},gen_random_uuid(),repeat('b',64),
      ${quote(JSON.stringify({ name: 'Distance Guest', email: 'distance@example.com', phone: '0400000000', suburb: 'Synthetic', postcode, vehicle: 'Synthetic Mazda', service: 'repair', description: 'Synthetic bumper scratch', preferred_window: 'flexible', consent: true }))})`);
    return id;
  };
  const dispatch = id => last(`select public.care_dispatch_job(${q(id)})`);
  const invited = (id, tech) => sql(`select count(*) from public.care_technician_invitations where journey_id=${q(id)} and expert_id=${q(tech.expert)} and active`) === '1';

  const near = technician('distance-near'), far = technician('distance-far'), unset = technician('distance-unset');
  assert.deepEqual(travel(near), { base_postcode: null, travel_km: null, postcodes: 3, in_reach: 3 });
  // The unknown 9999 always counts: without a location there is no distance to judge.
  assert.deepEqual(travel(near, SOUTH, 25), { base_postcode: SOUTH, travel_km: 25, postcodes: 3, in_reach: 2 });
  assert.deepEqual(travel(far, NORTH, 25), { base_postcode: NORTH, travel_km: 25, postcodes: 3, in_reach: 2 });
  assert.deepEqual(travel(near), { base_postcode: SOUTH, travel_km: 25, postcodes: 3, in_reach: 2 }, 'saved');
  for (const [base, distance] of [['9999', 25], [SOUTH, 4], [SOUTH, 101]]) reject(service(`select public.care_technician_travel(${q(near.user)},${quote(base)},${distance})`), 'VALIDATION_FAILED');
  reject(service(`select public.care_technician_travel(${q(near.user)},${quote(SOUTH)},null)`), 'VALIDATION_FAILED');
  reject(service(`select public.care_technician_travel(${q(randomUUID())})`), 'FORBIDDEN');
  reject(`select public.care_technician_travel(${q(near.user)})`, 'FORBIDDEN');

  // Both cover the postcode; only the one who is near enough is asked. Someone who hasn't chosen is asked as before.
  const job = guest(SOUTH);
  dispatch(job);
  assert.deepEqual([near, far, unset].map(tech => invited(job, tech)), [true, false, true]);

  // Going further adds them to a job still in line; coming closer never takes a job away.
  travel(far, NORTH, 100);
  travel(near, NORTH, 25);
  dispatch(job);
  assert.deepEqual([near, far, unset].map(tech => invited(job, tech)), [true, true, true]);
  assert.equal(JSON.parse(sql(service(`select public.care_technician_read(${q(near.user)},${q(job)})`))).job.access, 'invited');
  assert.equal(sql(`select count(*) from public.audit_events where action='care.set_travel' and resource_id=${quote(near.expert)}`), '2');

  const distances = JSON.parse(last(`select jsonb_object_agg(expert_id,round(km)) from public.care_technician_distances(array[${[near, far, unset].map(tech => q(tech.expert))}],array['${SOUTH}','${SOUTH}','9999'])`));
  assert.deepEqual(distances, { [near.expert]: Math.round(km(NORTH, SOUTH)), [far.expert]: Math.round(km(NORTH, SOUTH)) }, 'nobody without a starting point, nothing for an unknown postcode');

  // ---- From where they are. ----
  const locate = (tech, lat, lng) => JSON.parse(last(`select public.care_technician_location(${q(tech.user)},${lat},${lng})`));
  const own = tech => JSON.parse(last(`select coalesce(jsonb_object_agg(postcode,round(km)),'{}') from public.care_technician_job_distances(${q(tech.expert)},array['${SOUTH}'])`));
  const customerSees = tech => last(`select round(km) from public.care_technician_distances(array[${q(tech.expert)}],array['${SOUTH}'])`);
  const roamer = technician('distance-roamer');
  travel(roamer, NORTH, 25);
  assert.equal(full(roamer).sharing, false);
  const here = locate(roamer, -35.2871234, 138.5567891); // Willunga
  assert.equal(here.sharing, true);
  assert.ok(Date.parse(here.located_at));
  assert.equal(here.base_postcode, NORTH, 'the postcode stays as the backup');
  assert.equal(here.distances.length, 3);
  assert.equal(sql(`select lat||','||lng from public.care_technician_locations where expert_id=${q(roamer.expert)}`), '-35.287,138.557', 'rounded to about 100 metres');
  assert.deepEqual(own(roamer), { [SOUTH]: 0 });
  assert.equal(customerSees(roamer), String(Math.round(km(NORTH, SOUTH))), 'customers only ever see the distance from the postcode');
  const roaming = guest(SOUTH);
  dispatch(roaming);
  assert.ok(invited(roaming, roamer), 'asked for a job near where they are');

  // After 12 hours the postcode counts again, and the location is deleted but sharing stays on.
  sql(`update public.care_technician_locations set located_at=clock_timestamp()-interval '13 hours' where expert_id=${q(roamer.expert)}`);
  assert.equal(full(roamer).located_at, null);
  assert.deepEqual(own(roamer), { [SOUTH]: Math.round(km(NORTH, SOUTH)) });
  const later = guest(SOUTH);
  dispatch(later);
  assert.ok(!invited(later, roamer));
  assert.equal(last('select public.care_forget_old_locations()'), '1');
  assert.equal(sql(`select lat is null and lng is null and located_at is null from public.care_technician_locations where expert_id=${q(roamer.expert)}`), 't');
  assert.equal(full(roamer).sharing, true);

  // Stopping deletes it at once.
  locate(roamer, -35.287, 138.557);
  assert.deepEqual([locate(roamer, 'null', 'null')].map(t => [t.sharing, t.located_at]), [[false, null]]);
  assert.equal(sql(`select count(*) from public.care_technician_locations where expert_id=${q(roamer.expert)}`), '0');
  // Without a postcode yet, the nearest one is filled in.
  assert.deepEqual(summary(locate(unset, -35.287, 138.557)), { base_postcode: SOUTH, travel_km: 25, postcodes: 3, in_reach: 2 });
  reject(service(`select public.care_technician_location(${q(unset.user)},-35,null)`), 'VALIDATION_FAILED');
  reject(service(`select public.care_technician_location(${q(unset.user)},'NaN',138)`), 'VALIDATION_FAILED');
  reject(service(`select public.care_technician_location(${q(randomUUID())},-35,138)`), 'FORBIDDEN');
  // With its minus sign, so a time such as 11:07:35.28 isn't taken for a place.
  assert.equal(sql("select count(*) from public.audit_events where metadata::text ~ '-35\\.28'"), '0', 'no location in the history');
}
