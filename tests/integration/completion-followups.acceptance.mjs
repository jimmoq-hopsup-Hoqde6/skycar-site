import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// 20261209090000_care_completion_followups.sql (#183). Disposable database only.
export async function verifyCompletionFollowups({sql, quote}) {
  let checks = 0;
  const equal = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const fails = (statement, code, label = code) => {
    assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), label);
    checks++;
  };
  const asService = statement => `begin;set local role service_role;${statement};commit;`;

  equal(sql("select string_agg(r||':'||has_table_privilege(r,'public.care_completion_followups','select')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r"),
    'anon:false,authenticated:false,service_role:true');
  equal(sql("select string_agg(r||':'||has_function_privilege(r,'public.care_completion_followup_resolve(uuid,uuid,text)','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r"),
    'anon:false,authenticated:false,service_role:true');
  equal(sql("select count(*) from pg_class where relkind='S' and relname like 'care_completion_followups%'"), '0', 'no new sequence');

  const customer = randomUUID(), vehicle = randomUUID(), journey = randomUUID(), admin = randomUUID(), stranger = randomUUID();
  sql(`insert into auth.users(id) values(${quote(customer)}),(${quote(admin)}),(${quote(stranger)});
    insert into public.user_roles(user_id,role) values(${quote(admin)},'admin') on conflict do nothing;
    insert into public.vehicles(id,owner_id,make,model,year) values(${quote(vehicle)},${quote(customer)},'Kia','Followup',2022);
    insert into public.care_requests(id,customer_id,vehicle_id,service,description,preferred_window,next_update_at,escalation_minutes)
      values(${quote(journey)},${quote(customer)},${quote(vehicle)},'repair','Synthetic followup request','flexible',clock_timestamp()+interval '1 hour',30);
    insert into public.care_journeys(id,account_request_id,state) values(${quote(journey)},${quote(journey)},'review');`);
  const report = details => sql(`update public.care_journeys set completion_review_state='issue_reported',completion_issue_details=${quote(details)} where id=${quote(journey)}::uuid;
    insert into public.care_journey_events(journey_id,type) values(${quote(journey)},'completion_issue_reported');`);
  const list = () => sql(`select coalesce(string_agg(round||':'||kind||':'||status,',' order by round),'') from public.care_completion_followups where journey_id=${quote(journey)}::uuid`);

  sql(`insert into public.care_journey_events(journey_id,type) values(${quote(journey)},'completion_confirmed')`);
  equal(list(), '', 'other events create nothing');
  report('The paint colour does not match the door.');
  equal(list(), '1:fix_visit:open', 'first report: fix visit');
  equal(sql(`select issue_details from public.care_completion_followups where journey_id=${quote(journey)}::uuid and round=1`), 'The paint colour does not match the door.');
  report('Still a visible line after the second visit.');
  equal(list(), '1:fix_visit:open,2:support_ticket:open', 'second report: support ticket');
  report('A third report also goes to support.');
  equal(list().split(',').at(-1), '3:support_ticket:open');

  const first = sql(`select id from public.care_completion_followups where journey_id=${quote(journey)}::uuid and round=1`);
  fails(asService(`select public.care_completion_followup_resolve(${quote(stranger)}::uuid,${quote(first)}::uuid,'Booked a fix visit')`), 'FORBIDDEN', 'only operations admins resolve');
  fails(`select public.care_completion_followup_resolve(${quote(admin)}::uuid,${quote(first)}::uuid,'Booked a fix visit')`, 'FORBIDDEN', 'only through the service role');
  fails(asService(`select public.care_completion_followup_resolve(${quote(admin)}::uuid,${quote(first)}::uuid,'  ')`), 'VALIDATION_FAILED');
  equal(sql(asService(`select public.care_completion_followup_resolve(${quote(admin)}::uuid,${quote(first)}::uuid,'Fix visit booked for Tuesday 10am')`)).split('\n').filter(Boolean).at(-1), 'resolved');
  fails(asService(`select public.care_completion_followup_resolve(${quote(admin)}::uuid,${quote(first)}::uuid,'Again')`), 'INVALID_TRANSITION', 'resolved once');
  equal(list().split(',')[0], '1:fix_visit:resolved');
  equal(sql(`select count(*) from public.audit_events where resource_id=${quote(first)} and action='care.completion_followup_resolved'`), '1', 'audited');
  fails(`update public.care_completion_followups set kind='support_ticket' where id=${quote(first)}::uuid`, 'violates check constraint', 'round 1 is always a fix visit');

  assert.ok(checks >= 15, `ran ${checks} checks`);
}
