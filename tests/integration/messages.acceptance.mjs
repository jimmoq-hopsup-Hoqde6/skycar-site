import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Chat on a confirmed booking: who may read and write, when it is open, and who is emailed.
export function verifyMessages({ sql, quote }) {
  const [tech, otherTech, admin, expert, otherExpert] = Array.from({ length: 5 }, randomUUID);
  const guest = JSON.stringify({ name: 'Chat Owner', phone: '0400000000', email: 'owner@chat.test', postcode: '5000', suburb: 'Adelaide', vehicle: 'Synthetic Corolla', service: 'repair', description: 'A synthetic scratch' });
  for (const table of ['care_messages', 'care_message_readers']) {
    assert.equal(sql(`select relrowsecurity from pg_class where oid='public.${table}'::regclass`), 't');
    for (const role of ['anon', 'authenticated']) assert.equal(sql(`select has_table_privilege('${role}','public.${table}','select,insert,update,delete')`), 'f');
    assert.equal(sql(`select has_table_privilege('service_role','public.${table}','insert,update,delete')`), 'f');
  }
  assert.equal(sql(`select count(*) from pg_proc p, unnest(array['anon','authenticated']) r where p.pronamespace='public'::regnamespace and p.proname like 'care\\_message%' and has_function_privilege(r,p.oid,'execute')`), '0');

  sql(`insert into auth.users(id,email) values(${quote(tech)},'tech@chat.test'),(${quote(otherTech)},'other@chat.test'),(${quote(admin)},'admin@chat.test');
    insert into public.user_roles(user_id,role) values(${quote(tech)},'technician'),(${quote(otherTech)},'technician'),(${quote(admin)},'admin') on conflict do nothing;
    insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until)
      select e,'Chat studio','Synthetic repairer',array['repair'],array['5000'],'2030-12-31' from unnest(array[${quote(expert)},${quote(otherExpert)}]::uuid[]) e;
    insert into public.care_technician_accounts(user_id,expert_id) values(${quote(tech)},${quote(expert)}),(${quote(otherTech)},${quote(otherExpert)});`);
  const job = (state = 'scheduled') => {
    const id = randomUUID(), key = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${quote(id)},${quote(key)},repeat('e',64),${quote(guest)});
      insert into public.care_journeys(id,guest_request_id,state,customer_details,expert_id,starts_at,ends_at)
        values(${quote(id)},${quote(id)},${quote(state)},'{}',${quote(expert)},clock_timestamp()+interval '40 days',clock_timestamp()+interval '40 days 2 hours');`);
    return { id, key };
  };
  const as = statement => sql(`begin; set local role service_role; ${statement}; commit;`);
  const who = (role, booking, actor = tech) => role === 'customer' ? `'customer',null,${quote(booking.key)},${quote(booking.id)}` : `'${role}',${quote(actor)},null,${quote(booking.id)}`;
  const send = (role, booking, body, key = randomUUID(), actor) => Number(as(`select public.care_message_send(${who(role, booking, actor)},${quote(key)},${quote(body)})`));
  const list = (role, booking, actor) => JSON.parse(as(`select public.care_message_list(${who(role, booking, actor)})`));
  const read = (role, booking, upTo) => as(`select public.care_message_read(${who(role, booking)},${upTo})`);
  const unread = (role, booking) => as(`select public.care_message_unread('${role}',array[${quote(booking.id)}]::uuid[])`) === `{${booking.id}}`;
  const claim = booking => as(`select coalesce(string_agg(concat_ws(':',reader,email,first_id,last_id),',' order by reader),'') from public.care_message_emails_claim(10,${quote(booking.id)})`);
  const finish = (booking, reader, last, outcome) => as(`select public.care_message_email_finish(${quote(booking.id)},${quote(expert)},'${reader}',${last},'${outcome}')`);
  const later = booking => sql(`update public.care_message_readers set active_at=active_at-interval '5 minutes', email_after=null where journey_id=${quote(booking.id)}`);
  const reject = (action, code) => assert.throws(action, error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);

  // Only the customer, the technician on the booking and (reading) staff.
  const first = job();
  assert.deepEqual(list('customer', first), { open: true, unread: 0, messages: [] });
  for (const action of [
    () => list('technician', first, otherTech), () => send('technician', first, 'Hello', randomUUID(), otherTech), () => list('staff', first, tech),
    () => list('customer', { ...first, key: randomUUID() }), () => as(`select public.care_message_list('customer',${quote(tech)},null,${quote(first.id)})`),
  ]) reject(action, 'NOT_FOUND');
  reject(() => send('staff', first, 'Hello', randomUUID(), admin), 'VALIDATION_FAILED');
  for (const body of ['', ' spaced ', 'x'.repeat(1001)]) reject(() => send('customer', first, body), 'VALIDATION_FAILED');

  // A repeated send is saved once.
  const key = randomUUID(), one = send('customer', first, 'Is the driveway ok?', key);
  assert.equal(send('customer', first, 'Is the driveway ok?', key), one);
  reject(() => send('customer', first, 'Something else', key), 'IDEMPOTENCY_CONFLICT');
  assert.equal(list('technician', first).unread, 1);
  assert.equal(list('customer', first).unread, 0);
  assert.equal(list('staff', first, admin).messages[0].body, 'Is the driveway ok?');
  assert.ok(unread('technician', first) && !unread('customer', first));

  // One email for each run of unread messages, and none to someone in the conversation.
  assert.equal(claim(first), `technician:tech@chat.test:${one}:${one}`);
  assert.equal(claim(first), '', 'being sent');
  finish(first, 'technician', one, 'retry'); assert.equal(claim(first), '', 'waits before trying again');
  later(first); assert.equal(claim(first), `technician:tech@chat.test:${one}:${one}`);
  finish(first, 'technician', one, 'sent');
  const two = send('customer', first, 'Or the garage?'); later(first);
  assert.equal(claim(first), '', 'already told');
  read('technician', first, two); assert.equal(list('technician', first).unread, 0); assert.ok(!unread('technician', first));
  const three = send('customer', first, 'Thanks');
  assert.equal(claim(first), '', 'the technician was reading a moment ago');
  later(first); assert.equal(claim(first), `technician:tech@chat.test:${three}:${three}`); finish(first, 'technician', three, 'sent');
  send('technician', first, 'The garage is best'); later(first);
  assert.match(claim(first), /^customer:owner@chat\.test:/);
  sql(`update public.care_messages set created_at=created_at-interval '2 days' where journey_id=${quote(first.id)}; delete from public.care_message_readers where journey_id=${quote(first.id)}`);
  assert.equal(claim(first), '', 'no backlog when emails are switched on');

  // Reading ahead can't hide a message that comes later.
  read('technician', first, 999999999); send('customer', first, 'One more'); assert.equal(list('technician', first).unread, 1);

  // Open from the confirmed booking until the guarantee is over.
  for (const state of ['review', 'quotes_ready', 'booking_requested', 'cancellation_requested', 'cancelled']) reject(() => send('customer', job(state), 'Hello'), 'INVALID_TRANSITION');
  send('customer', job('in_progress'), 'How is it going?');

  // Too many at once.
  const busy = job();
  sql(`insert into public.care_messages(id,journey_id,expert_id,sender,message_key,body) select n,${quote(busy.id)},${quote(expert)},'customer',gen_random_uuid(),'Hi' from generate_series(1,30) n`);
  reject(() => send('customer', busy, 'Hello'), 'MESSAGE_LIMIT');
  send('technician', busy, 'Hello');

  // A technician who takes over starts a new conversation. The earlier one stays private.
  sql(`update public.care_journeys set expert_id=${quote(otherExpert)} where id=${quote(first.id)}`);
  assert.deepEqual(list('technician', first, otherTech).messages, []);
  reject(() => list('technician', first), 'NOT_FOUND');
  sql(`update public.care_technician_accounts set active=false where user_id=${quote(tech)}`);
  reject(() => list('technician', busy), 'NOT_FOUND');
}
