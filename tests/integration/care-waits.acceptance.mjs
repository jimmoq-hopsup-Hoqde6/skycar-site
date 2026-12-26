import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { OPEN_WEEK, publishAvailability } from './availability-fixture.mjs';

// 20270128090000_care_waits.sql (D-030): how long a customer waits, and what happens when nobody answers.
export function verifyCareWaits({ sql, quote }) {
  const q = value => `${quote(value)}::uuid`;
  const last = statement => sql(`begin;set local role service_role;${statement};commit;`).split('\n').filter(Boolean).at(-1) ?? '';

  // Only 8 am to 6 pm in Adelaide counts.
  const add = (at, minutes) => sql(`select to_char(public.care_daytime_add(${quote(at)}::timestamp at time zone 'Australia/Adelaide',${minutes}) at time zone 'Australia/Adelaide','YYYY-MM-DD HH24:MI')`);
  assert.equal(add('2027-01-12 10:15', 60), '2027-01-12 11:15');
  assert.equal(add('2027-01-12 17:00', 60), '2027-01-12 18:00', 'up to closing');
  assert.equal(add('2027-01-12 17:30', 60), '2027-01-13 08:30', 'the rest is the next morning');
  assert.equal(add('2027-01-12 23:50', 60), '2027-01-13 09:00');
  assert.equal(add('2027-01-12 03:00', 60), '2027-01-12 09:00');
  assert.equal(add('2027-01-12 18:00', 0), '2027-01-13 08:00');
  assert.equal(add('2027-01-12 10:00', 900), '2027-01-13 15:00', 'longer than a day');
  assert.equal(add('2027-04-03 17:30', 60), '2027-04-04 08:30', 'the night the clocks change');

  for (const role of ['anon', 'authenticated']) {
    assert.equal(sql(`select has_table_privilege('${role}','public.care_waits','select')`), 'f');
    for (const fn of ['care_daytime_add(timestamptz,integer)', 'care_quote_reminders(integer)', 'care_overdue_waits(integer)', 'care_wait_chased(uuid,text,timestamptz)', 'care_start_quote_wait()', 'care_start_booking_wait()', 'care_prices_end_quote_wait()', 'care_saved_technician_time()'])
      assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute')`), 'f', `${role} ${fn}`);
  }
  assert.equal(sql("select has_table_privilege('service_role','public.care_waits','update')||','||relrowsecurity from pg_class where oid='public.care_waits'::regclass"), 'false,true');

  sql("update public.care_job_dispatches set status='closed'; delete from public.care_waits");
  const HOME = '5163', NOBODY = '5167';
  const technician = name => {
    const user = randomUUID(), expert = randomUUID();
    sql(`insert into auth.users(id,email) values(${q(user)},${quote(`${name}@waits.test`)});
      insert into public.user_roles(user_id,role) values(${q(user)},'technician');
      insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until,active,job_types)
        values(${q(expert)},${quote(name)},'Synthetic waits technician',array['repair'],array[${quote(HOME)}],current_date+60,true,array['paint','pdr','wheels']);
      insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)});`);
    sql(publishAvailability(quote, user, OPEN_WEEK));
    return { user, expert };
  };
  const [one, two] = [technician('waits-one'), technician('waits-two')];
  const guest = (postcode = HOME) => {
    const id = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},gen_random_uuid(),repeat('b',64),
      ${quote(JSON.stringify({ name: 'Waits Guest', email: 'guest@waits.test', phone: '0400000000', suburb: 'Synthetic', postcode, vehicle: 'Synthetic Mazda', service: 'repair', description: 'Synthetic bumper scratch', preferred_window: 'flexible', consent: true }))})`);
    return id;
  };
  const dispatch = id => JSON.parse(last(`select public.care_dispatch_job(${q(id)})`)).status;
  const wait = (id, kind = 'quote') => JSON.parse(sql(`select coalesce((select to_jsonb(w) from public.care_waits w where journey_id=${q(id)} and kind='${kind}'),'null')`));
  const emails = id => sql(`select coalesce(string_agg(kind,',' order by created_at),'') from public.care_journey_notifications where journey_id=${q(id)} and kind in ('request_sent','quote_late','booking_late')`);
  const reminders = () => JSON.parse(last("select coalesce(jsonb_agg(to_jsonb(r)),'[]') from public.care_quote_reminders(50) r"));
  const overdue = id => JSON.parse(last(`select coalesce(jsonb_agg(to_jsonb(o)),'[]') from public.care_overdue_waits(50) o where journey_id=${q(id)}`));
  const chased = (id, kind, at) => last(`select public.care_wait_chased(${q(id)},'${kind}',${quote(at)})`) === 't';
  const matches = (id, column, minutes, from = 'started_at') => sql(`select ${column}=public.care_daytime_add(${from},${minutes}) from public.care_waits where journey_id=${q(id)} and kind='quote'`);

  // An ordinary request: an hour, one email straight away, and later runs change nothing.
  const job = guest();
  assert.equal(dispatch(job), 'short');
  const started = wait(job);
  assert.equal(started.asked_first, false);
  assert.equal(matches(job, 'due_at', 60), 't'); assert.equal(matches(job, 'remind_at', 30), 't');
  assert.equal(emails(job), 'request_sent');
  sql(`update public.care_job_dispatches set status='pending' where request_id=${q(job)}`); dispatch(job);
  assert.deepEqual(wait(job), started, 'a declined job or a new try never moves the time');
  assert.equal(emails(job), 'request_sent');

  // Halfway: everyone who hasn't answered, once.
  assert.deepEqual(reminders(), []);
  sql(`update public.care_waits set remind_at=clock_timestamp()-interval '1 minute' where journey_id=${q(job)}`);
  assert.deepEqual(reminders().map(row => row.email).sort(), ['waits-one@waits.test', 'waits-two@waits.test']);
  assert.deepEqual(reminders(), [], 'never twice');

  // Over its time: staff first, then the customer, once.
  assert.deepEqual(overdue(job), []);
  sql(`update public.care_waits set due_at=clock_timestamp()-interval '1 minute' where journey_id=${q(job)}`);
  const [late] = overdue(job);
  assert.equal(late.kind, 'quote');
  assert.equal(chased(job, 'quote', '2020-01-01T00:00:00Z'), false, 'an answer about an earlier wait');
  assert.equal(chased(job, 'quote', late.started_at), true);
  assert.equal(chased(job, 'quote', late.started_at), false);
  assert.deepEqual(overdue(job), []);
  assert.equal(emails(job), 'request_sent,quote_late');

  // A quote arrived: nothing is late any more.
  const answered = guest(); dispatch(answered);
  sql(`update public.care_waits set due_at=clock_timestamp()-interval '1 minute',remind_at=clock_timestamp()-interval '1 minute' where journey_id=${q(answered)};
    update public.care_journeys set state='quotes_ready' where id=${q(answered)}`);
  assert.deepEqual(overdue(answered), []); assert.deepEqual(reminders(), []);
  assert.equal(chased(answered, 'quote', wait(answered).started_at), false);

  // Nobody can do it: staff hear about it without waiting an hour, but only in the daytime.
  const alone = guest(NOBODY); dispatch(alone);
  sql(`update public.care_waits set started_at=date_trunc('day',clock_timestamp() at time zone 'Australia/Adelaide') at time zone 'Australia/Adelaide'-interval '12 hours',due_at=clock_timestamp()+interval '1 hour' where journey_id=${q(alone)}`);
  assert.equal(overdue(alone).length, 1);
  sql(`update public.care_waits set started_at=clock_timestamp()+interval '1 minute' where journey_id=${q(alone)}`);
  assert.equal(overdue(alone).length, 0);

  // A saved technician has two hours alone, then the time starts again with everyone.
  const saved = guest();
  sql(`update public.care_job_dispatches set asked_first=${q(one.expert)} where request_id=${q(saved)}`);
  assert.equal(dispatch(saved), 'first');
  assert.equal(wait(saved).asked_first, true);
  assert.equal(sql(`select w.due_at=d.asked_first_until and abs(extract(epoch from d.asked_first_until-public.care_daytime_add(w.started_at,120)))<5
    from public.care_waits w join public.care_job_dispatches d on d.request_id=w.journey_id where w.journey_id=${q(saved)}`), 't');
  sql(`update public.care_waits set due_at=clock_timestamp()-interval '1 minute' where journey_id=${q(saved)}`);
  assert.deepEqual(overdue(saved), [], 'the next run asks everyone, so staff aren’t needed yet');
  sql(`update public.care_job_dispatches set asked_first_ended=true,status='pending' where request_id=${q(saved)}`);
  assert.equal(dispatch(saved), 'short');
  assert.equal(wait(saved).asked_first, false); assert.equal(matches(saved, 'due_at', 60), 't');
  assert.equal(emails(saved), 'request_sent', 'told once that it was sent');

  // A chosen quote waits for staff to confirm it.
  sql(`update public.care_journeys set state='booking_requested' where id=${q(answered)}`);
  assert.equal(sql(`select due_at=public.care_daytime_add(started_at,60) from public.care_waits where journey_id=${q(answered)} and kind='booking'`), 't');
  assert.deepEqual(overdue(answered), []);
  sql(`update public.care_waits set due_at=clock_timestamp()-interval '1 minute' where journey_id=${q(answered)} and kind='booking'`);
  assert.equal(overdue(answered)[0].kind, 'booking');
  assert.equal(chased(answered, 'booking', overdue(answered)[0].started_at), true);
  assert.equal(emails(answered), 'request_sent,booking_late');
  assert.ok(two.expert);
}
