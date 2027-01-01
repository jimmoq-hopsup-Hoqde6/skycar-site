import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mobileNumber } from '../../src/domain/technician/phone.mjs';

// 20270226090000_care_technician_phones.sql (D-062): one technician account per mobile number, proven with a code.
export async function verifyTechnicianPhones({ sql, quote, result }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const last = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1) ?? '';
  const reject = (statement, code) => assert.throws(() => sql(service(statement)), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);

  for (const table of ['care_technician_phones', 'care_technician_phone_requests', 'care_phone_codes', 'care_sign_in_passes', 'care_sign_in_devices'])
    assert.equal(sql(`select (select relrowsecurity from pg_class where oid='public.${table}'::regclass)||','||string_agg(has_table_privilege(r,'public.${table}',a)::text,',') from unnest(array['anon','authenticated','service_role']) r,unnest(array['select','insert','update','delete']) a`), `true,${Array(12).fill('false').join()}`, table);
  for (const [fn, server] of [['care_technician_phone_state(uuid)', true], ['care_phone_code_start(uuid,text,text,integer,integer,integer)', true], ['care_phone_code_confirm(uuid,text,text,boolean)', true], ['care_technician_phone_ask(uuid,text)', true],
    ['care_phone_ready(uuid,text,boolean)', true], ['care_phone_queue(uuid)', true], ['care_phone_decide(uuid,uuid,text,text,boolean,text)', true], ['care_sign_in_needed(uuid,uuid,boolean)', true], ['care_sign_in_remembered(uuid,uuid,text,boolean)', true], ['care_sign_in_confirm(uuid,uuid,text,boolean,text)', true], ['care_phone_take(uuid,text,text)', false], ['care_mobile(text)', false], ['care_phone_lock()', false], ['care_phone_person(uuid)', false], ['care_phone_owner_name(uuid)', false]])
    assert.equal(sql(`select string_agg(has_function_privilege(r,'public.${fn}','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`), `false,false,${server}`, fn);

  // The page and the database read every way of writing a number the same.
  for (const number of ['0471 000 001', '+61 471 000 001', '61471000001', '0061 471 000 001', '+61 (0)471 000 001', '471000001', '08 8123 4567', '+64 21 123 456', '0471 000 00', '', 'call me'])
    assert.equal(sql(`select coalesce(public.care_mobile(${quote(number)}),'')`), mobileNumber(number) ?? '', number);

  const person = role => { const id = randomUUID(); sql(`insert into auth.users(id,email,email_confirmed_at) values(${q(id)},${quote(`${id}@example.test`)},now());delete from public.user_roles where user_id=${q(id)};insert into public.user_roles(user_id,role) values(${q(id)},${quote(role)})`); return id; };
  const admin = person('admin');
  const hash = code => createHash('sha256').update(code).digest('hex');
  const later = user => sql(`update public.care_phone_codes set sent_at=sent_at-interval '2 minutes' where user_id=${q(user)}`);
  const start = (user, phone, code = '123456', limits = '5,5,1000') => `select public.care_phone_code_start(${q(user)},${quote(phone)},${quote(hash(code))},${limits})`;
  const confirmSql = (user, phone, code = '123456', practice = false) => `select public.care_phone_code_confirm(${q(user)},${quote(phone)},${quote(hash(code))},${practice})`;
  const confirm = (...args) => last(confirmSql(...args));
  const prove = (user, phone, practice = false) => { last(start(user, phone)); const answer = confirm(user, phone, '123456', practice); later(user); return answer; };
  const state = user => JSON.parse(last(`select public.care_technician_phone_state(${q(user)})`));
  const ready = (user, phone, practice = false) => last(`select public.care_phone_ready(${q(user)},${quote(phone)},${practice})`);
  const queue = () => JSON.parse(last(`select public.care_phone_queue(${q(admin)})`)), asked = user => queue().requests.find(item => item.user_id === user);
  const decide = (user, phone, decision, move = false, note = null, by = admin) => `select public.care_phone_decide(${q(by)},${q(user)},${quote(phone)},${quote(decision)},${move},${note ? quote(note) : 'null'})`;
  const apply = (user, phone, name = 'Phone Studio', abn = '53004085616') => { sql(`insert into public.care_technician_photos(id,user_id) select gen_random_uuid(),${q(user)} where not exists(select 1 from public.care_technician_photos where user_id=${q(user)})`);
    last(`select public.care_submit_technician_application(${q(user)},${quote(JSON.stringify({ contact_name: 'Sam Example', phone, abn, business_name: name, description: 'Synthetic mobile repairs', services: ['repair'], postcodes: ['5179'], insurer: 'Example Insurance', insurance_policy_number: 'PL-9', insurance_valid_until: '2099-12-31' }))}::jsonb)`); };
  const approve = user => `select public.care_decide_technician_application(${q(admin)},(select id from public.care_technician_applications where user_id=${q(user)}),(select revision from public.care_technician_applications where user_id=${q(user)}),'approved',null)`;

  // ---- The code: one a minute, five a day, the newest only, five tries, ten minutes, once. ----
  const sam = person('customer');
  reject(start(admin, '0471000001'), 'FORBIDDEN'); reject(start(sam, '08 8123 4567'), 'VALIDATION_FAILED');
  assert.equal(confirm(sam, '0471000001'), 'expired', 'no code yet');
  last(start(sam, '0471 000 001')); reject(start(sam, '0471000001'), 'TOO_SOON');
  assert.equal(confirm(sam, '0471000002'), 'expired', 'another number than the code was sent to');
  for (let n = 0; n < 4; n++) assert.equal(confirm(sam, '0471000001', '000000'), 'wrong');
  assert.equal(confirm(sam, '0471000001', '000000'), 'expired'); assert.equal(confirm(sam, '0471000001'), 'expired', 'the right code is too late after five wrong ones');
  later(sam); last(start(sam, '0471000001')); sql(`update public.care_phone_codes set sent_at=now()-interval '11 minutes' where user_id=${q(sam)}`); assert.equal(confirm(sam, '0471000001'), 'expired', 'ten minutes');
  assert.equal(ready(sam, '0471000001'), 'f');
  last(start(sam, '0471000001')); assert.equal(confirm(sam, '+61 471 000 001'), 'checked'); assert.equal(confirm(sam, '0471000001'), 'expired', 'once'); later(sam);
  assert.deepEqual(state(sam), { technician: false, number: '+61471000001', how: 'code', request: null }); assert.equal(ready(sam, '0471 000 001'), 't'); assert.equal(ready(sam, '0471 000 002'), 'f');
  reject(start(sam, '0471000001', '123456', '3,9,1000'), 'TOO_MANY'); reject(start(person('customer'), '0471000001', '123456', '5,3,1000'), 'TOO_MANY'); reject(start(person('customer'), '0471000009', '123456', '5,5,1'), 'TOO_MANY');

  // ---- Applying with someone else's number: nothing is said, staff see it, and it can't be approved. ----
  apply(sam, '0471 000 001'); last(approve(sam));
  assert.equal(state(sam).how, 'code'); assert.equal(asked(sam), undefined);
  const copy = person('customer'); apply(copy, '+61 471 000 001', 'Second Studio');
  assert.equal(state(copy).request, null, 'the applicant isn’t told'); assert.equal(asked(copy).used_by, 'Phone Studio'); assert.equal(asked(copy).proven, false);
  const sameAbn = queue().same_abn[sql(`select id from public.care_technician_applications where user_id=${q(copy)}`)]; assert.ok(sameAbn.includes('Phone Studio'));
  reject(approve(copy), 'PHONE_IN_USE');
  apply(copy, '0471 000 002', 'Second Studio'); assert.equal(asked(copy), undefined, 'another number clears it'); last(approve(copy)); assert.deepEqual(state(copy), { technician: true, number: '+61471000002', how: null, request: null });
  assert.ok(queue().unchecked.some(item => item.phone === '+61471000002'));
  // An old application with a landline can't be approved.
  const landline = person('customer'); apply(landline, '08 8123 4567', 'Landline Studio'); reject(approve(landline), 'PHONE_NOT_MOBILE');

  // ---- Two people take the same free number at once: one gets it. ----
  const [left, right] = [person('customer'), person('customer')]; last(start(left, '0471000003')); last(start(right, '0471000003'));
  const both = await Promise.all([left, right].map(user => result(service(confirmSql(user, '0471000003'))))); assert.deepEqual(both.map(item => item.value.trim().split('\n').at(-1)).sort(), ['checked', 'taken']); assert.equal(sql(`select count(*) from public.care_technician_phones where phone='+61471000003'`), '1');

  // ---- Changing it. The right code for a number that is taken goes to staff, who can move it. ----
  assert.equal(prove(copy, '0471000004'), 'checked'); assert.equal(state(copy).number, '+61471000004');
  assert.equal(sql(`select phone from public.care_technician_applications where user_id=${q(copy)}`), '+61471000004');
  assert.equal(sql(`select count(*) from public.care_technician_phones where phone='+61471000002'`), '0', 'the old number is free again');
  assert.equal(prove(copy, '0471000001'), 'taken'); assert.deepEqual(state(copy).request, { phone: '+61471000001', status: 'pending', note: null, proven: true }); assert.equal(state(copy).number, '+61471000004');
  reject(`select public.care_phone_queue(${q(sam)})`, 'FORBIDDEN'); reject(decide(copy, '+61471000001', 'approved', true, null, sam), 'FORBIDDEN');
  reject(decide(copy, '+61471000001', 'approved'), 'PHONE_IN_USE'); reject(decide(copy, '+61471000001', 'declined', false, 'short'), 'VALIDATION_FAILED'); reject(decide(copy, '+61471000009', 'approved'), 'PHONE_CHANGED');
  last(decide(copy, '+61471000001', 'declined', false, 'We couldn’t reach you on it.')); assert.equal(state(copy).request.note, 'We couldn’t reach you on it.');
  assert.equal(prove(copy, '0471000001'), 'taken'); last(decide(copy, '+61471000001', 'approved', true));
  assert.deepEqual([state(copy).number, state(copy).how, state(sam).number], ['+61471000001', 'code', null]);

  // ---- While codes are off, a technician's new number waits for staff, the same for every number. ----
  const ask = (user, phone) => last(`select public.care_technician_phone_ask(${q(user)},${quote(phone)})`);
  ask(sam, '0471 000 001'); const used = state(sam); ask(sam, '0471 000 005'); const free = state(sam);
  assert.deepEqual({ ...used.request, phone: '' }, { ...free.request, phone: '' }); last(decide(sam, '+61471000005', 'approved')); assert.deepEqual([state(sam).number, state(sam).how], ['+61471000005', 'staff']);
  reject(`select public.care_technician_phone_ask(${q(landline)},'0471000006')`, 'FORBIDDEN');

  // ---- Signing in: a technician with a number needs the code too, once on each phone. ----
  const needed = (user, session, practice = false) => last(`select public.care_sign_in_needed(${q(user)},${q(session)},${practice})`);
  const signIn = (user, session, device = null, code = '123456', practice = false) => last(`select public.care_sign_in_confirm(${q(user)},${q(session)},${quote(hash(code))},${practice},${device ? quote(hash(device)) : 'null'})`);
  const known = (user, session, device, practice = false) => last(`select public.care_sign_in_remembered(${q(user)},${q(session)},${quote(hash(device))},${practice})`);
  const [one, two, three] = [randomUUID(), randomUUID(), randomUUID()], number = state(copy).number;
  assert.equal(needed(copy, one), 't'); assert.equal(needed(admin, one), 'f'); assert.equal(needed(left, one), 'f', 'an applicant isn’t asked'); assert.equal(last(`select public.care_sign_in_needed(${q(copy)},null,false)`), 't');
  last(start(copy, '0471000077')); assert.equal(signIn(copy, one), 'expired', 'a code sent to another number never signs in'); later(copy);
  sql(`delete from public.care_phone_codes where user_id=${q(copy)}`);
  last(start(copy, number)); assert.equal(signIn(copy, one, 'phone', '000000'), 'wrong'); assert.equal(needed(copy, one), 't'); assert.equal(signIn(copy, one, 'phone'), 'checked'); later(copy);
  assert.deepEqual([needed(copy, one), needed(copy, two), needed(sam, one)], ['f', 't', 't'], 'only this sign-in, only this person');
  assert.equal(known(copy, two, 'other phone'), 'f'); assert.equal(known(sam, two, 'phone'), 'f', 'someone else on the same phone'); assert.equal(known(copy, two, 'phone'), 't'); assert.equal(needed(copy, two), 'f');
  sql(`update public.care_sign_in_devices set created_at=now()-interval '181 days' where user_id=${q(copy)};update public.care_sign_in_passes set created_at=now()-interval '181 days' where session_id=${q(two)}`);
  assert.equal(known(copy, three, 'phone'), 'f'); assert.equal(needed(copy, two), 't');
  last(start(copy, number)); signIn(copy, two, 'phone', '123456', true); later(copy); assert.deepEqual([needed(copy, two, true), needed(copy, two), known(copy, three, 'phone')], ['f', 't', 'f'], 'practice doesn’t count for real');
  // A lost phone: the new number goes to staff, and their yes ends every sign-in on the old one.
  ask(copy, '0471 000 011'); assert.equal(state(copy).request.status, 'pending'); assert.equal(needed(copy, one), 'f');
  last(decide(copy, '+61471000011', 'approved')); assert.equal(needed(copy, one), 't'); assert.equal(sql(`select count(*) from public.care_sign_in_devices where user_id=${q(copy)}`), '0'); assert.equal(state(copy).number, '+61471000011');

  // ---- Practice codes count only in practice. ----
  const trainee = person('customer'); assert.equal(prove(trainee, '0471000007', true), 'checked'); assert.deepEqual([ready(trainee, '0471000007', true), ready(trainee, '0471000007')], ['t', 'f']);

  // ---- The description is still saved at once, but never the number. ----
  const save = phone => `select public.care_technician_details_save(${q(sam)},'Careful paint repairs.',${phone ? quote(phone) : 'null'})`;
  last(save(null)); last(save('+61471000005')); reject(save('0471000008'), 'PHONE_NEEDS_CHECK');

  // ---- Deleting the account frees the number. ----
  last(`select public.care_technician_close_account(${q(sam)})`); assert.equal(sql(`select count(*) from public.care_technician_phones where user_id=${q(sam)}`), '0'); reject(`select public.care_technician_phone_state(${q(sam)})`, 'FORBIDDEN');
  assert.equal(prove(person('customer'), '0471000005'), 'checked');
}
