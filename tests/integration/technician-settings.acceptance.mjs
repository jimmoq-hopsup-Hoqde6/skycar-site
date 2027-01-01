import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readSettings } from '../../src/domain/technician/settings.mjs';
import { OPEN_WEEK, publishAvailability } from './availability-fixture.mjs';

// 20270225090000_care_technician_settings.sql (D-061): no new jobs for a while, own details, and deleting the account.
export async function verifyTechnicianSettings({ sql, quote, result }) {
  const q = value => `${quote(value)}::uuid`, json = value => `${quote(JSON.stringify(value))}::jsonb`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const last = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1) ?? '';
  const reject = (statement, code) => assert.throws(() => sql(service(statement)), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  sql("update public.care_job_dispatches set status='closed'");

  // ---- Only the trusted server, and the inner helpers not even by it. ----
  for (const table of ['care_hidden_technicians', 'care_technician_changes', 'care_closed_technicians'])
    assert.equal(sql(`select (select relrowsecurity from pg_class where oid='public.${table}'::regclass)||','||string_agg(has_table_privilege(r,'public.${table}',a)::text,',') from unnest(array['anon','authenticated','service_role']) r,unnest(array['select','insert','update','delete']) a`), `true,${Array(12).fill('false').join()}`, table);
  for (const [fn, server] of [['care_expert_is_hidden(uuid)', true], ['care_technician_settings(uuid)', true], ['care_technician_visibility(uuid,boolean)', true], ['care_technician_details_save(uuid,text,text)', true],
    ['care_technician_change_send(uuid,jsonb)', true], ['care_technician_change_queue(uuid)', true], ['care_technician_change_decide(uuid,uuid,text,text)', true], ['care_technician_close_account(uuid)', true],
    ['care_closed_technicians_due(uuid,integer)', true], ['care_closed_technician_done(uuid)', true], ['care_settings_expert(uuid)', false], ['care_technician_open_items(uuid)', false], ['care_technician_checked_details(uuid)', false]])
    assert.equal(sql(`select string_agg(has_function_privilege(r,'public.${fn}','execute')::text,',' order by r) from unnest(array['anon','authenticated','service_role']) r`), `false,false,${server}`, fn);

  const POSTCODE = '5178';
  const person = role => { const id = randomUUID(); sql(`insert into auth.users(id) values(${q(id)});delete from public.user_roles where user_id=${q(id)};insert into public.user_roles(user_id,role) values(${q(id)},${quote(role)})`); return id; };
  const technician = (name, applied = true) => {
    const user = person('technician'), expert = randomUUID();
    sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until,job_types) values(${q(expert)},${quote(name)},'Synthetic settings technician',array['repair'],array['${POSTCODE}'],current_date+60,array['paint','pdr','wheels']);
      insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)});
      ${applied ? `insert into public.care_technician_applications(user_id,status,contact_name,phone,abn,business_name,description,services,postcodes,insurer,insurance_policy_number,insurance_valid_until,decided_at,expert_id)
        values(${q(user)},'approved','Sam Example','0400 000 000','51824753556',${quote(name)},'Synthetic application',array['repair'],array['${POSTCODE}'],'Example Insurance','PL-1',current_date+60,now(),${q(expert)})` : ''}`);
    sql(publishAvailability(quote, user, OPEN_WEEK));
    return { user, expert };
  };
  const call = statement => readSettings({ ...JSON.parse(last(statement)), email: null });
  const view = tech => call(`select public.care_technician_settings(${q(tech.user)})`);
  const hide = (tech, on) => call(`select public.care_technician_visibility(${q(tech.user)},${on})`);
  const job = () => { const id = randomUUID(); sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},gen_random_uuid(),repeat('f',64),
    ${quote(JSON.stringify({ name: 'Settings Guest', email: 'settings@example.com', phone: '0400000000', suburb: 'Synthetic', postcode: POSTCODE, vehicle: 'Synthetic Mazda', service: 'repair', description: 'Synthetic bumper scratch', preferred_window: 'flexible', consent: true }))})`);
    sql(`insert into public.care_job_dispatches(request_id) values(${q(id)}) on conflict do nothing`); last(`select public.care_dispatch_job(${q(id)})`); return id; };
  const invitation = (id, tech) => sql(`select active from public.care_technician_invitations where journey_id=${q(id)} and expert_id=${q(tech.expert)}`);
  const move = (id, values) => sql(`begin;set local session_replication_role=replica;update public.care_journeys set ${values} where id=${q(id)};commit;`);

  const tech = technician('Settings Studio'), other = technician('Settings Other', false), admin = person('admin');

  // ---- Visibility: new jobs stop by every route, the ones already sent stay. ----
  const before = job();
  assert.deepEqual([invitation(before, tech), invitation(before, other)], ['t', 't']);
  assert.deepEqual([view(tech).hidden_since, view(tech).stopped_by], [null, []]);
  assert.ok(hide(tech, true).hidden_since); assert.deepEqual(hide(tech, true).stopped_by, ['hidden']);
  const during = job();
  assert.deepEqual([invitation(during, tech), invitation(during, other)], ['', 't']);
  reject(`insert into public.care_technician_invitations(journey_id,expert_id) values(${q(during)},${q(tech.expert)})`, 'TECHNICIAN_HIDDEN');
  last(`insert into public.care_technician_invitations(journey_id,expert_id) values(${q(before)},${q(tech.expert)}) on conflict(journey_id,expert_id) do update set active=true`);
  assert.equal(invitation(before, tech), 't');
  assert.equal(hide(tech, false).hidden_since, null);
  last(`select public.care_dispatch_job(${q(during)})`); assert.equal(invitation(during, tech), 't', 'a job still looking for technicians reaches them again');
  assert.equal(sql(`select count(*) from public.audit_events where resource_id=${quote(tech.expert)} and action in ('care.technician_hidden','care.technician_visible')`), '2', 'the same tap twice is written down once');
  reject(`select public.care_technician_visibility(${q(admin)},true)`, 'FORBIDDEN'); reject(`select public.care_technician_settings(null)`, 'FORBIDDEN');

  // ---- Everything else that stops new jobs is named. ----
  sql(`update public.care_experts set insurance_valid_until=current_date-2,photo_required=true,job_types=null where id=${q(tech.expert)}`);
  assert.deepEqual(view(tech).stopped_by, ['insurance', 'photo', 'filters']);
  sql(`update public.care_experts set insurance_valid_until=current_date+60,photo_required=false,job_types=array['paint','pdr','wheels'] where id=${q(tech.expert)}`);

  // ---- Saved at once: the description, and the phone for those who applied. ----
  const save = (who, text, phone) => `select public.care_technician_details_save(${q(who.user)},${quote(text)},${phone ? quote(phone) : 'null'})`;
  const saved = call(save(tech, '  Careful paint repairs at your home.  ', '0411 111 111'));
  assert.deepEqual([saved.description, saved.application.phone], ['Careful paint repairs at your home.', '0411 111 111']);
  assert.equal(call(save(other, 'Careful dent repairs.', null)).application, null);
  reject(save(tech, 'short', '0411 111 111'), 'VALIDATION_FAILED'); reject(save(tech, 'Careful paint repairs.', null), 'VALIDATION_FAILED'); reject(save(other, 'Careful dent repairs.', '0411 111 111'), 'VALIDATION_FAILED');
  reject(save(tech, 'Careful paint repairs.', 'call me please'), 'VALIDATION_FAILED');

  // ---- Names, ABN and insurance wait for staff; until then the old ones count. ----
  const until = sql("select (current_date+400)::text"), details = { business_name: 'New Settings Studio', contact_name: 'Sam New', abn: '53004085616', insurer: 'New Insurance', insurance_policy_number: 'PL-2', insurance_valid_until: until };
  const send = (who, value) => `select public.care_technician_change_send(${q(who.user)},${json(value)})`;
  reject(send(tech, { business_name: 'Only a name', insurance_valid_until: until }), 'VALIDATION_FAILED'); reject(send(tech, { ...details, travel_km: '500' }), 'VALIDATION_FAILED');
  reject(send(tech, { ...details, abn: '123' }), 'VALIDATION_FAILED'); reject(send(tech, { ...details, insurance_valid_until: '2027-13-45' }), 'VALIDATION_FAILED'); reject(send(tech, { ...details, insurance_valid_until: '2020-01-01' }), 'INSURANCE_EXPIRED');
  reject(send(other, details), 'VALIDATION_FAILED');
  const pending = call(send(tech, details));
  assert.deepEqual([pending.change.status, pending.business_name, pending.application.abn], ['pending', 'Settings Studio', '51824753556']);
  const queue = () => JSON.parse(last(`select public.care_technician_change_queue(${q(admin)})`)), mine = who => queue().find(item => item.current.business_name === who);
  const decide = (id, decision, note, by = admin) => `select public.care_technician_change_decide(${q(by)},${q(id)},${quote(decision)},${note ? quote(note) : 'null'})`;
  const asked = mine('Settings Studio');
  assert.deepEqual([asked.details.insurer, asked.current.insurer], ['New Insurance', 'Example Insurance']);
  reject(`select public.care_technician_change_queue(${q(tech.user)})`, 'FORBIDDEN'); reject(decide(asked.id, 'approved', null, tech.user), 'FORBIDDEN');
  reject(decide(asked.id, 'declined', 'short'), 'VALIDATION_FAILED'); reject(decide(asked.id, 'approved', 'No note when approving.'), 'VALIDATION_FAILED');
  last(decide(asked.id, 'declined', 'Please send the new certificate too.'));
  assert.deepEqual([view(tech).change.status, view(tech).change.note], ['declined', 'Please send the new certificate too.']);
  reject(decide(asked.id, 'approved'), 'CHANGE_GONE');
  call(send(tech, details)); const again = mine('Settings Studio'); last(decide(again.id, 'approved')); last(decide(again.id, 'approved'));
  const after = view(tech);
  assert.deepEqual([after.change, after.business_name, after.insurance_valid_until, after.application.contact_name, after.application.abn, after.application.insurer, after.application.phone], [null, 'New Settings Studio', until, 'Sam New', '53004085616', 'New Insurance', '0411 111 111']);
  assert.equal(sql(`select previous->>'abn' from public.care_technician_changes where id=${q(again.id)}`), '51824753556', 'the old details stay on record');
  call(send(other, { business_name: 'Settings Other Two', insurance_valid_until: until })); last(decide(mine('Settings Other').id, 'approved')); assert.equal(view(other).business_name, 'Settings Other Two');
  for (let n = 0; n < 8; n++) last(send(tech, details));
  reject(send(tech, details), 'TOO_MANY');

  // ---- Deleting: refused while anything is open. ----
  const close = who => `select public.care_technician_close_account(${q(who.user)})`, busy = () => reject(close(tech), 'ACCOUNT_BUSY');
  const quoteId = randomUUID();
  sql(`insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,currency,status,expires_at,starts_at,ends_at)
    values(${q(quoteId)},${q(before)},${q(tech.expert)},'Settings Studio','Synthetic','Synthetic bumper repair',25300,'AUD','issued',now()+interval '1 day',now()+interval '2 days',now()+interval '2 days 2 hours')`);
  for (const state of ['booking_requested', 'scheduled', 'in_progress', 'cancellation_requested']) {
    move(before, `state='${state}',expert_id=${q(tech.expert)},selected_quote_id=${q(quoteId)},starts_at=now()+interval '2 days',ends_at=now()+interval '2 days 2 hours'`);
    assert.equal(view(tech).open.bookings, 1, state); busy();
  }
  move(before, `state='completed',starts_at=now()-interval '20 days',ends_at=now()-interval '19 days',completion_evidence='[{}]',completion_review_state='awaiting_review'`);
  assert.deepEqual([view(tech).open.bookings, view(tech).open.unfinished], [0, 1]); busy();
  move(before, "completion_review_state='confirmed'");
  sql(`insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at) values(${q(before)},${q(quoteId)},25300,'held','cs_test_settings','pi_settings',now())`);
  assert.equal(view(tech).open.unpaid, 1); busy();
  sql(`insert into public.care_payouts(payment_id,journey_id,expert_id,stripe_account_id,technician_price_cents,gst_cents,amount_cents,status,stripe_transfer_id,transferred_at)
    select id,journey_id,${q(tech.expert)},'acct_settings',20000,0,20000,'transferred','tr_settings',now() from public.care_payments where journey_id=${q(before)}`);
  assert.equal(view(tech).open.unpaid, 0);
  // The 7 days in which the customer can ask them back.
  const doneAgo = days => sql(`begin;set local session_replication_role=replica;delete from public.care_journey_events where journey_id=${q(before)} and type='work_completed';
    insert into public.care_journey_events(journey_id,type,occurred_at) values(${q(before)},'work_completed',now()-interval '${days} days');commit;`);
  doneAgo(2); assert.ok(view(tech).open.guarantee_until); busy();
  doneAgo(8); assert.equal(view(tech).open.guarantee_until, null);

  // ---- Then it goes: sign-in, personal details and open prices. The records of the work stay. ----
  sql(`insert into public.care_technician_photos(id,user_id,status) values(gen_random_uuid(),${q(tech.user)},'pending')`);
  hide(tech, true);
  assert.equal(invitation(during, tech), 't');
  const [one, two] = await Promise.all([result(service(close(tech))), result(service(close(tech)))]);
  assert.deepEqual([one.output, two.output], [undefined, undefined], 'two taps at once delete it once');
  reject(`select public.care_technician_settings(${q(tech.user)})`, 'FORBIDDEN');
  assert.equal(invitation(during, tech), 'f', 'prices still open are taken back'); assert.equal(invitation(before, tech), 't');
  assert.equal(sql(`select active||','||business_name||','||description from public.care_experts where id=${q(tech.expert)}`), 'false,New Settings Studio,No longer with Skycar.');
  assert.equal(sql(`select abn||','||contact_name||','||phone from public.care_technician_applications where expert_id=${q(tech.expert)}`), '53004085616,Sam New,00000000');
  assert.equal(sql(`select count(*) from public.user_roles where user_id=${q(tech.user)} and role='technician'`), '0');
  assert.equal(sql(`select (select count(*) from public.care_reviewed_quotes where expert_id=${q(tech.expert)})||','||(select count(*) from public.care_payments where journey_id=${q(before)})`), '1,1');
  assert.equal(sql(`select count(*) from public.care_technician_changes where expert_id=${q(tech.expert)}`), '1', 'only the approved change is kept');
  const next = job(); assert.deepEqual([invitation(next, tech), invitation(next, other)], ['', 't']);

  // ---- The app then removes the files and the sign-in, and can try again until it is done. ----
  const due = () => last(`select user_id||','||cardinality(photos) from public.care_closed_technicians_due(${q(tech.user)})`);
  assert.equal(due(), `${tech.user},1`); assert.equal(due(), `${tech.user},1`);
  last(`select public.care_closed_technician_done(${q(tech.user)})`); assert.equal(due(), '');
  assert.equal(sql(`select count(*) from public.care_technician_photos where user_id=${q(tech.user)}`), '0');
  reject(`select public.care_closed_technician_done(${q(other.user)})`, 'NOT_FOUND');
}
