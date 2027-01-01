import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// 20261224090000_care_technician_applications.sql. Disposable database only.
export async function verifyTechnicianApplications({ sql, auth, quote, result, garageCreate, carePayload }) {
  sql('alter table auth.users add column if not exists email text; alter table auth.users add column if not exists email_confirmed_at timestamptz;');
  const service = statement => `begin; set local role service_role; ${statement}; commit;`;
  const json = statement => JSON.parse(sql(service(statement)).split('\n')[0]);
  const fails = (statement, code) => assert.throws(() => sql(statement), error => `${error.message}${error.stderr}`.includes(code), code);
  const user = (confirmed = true) => { const id = randomUUID(); sql(`insert into auth.users(id,email,email_confirmed_at) values(${quote(id)},${quote(`${id}@example.test`)},${confirmed ? 'now()' : 'null'})`); return id; };
  const payload = { contact_name: 'Sam Example', phone: '0400 000 000', abn: '51824753556', business_name: 'Application Repairs', description: 'Synthetic mobile repairs', services: ['repair'], postcodes: ['5006', '5000'], insurer: 'Example Insurance', insurance_policy_number: 'PL-1', insurance_valid_until: '2099-12-31' };
  const submit = (actor, changes = {}) => `select public.care_submit_technician_application(${quote(actor)}::uuid,${quote(JSON.stringify({ ...payload, ...changes }))}::jsonb)`;
  const decide = (actor, id, revision, decision, note = null) => `select public.care_decide_technician_application(${quote(actor)}::uuid,${quote(id)}::uuid,${revision},${quote(decision)},${note === null ? 'null' : quote(note)})`;
  const roles = id => sql(`select string_agg(role::text,',' order by role) from public.user_roles where user_id=${quote(id)}::uuid`);
  const applicationId = id => sql(`select id from public.care_technician_applications where user_id=${quote(id)}::uuid`);

  const photo = actor => { const id = randomUUID(); json(`select public.care_technician_photo_save(${quote(actor)}::uuid,${quote(id)}::uuid)`); return id; };

  const admin = user(), applicant = user(), stranger = user();
  sql(`insert into public.user_roles(user_id,role) values(${quote(admin)},'admin')`);

  // Browsers can neither read nor write any of it, even their own row.
  fails(auth(applicant, 'select * from public.care_technician_applications'), 'permission denied');
  fails(auth(applicant, submit(applicant)), 'permission denied');
  fails(auth(admin, `select public.care_list_technician_applications(${quote(admin)}::uuid)`), 'permission denied');
  fails(service(`insert into public.care_technician_applications(user_id) values(${quote(applicant)})`), 'permission denied');

  fails(service(submit(user(false))), 'FORBIDDEN');
  fails(service(submit(admin)), 'FORBIDDEN');
  fails(service(submit(applicant)), 'PHOTO_REQUIRED');
  photo(applicant);
  for (const bad of [{ services: [] }, { services: ['towing'] }, { services: [null] }, { postcodes: ['50'] }, { postcodes: [null] }, { postcodes: [] }, { insurance_valid_until: '2099-02-30' }, { abn: '1' }, { role: 'admin' }, { contact_name: null }]) {
    fails(service(submit(applicant, bad)), 'VALIDATION_FAILED');
  }
  fails(service(submit(applicant, { insurance_valid_until: '2020-01-01' })), 'INSURANCE_EXPIRED');

  assert.deepEqual(json(submit(applicant)), { status: 'pending', revision: 1 });
  assert.equal(roles(applicant), 'customer', 'applying grants nothing');
  assert.deepEqual(json(submit(applicant, { business_name: 'Corrected Repairs' })), { status: 'pending', revision: 2 });
  const id = applicationId(applicant);

  // Only staff list or decide, and only on the version they read.
  fails(service(`select public.care_list_technician_applications(${quote(stranger)}::uuid)`), 'FORBIDDEN');
  fails(service(decide(applicant, id, 2, 'approved')), 'FORBIDDEN');
  const [listed] = json(`select public.care_list_technician_applications(${quote(admin)}::uuid)`);
  assert.equal(listed.id, id); assert.equal(listed.email, `${applicant}@example.test`); assert.ok(!('user_id' in listed));
  fails(service(decide(admin, id, 1, 'approved')), 'APPLICATION_CHANGED');
  fails(service(decide(admin, id, 2, 'declined', 'no')), 'VALIDATION_FAILED');
  assert.equal(json(decide(admin, id, 2, 'declined', 'Please send current insurance.')).status, 'declined');
  fails(service(decide(admin, id, 2, 'approved')), 'APPLICATION_CHANGED');
  assert.equal(roles(applicant), 'customer');
  assert.equal(json(submit(applicant)).revision, 3);

  // The second way to apply (20270129090000): same checks, no business name. Applying again as a business drops the kind.
  const contractor = user();
  const kind = id => sql(`select applicant_kind from public.care_technician_applications where user_id=${quote(id)}::uuid`);
  const contract = (actor, changes = {}) => submit(actor, { business_name: 'Sam E.', phone: '0400 000 057', ...changes }).replace('care_submit_technician_application', 'care_submit_contractor_application');
  assert.equal(kind(applicant), 'business');
  fails(auth(contractor, contract(contractor)), 'permission denied');
  fails(service(contract(user(false))), 'FORBIDDEN');
  fails(service(contract(contractor, { insurance_valid_until: '2020-01-01' })), 'INSURANCE_EXPIRED');
  fails(service(contract(contractor)), 'PHOTO_REQUIRED');
  photo(contractor);
  assert.equal(json(contract(contractor)).revision, 1); assert.equal(kind(contractor), 'contractor');
  json(submit(contractor)); assert.equal(kind(contractor), 'business');
  json(contract(contractor)); assert.equal(kind(contractor), 'contractor');
  assert.equal(json(`select public.care_list_technician_applications(${quote(admin)}::uuid)`).find(item => item.id === applicationId(contractor)).applicant_kind, 'contractor');
  json(decide(admin, applicationId(contractor), 3, 'approved'));
  assert.equal(kind(contractor), 'contractor', 'approval keeps the kind'); assert.equal(roles(contractor), 'technician');
  assert.equal(sql(`select e.business_name from public.care_experts e join public.care_technician_accounts a on a.expert_id=e.id where a.user_id=${quote(contractor)}::uuid`), 'Sam E.');

  // Two staff pressing Approve together create one technician.
  // A photo changed after staff opened the application sends them back to look again.
  const face = photo(applicant);
  fails(service(decide(admin, id, 3, 'approved')), 'APPLICATION_CHANGED');
  assert.equal(json(`select public.care_list_technician_applications(${quote(admin)}::uuid)`).find(item => item.id === id).photo_id, face);
  const both = await Promise.all([1, 2].map(() => result(service(decide(admin, id, 4, 'approved')))));
  assert.equal(json(`select public.care_technician_photo_state(${quote(applicant)}::uuid)`).live, face, 'approving the application approves its photo');
  assert.deepEqual(both.map(item => JSON.parse(item.value.split('\n')[0]).replayed).sort(), [false, true]);
  assert.equal(roles(applicant), 'technician');
  assert.equal(sql(`select count(*) from public.care_technician_accounts a join public.care_technician_applications p on p.expert_id=a.expert_id and p.user_id=a.user_id where p.id=${quote(id)}::uuid`), '1');
  assert.equal(sql("select count(*) from public.care_experts where business_name='Application Repairs'"), '1');
  assert.deepEqual(json(`select public.care_technician_read(${quote(applicant)}::uuid,null)`).profile.postcodes, ['5000', '5006'], 'the approved technician can open their inbox');
  fails(service(submit(applicant)), 'ALREADY_APPROVED');
  fails(service(decide(admin, id, 4, 'declined', 'Changed our minds.')), 'APPLICATION_CHANGED');

  // Customer bookings and technician work never share an account, including bookings made after applying.
  const booker = user();
  photo(booker);
  json(submit(booker));
  const vehicle = garageCreate(booker, randomUUID(), 'Applicant');
  sql(auth(booker, `select public.care_submit_request(${quote(randomUUID())}::uuid,${quote(carePayload(vehicle.id))}::jsonb)`));
  fails(service(submit(booker)), 'ACCOUNT_HAS_BOOKINGS');
  fails(service(decide(admin, applicationId(booker), 1, 'approved')), 'ACCOUNT_HAS_BOOKINGS');
  assert.equal(roles(booker), 'customer', 'a refused approval changes nothing');

  // Insurance can run out while an application waits.
  const late = user();
  photo(late);
  json(submit(late));
  sql(`update public.care_technician_applications set insurance_valid_until='2020-01-01' where user_id=${quote(late)}::uuid`);
  fails(service(decide(admin, applicationId(late), 1, 'approved')), 'INSURANCE_EXPIRED');
  sql(`delete from public.care_technician_applications where user_id in (${quote(booker)},${quote(late)})`);
}
