import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// 20270103090000_business_accounts.sql. Disposable database only.
export async function verifyBusinessAccounts({ sql, auth, quote, result, garageCreate, carePayload }) {
  sql('alter table auth.users add column if not exists email text; alter table auth.users add column if not exists email_confirmed_at timestamptz;');
  const service = statement => `begin; set local role service_role; ${statement}; commit;`;
  const json = statement => JSON.parse(sql(service(statement)).split('\n')[0]);
  const fails = (statement, code) => assert.throws(() => sql(statement), error => `${error.message}${error.stderr}`.includes(code), code);
  const user = (confirmed = true) => { const id = randomUUID(); sql(`insert into auth.users(id,email,email_confirmed_at) values(${quote(id)},${quote(`${id}@example.test`)},${confirmed ? 'now()' : 'null'})`); return id; };
  const payload = { kind: 'dealer', business_name: 'Example Motors', abn: '51824753556', contact_name: 'Sam Example', phone: '0400 000 000' };
  const submit = (actor, changes = {}) => `select public.business_submit_account(${quote(actor)}::uuid,${quote(JSON.stringify({ ...payload, ...changes }))}::jsonb)`;
  const list = actor => `select public.business_list_accounts(${quote(actor)}::uuid)`;
  const decide = (actor, id, revision, decision, note = null) => `select public.business_decide_account(${quote(actor)}::uuid,${quote(id)}::uuid,${revision},${quote(decision)},${note === null ? 'null' : quote(note)})`;
  const businessId = id => sql(`select id from public.business_accounts where user_id=${quote(id)}::uuid`);
  const roles = id => sql(`select string_agg(role::text,',' order by role) from public.user_roles where user_id=${quote(id)}::uuid`);

  const admin = user(), dealer = user(), stranger = user(), technician = user();
  sql(`insert into public.user_roles(user_id,role) values(${quote(admin)},'admin'); update public.user_roles set role='technician' where user_id=${quote(technician)}`);

  // Browsers can neither read nor write any of it, even their own row.
  fails(auth(dealer, 'select * from public.business_accounts'), 'permission denied');
  fails(auth(dealer, submit(dealer)), 'permission denied');
  fails(auth(admin, list(admin)), 'permission denied');
  fails(auth(admin, decide(admin, randomUUID(), 1, 'approved')), 'permission denied');
  fails(service(`insert into public.business_accounts(user_id) values(${quote(dealer)})`), 'permission denied');

  fails(service(submit(user(false))), 'FORBIDDEN');
  fails(service(submit(technician)), 'FORBIDDEN');
  for (const bad of [{ kind: 'bank' }, { abn: '1' }, { phone: 'call me' }, { business_name: ' ' }, { contact_name: null }, { status: 'approved' }]) fails(service(submit(dealer, bad)), 'VALIDATION_FAILED');

  assert.deepEqual(json(submit(dealer)), { status: 'pending', revision: 1 });
  assert.deepEqual(json(submit(dealer, { business_name: 'Corrected Motors' })), { status: 'pending', revision: 2 });
  const id = businessId(dealer);

  // Only staff list or decide, and only on the version they read.
  fails(service(list(stranger)), 'FORBIDDEN');
  fails(service(decide(dealer, id, 2, 'approved')), 'FORBIDDEN');
  fails(service(decide(admin, id, 1, 'approved')), 'ACCOUNT_CHANGED');
  fails(service(decide(admin, id, 2, 'declined', 'no')), 'VALIDATION_FAILED');
  assert.equal(json(decide(admin, id, 2, 'declined', 'This ABN is cancelled.')).status, 'declined');
  fails(service(decide(admin, id, 2, 'approved')), 'ACCOUNT_CHANGED');
  assert.equal(json(submit(dealer)).revision, 3);

  // Several cars, one account: each can have its own job, and staff see how many cars there are.
  const cars = ['Hilux', 'Ranger', 'Corolla'].map(model => garageCreate(dealer, randomUUID(), model));
  for (const car of cars.slice(0, 2)) sql(auth(dealer, `select public.care_submit_request(${quote(randomUUID())}::uuid,${quote(carePayload(car.id))}::jsonb)`));
  const jobs = JSON.parse(sql(auth(dealer, 'select public.care_list_requests()')).split('\n')[0]).items;
  assert.deepEqual(jobs.map(job => job.vehicle_id).sort(), cars.slice(0, 2).map(car => car.id).sort());
  const listed = json(list(admin)).find(item => item.id === id);
  assert.equal(listed.cars, 3); assert.equal(listed.email, `${dealer}@example.test`); assert.ok(!('user_id' in listed));

  // Two staff pressing Approve together approve once, and approval changes no role.
  const both = await Promise.all([1, 2].map(() => result(service(decide(admin, id, 3, 'approved')))));
  assert.deepEqual(both.map(item => JSON.parse(item.value.split('\n')[0]).replayed).sort(), [false, true]);
  assert.equal(roles(dealer), 'customer');
  assert.equal(sql(`select count(*) from public.audit_events where action='business.account_approved' and resource_id=${quote(id)}`), '1');
  fails(service(submit(dealer)), 'ALREADY_APPROVED');
  fails(service(decide(admin, id, 3, 'declined', 'Changed our minds.')), 'ACCOUNT_CHANGED');

  // An account that became a technician while waiting can only be declined.
  const moved = user(); json(submit(moved));
  sql(`update public.user_roles set role='technician' where user_id=${quote(moved)}`);
  fails(service(decide(admin, businessId(moved), 1, 'approved')), 'NOT_CUSTOMER');
  assert.equal(json(decide(admin, businessId(moved), 1, 'declined', 'Now a technician account.')).status, 'declined');
}
