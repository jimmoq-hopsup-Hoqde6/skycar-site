import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { OPEN_WEEK, publishAvailability, tomorrowAt } from './availability-fixture.mjs';

// 20270107100000: what the app may save from a technician's own Google Calendar, and when.
export function verifyGoogleCalendar({ sql, quote }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const last = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1) ?? '';
  const reject = (statement, code) => assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  const technician = () => {
    const user = randomUUID(), expert = randomUUID();
    sql(`insert into auth.users(id) values(${q(user)}); insert into public.user_roles(user_id,role) values(${q(user)},'technician');
      insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${q(expert)},'Google studio','Synthetic technician',array['repair'],array['5168'],current_date+400);
      insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)});`);
    sql(publishAvailability(quote, user, OPEN_WEEK));
    return { user, expert };
  };
  for (const role of ['anon', 'authenticated']) {
    for (const table of ['care_google_calendars', 'care_google_calendar_events']) for (const action of ['select', 'insert', 'update', 'delete']) assert.equal(sql(`select has_table_privilege('${role}','public.${table}','${action}')`), 'f');
    for (const fn of ['care_google_calendar_status(uuid)', 'care_google_calendar_connect(uuid,text)', 'care_google_calendar_disconnect(uuid)', 'care_google_calendar_claim(integer,uuid)', 'care_google_calendar_save(uuid,text,text,boolean,jsonb,jsonb)'])
      assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute')`), 'f', `${role} ${fn}`);
  }
  assert.equal(sql("select bool_and(relrowsecurity) from pg_class where relname in ('care_google_calendars','care_google_calendar_events')"), 't');

  const me = technician(), other = technician(), token = 'v1.synthetic-encrypted-token';
  const connect = (who, value = token) => sql(service(`select public.care_google_calendar_connect(${q(who.user)},${value ? quote(value) : 'null'})`));
  const status = who => { const value = last(`select public.care_google_calendar_status(${q(who.user)})`); return value ? JSON.parse(value) : null; };
  const claim = who => JSON.parse(last(`select coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.care_google_calendar_claim(50${who ? `,${q(who.user)}` : ''}) c`));
  const save = (row, { state = 'connected', calendar = null, fresh = false, busy = null, jobs = [] } = {}) => last(`select public.care_google_calendar_save(${q(row.connection)},${quote(state)},${calendar ? quote(calendar) : 'null'},${fresh},${busy ? busy : 'null'},${quote(JSON.stringify(jobs))}::jsonb)`);
  const check = (from, to) => last(`select public.care_technician_availability_check(${q(me.expert)},${tomorrowAt(from)},${tomorrowAt(to)})`);
  const busyAt = (from, to) => `jsonb_build_array(jsonb_build_object('starts_at',${tomorrowAt(from)},'ends_at',${tomorrowAt(to)}))`;
  reject(service(`select public.care_google_calendar_connect(gen_random_uuid(),${quote(token)})`), 'FORBIDDEN');
  assert.equal(status(me), null);
  connect(me); connect(other, null);
  assert.deepEqual(status(me), { status: 'connected', practice: false, checked_at: null });
  assert.equal(status(other).practice, true);

  // One check at a time, and a finished one waits its turn.
  const [row] = claim(me);
  assert.deepEqual([row.expert_id, row.user_id, row.token, row.practice, row.calendar_id, row.jobs], [me.expert, me.user, token, false, null, []]);
  assert.deepEqual(claim(me), [], 'already being checked');
  assert.deepEqual(claim().map(r => r.expert_id), [other.expert]);
  sql(service(`select public.care_technician_block_time(${q(me.user)},gen_random_uuid(),(now() at time zone 'Australia/Adelaide')::date+1,(now() at time zone 'Australia/Adelaide')::date+1,'06:00','07:00')`));
  assert.equal(save(row, { busy: busyAt(10, 12) }), 't');
  assert.deepEqual([check(9, 10), check(10, 11), check(6, 7)], ['AVAILABLE', 'SLOT_UNAVAILABLE', 'SLOT_UNAVAILABLE']);
  assert.deepEqual(claim().map(r => r.expert_id).filter(id => id === me.expert), [], 'checked a moment ago');
  const again = claim(me)[0];
  save(again, { busy: busyAt(13, 14) });
  assert.deepEqual([check(10, 11), check(13, 14), check(6, 7)], ['AVAILABLE', 'SLOT_UNAVAILABLE', 'SLOT_UNAVAILABLE'], 'new busy times replace the old ones, never the technician’s own blocks');
  save(claim(me)[0]);
  assert.equal(check(13, 14), 'SLOT_UNAVAILABLE', 'a failed read keeps the last known times');
  const googleBlock = sql(`select id from public.care_technician_busy_times where expert_id=${q(me.expert)} and source='google'`);
  sql(service(`select public.care_technician_open_time(${q(me.user)},${q(googleBlock)})`));
  assert.equal(check(13, 14), 'SLOT_UNAVAILABLE', 'Google times are only changed in Google');

  // Booked jobs go in once, move with the booking, and come out if cancelled. No customer details leave.
  const id = randomUUID();
  sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},gen_random_uuid(),repeat('d',64),'{"name":"Private Person","phone":"0400000000","service":"repair","postcode":"5168"}');
    insert into public.care_journeys(id,guest_request_id,expert_id,state,customer_details,starts_at,ends_at) values(${q(id)},${q(id)},${q(me.expert)},'booking_requested','{"name":"Private Person","address":"1 Private Street","postcode":"5168"}',${tomorrowAt(15)},${tomorrowAt(17)})`);
  let next = claim(me)[0]; save(next);
  assert.deepEqual(next.jobs, [], 'not until it is confirmed');
  sql(`update public.care_journeys set state='scheduled' where id=${q(id)}`);
  next = claim(me)[0];
  assert.deepEqual(next.jobs.map(j => [j.id, j.kind, j.action, j.known, j.service, j.postcode]), [[id, 'booking', 'put', false, 'repair', '5168']]);
  assert.ok(!JSON.stringify(next).includes('Private'));
  save(next, { calendar: 'skycar-calendar', jobs: next.jobs });
  next = claim(me)[0]; save(next);
  assert.deepEqual([next.calendar_id, next.jobs], ['skycar-calendar', []]);
  sql(`update public.care_journeys set starts_at=starts_at+interval '1 hour',ends_at=ends_at+interval '1 hour' where id=${q(id)}`);
  next = claim(me)[0]; save(next, { jobs: next.jobs });
  assert.deepEqual(next.jobs.map(j => [j.action, j.known]), [['put', true]]);
  sql(`update public.care_journeys set state='completed' where id=${q(id)}`);
  next = claim(me)[0]; save(next);
  assert.deepEqual(next.jobs, [], 'finished work stays in their calendar');
  sql(`update public.care_journeys set state='cancelled' where id=${q(id)}`);
  next = claim(me)[0]; save(next, { jobs: next.jobs });
  assert.deepEqual(next.jobs.map(j => j.action), ['remove']);
  next = claim(me)[0];
  assert.deepEqual(next.jobs, []);

  // Permission withdrawn, then disconnected. A check that was already running can't bring anything back.
  save(next, { state: 'reconnect' });
  assert.equal(status(me).status, 'reconnect'); assert.deepEqual(claim(me), []);
  connect(me);
  const running = claim(me)[0];
  assert.equal(last(`select public.care_google_calendar_disconnect(${q(me.user)})`), token);
  assert.equal(save(running, { busy: busyAt(9, 10) }), 'f');
  assert.deepEqual([check(9, 10), check(13, 14), check(6, 7), status(me)], ['AVAILABLE', 'AVAILABLE', 'SLOT_UNAVAILABLE', null]);
  assert.equal(sql(`select count(*) from public.care_google_calendar_events where expert_id=${q(me.expert)}`), '0');
  assert.equal(last(`select public.care_google_calendar_disconnect(${q(me.user)})`), '');
  sql(`delete from public.care_google_calendars where expert_id=${q(other.expert)}`);
}
