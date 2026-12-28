import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { OPEN_WEEK, publishAvailability, tomorrowAt } from './availability-fixture.mjs';

// 20261224100000_care_job_dispatch.sql: each new request goes to every technician who can do it.
export async function verifyJobDispatch({ sql, quote, result }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const last = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1) ?? '';
  const reject = (statement, code) => assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  const list = values => values ? `array[${values.map(quote)}]::text[]` : 'null';
  const dispatch = (id, needs) => JSON.parse(last(`select public.care_dispatch_job(${q(id)}${needs ? `,${list(needs)}` : ''})`));
  const due = () => last("select coalesce(string_agg(d::text,','),'') from public.care_due_job_dispatches(50) d").split(',').filter(Boolean);
  const invited = id => sql(`select coalesce(string_agg(expert_id::text,',' order by expert_id),'') from public.care_technician_invitations where journey_id=${q(id)} and active`).split(',').filter(Boolean);
  const status = id => sql(`select status from public.care_job_dispatches where request_id=${q(id)}`);
  const emails = id => JSON.parse(last(`select coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.care_claim_journey_notifications(50) c where kind='job_invited' and journey_id=${q(id)}`));
  sql('alter table auth.users add column if not exists email text');
  // Earlier tests leave their own requests waiting, enough to fill the list of jobs to try again.
  sql("update public.care_job_dispatches set status='closed'");

  // Postcodes no other test uses, so only this test's technicians can match.
  const [HOME, AWAY, THIN, SKILL] = ['5173', '5174', '5172', '5171'];
  const technician = (name, { postcodes = [HOME], services = ['repair'], insured = 60, hours = OPEN_WEEK, active = true, role = true, linked = true, types = services.includes('repair') ? ['paint', 'pdr', 'wheels'] : ['cleaning'] } = {}) => {
    const user = randomUUID(), expert = randomUUID();
    sql(`insert into auth.users(id,email) values(${q(user)},${quote(`${name}@example.com`)});
      ${role || hours ? `insert into public.user_roles(user_id,role) values(${q(user)},'technician');` : ''}
      insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until,active,job_types)
        values(${q(expert)},${quote(name)},'Synthetic dispatch technician',array[${services.map(quote)}],array[${postcodes.map(quote)}],current_date+${insured},true,${list(types)});
      ${linked || hours ? `insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)});` : ''}`);
    if (hours) sql(publishAvailability(quote, user, hours));
    if (!role) sql(`delete from public.user_roles where user_id=${q(user)}`);
    if (!linked) sql(`delete from public.care_technician_accounts where user_id=${q(user)}`);
    if (!active) sql(`update public.care_experts set active=false where id=${q(expert)}`);
    return { user, expert, email: `${name}@example.com` };
  };
  const guest = ({ postcode = HOME, kind = 'repair' } = {}) => {
    const id = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},gen_random_uuid(),repeat('b',64),
      ${quote(JSON.stringify({ name: 'Dispatch Guest', email: 'guest@example.com', phone: '0400000000', suburb: 'Synthetic', postcode, vehicle: 'Synthetic Mazda', service: kind, description: 'Synthetic bumper scratch', preferred_window: 'flexible', consent: true }))})`);
    return id;
  };
  const command = (tech, action, id, payload = "'{}'") => service(`select public.care_technician_job_command(${q(tech.user)},gen_random_uuid(),${quote(action)},${q(id)},${payload}::jsonb)`);

  // ---- Access: no browser role can read, run or trigger any of it. ----
  for (const role of ['anon', 'authenticated']) {
    assert.equal(sql(`select has_table_privilege('${role}','public.care_job_dispatches','select')`), 'f');
    for (const fn of ['care_dispatch_job(uuid,text[])', 'care_technician_job_types(uuid,text[])', 'care_can_do_job(text[],text,text[])', 'care_due_job_dispatches(integer)', 'care_expert_has_open_day(uuid,date,date)', 'care_queue_job_dispatch()', 'care_requeue_job_dispatch()'])
      assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute')`), 'f', `${role} ${fn}`);
  }
  reject(`select public.care_dispatch_job(gen_random_uuid())`, 'FORBIDDEN');

  // ---- Only technicians who could really take the job are asked. ----
  const good = [1, 2, 3, 4, 5, 6].map(n => technician(`dispatch-good-${n}`));
  const goodIds = good.map(t => t.expert);
  technician('dispatch-unconfirmed', { types: null });
  technician('dispatch-elsewhere', { postcodes: ['5000'] });
  technician('dispatch-cleaner', { services: ['cleaning'] });
  technician('dispatch-uninsured', { insured: -1 });
  technician('dispatch-inactive', { active: false });
  technician('dispatch-no-hours', { hours: null });
  technician('dispatch-no-role', { role: false });
  technician('dispatch-unlinked', { linked: false });
  const today = sql("select (clock_timestamp() at time zone 'Australia/Adelaide')::date");
  const closedDays = Array.from({ length: 16 }, (_, n) => ({ date: new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10), windows: [] }));
  technician('dispatch-on-leave', { hours: JSON.stringify({ ...JSON.parse(OPEN_WEEK), exceptions: closedDays }) });

  const first = guest();
  assert.equal(status(first), 'pending', 'queued with the request');
  assert.deepEqual(dispatch(first), { status: 'sent', asked: 6, added: 6 });
  const round1 = invited(first);
  assert.deepEqual(round1, [...goodIds].sort(), 'everyone who fits, and nobody else');
  assert.deepEqual(dispatch(first), { status: 'sent', asked: 6, added: 0 }, 'a second run asks nobody new');
  assert.equal(sql(`select count(*) from public.audit_events where action='care.auto_invite_technician' and metadata->>'journey_id'=${quote(first)}`), '6');

  // The invited technician sees it through the existing inbox; others do not.
  const byId = Object.fromEntries(good.map(t => [t.expert, t]));
  const read = tech => service(`select public.care_technician_read(${q(tech.user)},${q(first)})`);
  assert.equal(JSON.parse(sql(read(byId[round1[0]]))).job.access, 'invited');
  reject(read(technician('dispatch-late', { postcodes: ['5170'] })), 'NOT_FOUND');

  // ---- Emails: one each, to the technician and never the customer. ----
  assert.deepEqual(emails(first).map(e => [e.kind, e.email]).sort(), round1.map(id => ['job_invited', byId[id].email]).sort());
  assert.deepEqual(emails(first), []);

  // ---- Declines: never asked again, and an invitation withdrawn before its email went out is not emailed. ----
  const second = guest();
  dispatch(second);
  for (const id of round1.slice(0, 4)) sql(command(byId[id], 'decline', second));
  assert.equal(status(second), 'pending');
  assert.deepEqual(dispatch(second), { status: 'short', asked: 2, added: 0 });
  assert.deepEqual(emails(second).map(e => e.email).filter(Boolean).sort(), round1.slice(4).map(id => byId[id].email).sort());

  // ---- Job types: only technicians who said they do this kind of work. ----
  const painter = technician('dispatch-painter', { postcodes: [SKILL], types: ['paint'] });
  const dentist = technician('dispatch-pdr', { postcodes: [SKILL], types: ['pdr'] });
  const both = technician('dispatch-both', { postcodes: [SKILL], types: ['paint', 'pdr'] });
  const rims = technician('dispatch-rims', { postcodes: [SKILL], types: ['wheels'] });
  const askedFor = needs => { const id = guest({ postcode: SKILL }); dispatch(id, needs); return invited(id); };
  const ids = (...who) => who.map(t => t.expert).sort();
  assert.deepEqual(askedFor(['pdr']), ids(dentist, both));
  assert.deepEqual(askedFor(['paint']), ids(painter, both));
  assert.deepEqual(askedFor(['dent']), ids(painter, dentist, both));
  assert.deepEqual(askedFor(['paint', 'pdr']), ids(both), 'one technician does the whole job');
  assert.deepEqual(askedFor(['wheels']), ids(rims));
  assert.deepEqual(askedFor(), ids(painter, dentist, both, rims), 'without selected damage, any repair technician can look');

  const jobTypes = (tech, types) => JSON.parse(last(`select public.care_technician_job_types(${q(tech.user)}${types ? `,${list(types)}` : ''})`));
  const waiting = guest({ postcode: SKILL });
  assert.equal(dispatch(waiting, ['paint', 'wheels']).asked, 0);
  assert.deepEqual(jobTypes(rims), { services: ['repair'], job_types: ['wheels'] });
  assert.deepEqual(jobTypes(rims, ['wheels', 'paint']), { services: ['repair'], job_types: ['paint', 'wheels'] });
  assert.deepEqual(dispatch(waiting), { status: 'short', asked: 1, added: 1 }, 'the needs are remembered for later tries');
  assert.deepEqual(invited(waiting), ids(rims));
  for (const bad of [['cleaning'], ['paint', 'paint'], ['welding']]) reject(service(`select public.care_technician_job_types(${q(rims.user)},${list(bad)})`), 'VALIDATION_FAILED');
  reject(service(`select public.care_technician_job_types(${q(rims.user)},'{}'::text[])`), 'VALIDATION_FAILED');
  reject(service(`select public.care_technician_job_types(gen_random_uuid())`), 'FORBIDDEN');

  // ---- Anything that isn't a car (20270202090000): only technicians who ticked it, however the job is run. ----
  const signs = technician('dispatch-signs', { postcodes: [SKILL], types: ['other'] });
  const allRound = technician('dispatch-all-round', { postcodes: [SKILL], types: ['paint', 'other'] });
  const caravan = guest({ postcode: SKILL });
  // Marked by the app before anything is sent out, so a later run without needs still knows.
  assert.equal(last(`update public.care_job_dispatches set needs=array['other'] where request_id=${q(caravan)} returning 'marked'`).split('\n')[0], 'marked');
  assert.equal(dispatch(caravan).asked, 2);
  assert.deepEqual(invited(caravan), ids(signs, allRound));
  assert.ok(!askedFor().includes(signs.expert), 'car repairs never go to someone who only does other things');
  assert.ok(!askedFor(['paint']).includes(signs.expert));
  assert.deepEqual(jobTypes(signs, ['pdr', 'other']).job_types, ['other', 'pdr']);
  sql(`update public.care_experts set active=false where id in (${q(signs.expert)},${q(allRound.expert)})`);

  // ---- Too few: kept waiting, retried by the sweep, filled when someone becomes available. ----
  const thin = guest({ postcode: THIN });
  assert.deepEqual(dispatch(thin), { status: 'short', asked: 0, added: 0 });
  assert.ok(!due().includes(thin), 'not again straight away');
  sql(`update public.care_job_dispatches set last_run_at=clock_timestamp()-interval '31 minutes' where request_id=${q(thin)}`);
  assert.ok(due().includes(thin));
  const newcomer = technician('dispatch-newcomer', { postcodes: [THIN] });
  assert.deepEqual(dispatch(thin), { status: 'short', asked: 1, added: 1 });
  assert.deepEqual(invited(thin), [newcomer.expert]);
  sql(`update public.care_job_dispatches set created_at=clock_timestamp()-interval '15 days',last_run_at=clock_timestamp()-interval '1 day' where request_id=${q(thin)}`);
  assert.ok(!due().includes(thin), 'stops after two weeks');
  const lost = guest({ postcode: THIN });
  sql(`update public.care_job_dispatches set created_at=clock_timestamp()-interval '3 minutes' where request_id=${q(lost)}`);
  assert.ok(due().includes(lost), 'a run that never happened is picked up');
  reject(service('select public.care_due_job_dispatches(0)'), 'VALIDATION_FAILED');

  // ---- Requests from before this change are never sent out. ----
  const old = guest();
  sql(`delete from public.care_job_dispatches where request_id=${q(old)}`);
  assert.equal(dispatch(old).status, 'not_queued');
  assert.deepEqual(invited(old), []);

  // ---- Two runs at once ask each technician once. ----
  const race = guest();
  const runs = await Promise.all([1, 2, 3].map(() => result(service(`select public.care_dispatch_job(${q(race)})`))));
  assert.ok(runs.every(r => !r.error), JSON.stringify(runs.map(r => r.output)));
  assert.equal(invited(race).length, 6);

  // ---- Signed-in customer: sent with the checked postcode; name and phone needed before booking. ----
  const customer = randomUUID(), vehicle = randomUUID(), account = randomUUID();
  sql(`insert into auth.users(id,email) values(${q(customer)},'dispatch.customer@example.com');
    insert into public.user_roles(user_id,role) values(${q(customer)},'customer') on conflict do nothing;
    insert into public.vehicles(id,owner_id,make,model,year) values(${q(vehicle)},${q(customer)},'Kia','Dispatch',2021);
    insert into public.care_requests(id,customer_id,vehicle_id,service,description,preferred_window,next_update_at,escalation_minutes,service_postcode,service_postcode_source)
      values(${q(account)},${q(customer)},${q(vehicle)},'repair','Synthetic account scratch','flexible',clock_timestamp()+interval '1 hour',30,${quote(HOME)},'submit')`);
  assert.equal(dispatch(account).added, 6);
  const winner = byId[invited(account)[0]];
  sql(command(winner, 'quote', account, `jsonb_build_object('scope_summary','Repair the bumper scratch','total_price_cents',45000,'expires_at',to_jsonb(${tomorrowAt(8)}),'starts_at',to_jsonb(${tomorrowAt(9)}),'ends_at',to_jsonb(${tomorrowAt(12)}))`));
  const proposal = sql(`select id from public.care_reviewed_quotes where journey_id=${q(account)} and status='issued'`);
  const journey = (action, payload) => service(`select public.care_journey_command(${quote(action)},${q(account)},${q(customer)},null,gen_random_uuid(),${quote(JSON.stringify(payload))}::jsonb)`);
  const select = () => journey('select_quote', { quote_id: proposal, address: '1 Synthetic Street' });
  reject(select(), 'DETAILS_REQUIRED');
  sql(journey('update_details', { name: 'Dispatch Customer', phone: '0400000001', suburb: 'Synthetic', postcode: HOME }));
  assert.equal(status(account), 'sent', 'the same postcode changes nothing');
  sql(select());
  assert.deepEqual(dispatch(account), { status: 'closed', asked: 0, added: 0 }, 'nobody is asked once the customer has chosen');

  // ---- A new postcode sends the job to technicians who cover it. ----
  const moved = guest(), movedKey = sql(`select idempotency_key from public.care_guest_requests where id=${q(moved)}`);
  dispatch(moved);
  const covering = [1, 2, 3, 4].map(n => technician(`dispatch-away-${n}`, { postcodes: [AWAY] }));
  sql(service(`select public.care_journey_command('update_details',${q(moved)},null,${q(movedKey)},gen_random_uuid(),${quote(JSON.stringify({ name: 'Dispatch Guest', phone: '0400000000', suburb: 'Synthetic', postcode: AWAY }))}::jsonb)`));
  assert.equal(status(moved), 'pending');
  assert.deepEqual(dispatch(moved), { status: 'sent', asked: 4, added: 4 });
  assert.ok(covering.every(t => invited(moved).includes(t.expert)));
}
