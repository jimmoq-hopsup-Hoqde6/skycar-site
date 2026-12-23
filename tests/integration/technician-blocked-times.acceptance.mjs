import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { publishAvailability, tomorrowAt, weekOf } from './availability-fixture.mjs';

// 20270107090000: a technician blocks days or times, and nothing can be quoted, sent or booked over them.
export async function verifyTechnicianBlockedTimes({ sql, quote, result }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const last = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1) ?? '';
  const reject = (statement, code) => assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  const today = sql("select (clock_timestamp() at time zone 'Australia/Adelaide')::date");
  const day = n => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10);
  const HOME = '5169';
  const technician = () => {
    const user = randomUUID(), expert = randomUUID();
    sql(`insert into auth.users(id,email) values(${q(user)},'blocked@example.com'); insert into public.user_roles(user_id,role) values(${q(user)},'technician');
      insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until,job_types)
        values(${q(expert)},'Calendar studio','Synthetic calendar technician',array['repair'],array['${HOME}'],current_date+400,array['paint']);
      insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)});`);
    return { user, expert };
  };
  const me = technician(), other = technician();
  sql(publishAvailability(quote, me.user, weekOf('08:00', '16:00')));
  const time = value => value ? quote(value) : 'null';
  const blockSql = (who, id, from, to, starts, ends) => `select public.care_technician_block_time(${q(who.user)},${q(id)},${quote(from)},${quote(to)},${time(starts)},${time(ends)})`;
  const block = (from, to = from, starts, ends, id = randomUUID()) => { sql(service(blockSql(me, id, from, to, starts, ends))); return id; };
  const open = (id, date, who = me) => sql(service(`select public.care_technician_open_time(${q(who.user)},${q(id)}${date ? `,${quote(date)}` : ''})`));
  const calendar = (days = 14, who = me) => JSON.parse(last(`select public.care_technician_calendar(${q(who.user)},${days})`));
  const on = n => calendar().days[n];
  const blocks = n => on(n).blocks.map(b => `${b.starts}-${b.ends}`);
  const openHours = n => on(n).open.map(g => `${g.starts}-${g.ends}`);
  const check = (from, to) => last(`select public.care_technician_availability_check(${q(me.expert)},${tomorrowAt(from)},${tomorrowAt(to)})`);
  const next = () => last(`select public.care_technician_next_available(${q(me.expert)})`);
  const openDay = (from, to) => last(`select public.care_expert_has_open_day(${q(me.expert)},${quote(day(from))},${quote(day(to))})`);

  // ---- Access: only the server, and only for the technician's own calendar. ----
  for (const role of ['anon', 'authenticated']) {
    for (const action of ['select', 'insert', 'update', 'delete']) assert.equal(sql(`select has_table_privilege('${role}','public.care_technician_busy_times','${action}')`), 'f');
    for (const fn of ['care_technician_open_gaps(uuid,date,date)', 'care_technician_own_expert(uuid)', 'care_technician_block_time(uuid,uuid,date,date,time,time)', 'care_technician_open_time(uuid,uuid,date)', 'care_technician_calendar(uuid,integer)'])
      assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute')`), 'f', `${role} ${fn}`);
  }
  assert.equal(sql("select relrowsecurity from pg_class where oid='public.care_technician_busy_times'::regclass"), 't');
  reject(service(`select public.care_technician_calendar(gen_random_uuid(),14)`), 'FORBIDDEN');
  for (const days of [0, 93, 'null']) reject(service(`select public.care_technician_calendar(${q(me.user)},${days})`), 'VALIDATION_FAILED');

  // ---- Nothing blocked: the usual hours, unchanged. ----
  const start = calendar();
  assert.equal(start.today, today); assert.equal(start.published, true); assert.equal(start.days.length, 14);
  assert.deepEqual(on(1), { date: day(1), works: true, open: [{ starts: '08:00', ends: '16:00' }], blocks: [], jobs: [] });
  assert.equal(calendar(14, other).published, false);
  assert.equal(calendar(14, other).days[1].works, false);
  assert.equal(check(9, 11), 'AVAILABLE');

  // ---- Part of a day. ----
  const lunch = block(day(1), day(1), '10:00', '12:00');
  assert.deepEqual(blocks(1), ['10:00-12:00']);
  assert.deepEqual(openHours(1), ['08:00-10:00', '12:00-16:00']);
  assert.deepEqual([check(8, 10), check(9, 11), check(10, 12), check(11, 13), check(12, 14), check(8, 16)],
    ['AVAILABLE', 'SLOT_UNAVAILABLE', 'SLOT_UNAVAILABLE', 'SLOT_UNAVAILABLE', 'AVAILABLE', 'SLOT_UNAVAILABLE']);
  block(day(1), day(1), '10:00', '12:00', lunch);
  assert.deepEqual(blocks(1), ['10:00-12:00'], 'sending it twice saves it once');
  reject(service(blockSql(me, lunch, day(2), day(2))), 'IDEMPOTENCY_CONFLICT');
  reject(service(blockSql(other, lunch, day(1), day(1), '10:00', '12:00')), 'IDEMPOTENCY_CONFLICT');
  open(lunch, null, other);
  assert.deepEqual(blocks(1), ['10:00-12:00'], 'nobody else can open it');
  open(lunch); open(lunch);
  assert.deepEqual(openHours(1), ['08:00-16:00']);

  // ---- Whole days, and one day back from a holiday. ----
  const holiday = block(day(1), day(5));
  assert.deepEqual([1, 5, 6].map(blocks), [['00:00-24:00'], ['00:00-24:00'], []]);
  assert.equal(check(9, 11), 'SLOT_UNAVAILABLE');
  assert.equal(openDay(1, 5), 'f'); assert.equal(openDay(1, 6), 't');
  sql(publishAvailability(quote, me.user, weekOf('07:00', '15:00'), 1));
  assert.deepEqual(blocks(3), ['00:00-24:00'], 'new usual hours keep the holiday');
  assert.deepEqual(openHours(6), ['07:00-15:00']);
  open(holiday, day(3)); open(holiday, day(3));
  assert.deepEqual([2, 3, 4].map(n => blocks(n).length), [1, 0, 1]);
  open(holiday, day(9));
  assert.deepEqual([1, 2, 3, 4, 5].map(n => blocks(n).length), [1, 1, 0, 1, 1], 'a day outside it changes nothing');
  assert.equal(openDay(1, 5), 't');
  sql(`delete from public.care_technician_busy_times where expert_id=${q(me.expert)}`);

  for (const [from, to, starts, ends] of [[day(-1), day(1)], [day(2), day(1)], [day(1), day(369)], [day(549), day(549)], [day(1), day(1), '10:00', '10:00'], [day(1), day(1), '12:00', '10:00'], [day(1), day(1), '10:00', '10:05'], [day(1), day(2), '10:00', '12:00'], [day(1), day(1), '10:00', null]])
    reject(service(blockSql(me, randomUUID(), from, to, starts, ends)), 'VALIDATION_FAILED');

  // ---- Jobs: no invitation without open time, no quote or booking over a block, and booked work is left alone. ----
  const guest = () => {
    const id = randomUUID(), key = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},${q(key)},repeat('c',64),
      ${quote(JSON.stringify({ name: 'Calendar Guest', email: 'guest@example.com', phone: '0400000000', suburb: 'Synthetic', postcode: HOME, vehicle: 'Synthetic Mazda', service: 'repair', description: 'Synthetic bumper scratch', preferred_window: 'flexible', consent: true }))})`);
    return { id, key };
  };
  const dispatch = id => JSON.parse(last(`select public.care_dispatch_job(${q(id)},array['paint'])`));
  const away = block(day(1), day(14));
  const job = guest();
  assert.equal(dispatch(job.id).asked, 0, 'fully blocked for two weeks');
  open(away, day(1));
  assert.equal(dispatch(job.id).asked, 1, 'asked once a day is open again');
  const slot = async (from, to) => {
    const payload = `jsonb_build_object('scope_summary','Repaint the scratched bumper','total_price_cents',45000,'expires_at',${tomorrowAt(7)},'starts_at',${tomorrowAt(from)},'ends_at',${tomorrowAt(to)})`;
    return result(service(`select public.care_technician_job_command(${q(me.user)},gen_random_uuid(),'quote',${q(job.id)},${payload})`));
  };
  const busy = block(day(1), day(1), '08:00', '09:00');
  assert.match((await slot(8, 10)).output ?? '', /AVAILABILITY_SLOT_UNAVAILABLE/);
  assert.equal((await slot(9, 11)).error, undefined);
  open(busy);
  assert.deepEqual(on(1).jobs.map(j => [j.id, j.kind, j.starts, j.ends]), [[job.id, 'offered', '09:00', '11:00']]);
  assert.deepEqual(openHours(1), ['07:00-15:00'], 'an offer does not hold the time');
  const offer = sql(`select id from public.care_reviewed_quotes where journey_id=${q(job.id)} and status='issued'`);
  const choose = () => result(service(`select public.care_journey_command('select_quote',${q(job.id)},null,${q(job.key)},gen_random_uuid(),jsonb_build_object('quote_id',${quote(offer)},'address','1 Synthetic Street'))`));
  const during = block(day(1), day(1), '10:30', '11:30');
  assert.match((await choose()).output ?? '', /AVAILABILITY_SLOT_UNAVAILABLE/, 'blocked after quoting: the customer cannot pick it');
  open(during);
  assert.equal((await choose()).error, undefined);
  assert.equal(on(1).jobs[0].kind, 'requested');
  assert.deepEqual(openHours(1), ['07:00-09:00', '11:00-15:00']);
  sql(`update public.care_journeys set state='scheduled' where id=${q(job.id)}`);
  block(day(1));
  assert.deepEqual([on(1).jobs[0].kind, sql(`select state from public.care_journeys where id=${q(job.id)}`)], ['booked', 'scheduled'], 'a block never moves a booking');
  assert.deepEqual(calendar(14, other).days[1].jobs, [], 'nobody else sees it');

  // ---- The next free day customers see. ----
  sql(`delete from public.care_technician_busy_times where expert_id=${q(me.expert)}`);
  block(day(0), day(2));
  assert.equal(next(), day(3));
  block(day(3), day(3), '08:30', '13:30');
  assert.equal(next(), day(4), 'two 90 minute gaps are not enough');
  sql(`insert into public.care_work_problems(journey_id,round,details,status,starts_at,ends_at)
    values(${q(job.id)},1,'Synthetic fix visit','booked',('${day(4)} 07:00'::timestamp at time zone 'Australia/Adelaide'),('${day(4)} 15:00'::timestamp at time zone 'Australia/Adelaide'))`);
  assert.equal(next(), day(5), 'a booked fix visit is taken too');
  assert.equal(on(4).jobs[0].kind, 'fix');
  assert.deepEqual(openHours(4), []);

  // ---- Clock changes: the day is still blocked from midnight to midnight (3 October 2027 has 23 hours). ----
  block('2027-10-03');
  assert.equal(sql(`select extract(epoch from ends_at-starts_at)/3600 from public.care_technician_busy_times where expert_id=${q(me.expert)} and ends_at > '2027-10-03'`).replace(/\.0+$/, ''), '23');

  sql(`insert into public.care_technician_busy_times(id,expert_id,starts_at,ends_at) select gen_random_uuid(),${q(me.expert)},now()+interval '1 day',now()+interval '2 days' from generate_series(1,300)`);
  reject(service(blockSql(me, randomUUID(), day(1), day(1))), 'TOO_MANY_BLOCKS');
  sql(`delete from public.care_work_problems where journey_id=${q(job.id)}; delete from public.care_technician_busy_times where expert_id=${q(me.expert)}`);
}
