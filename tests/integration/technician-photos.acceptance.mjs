import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { OPEN_WEEK, publishAvailability } from './availability-fixture.mjs';

// 20270127090000_care_technician_photos.sql. Runs after the applications test, which covers applicants' photos.
export function verifyTechnicianPhotos({ sql, quote }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const last = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1) ?? '';
  const reject = (statement, code) => assert.throws(() => sql(statement), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  sql("update public.care_job_dispatches set status='closed'");
  for (const role of ['anon', 'authenticated']) {
    assert.equal(sql(`select has_table_privilege('${role}','public.care_technician_photos','select')`), 'f');
    assert.equal(sql(`select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
      and (p.proname like 'care_technician_photo%' or p.proname in ('care_booked_technician_card','care_expert_has_photo','care_expert_can_be_asked','care_expert_fits_job','care_invitation_needs_photo','care_technician_application_photo'))
      and has_function_privilege('${role}',p.oid,'execute')`), '0', role);
  }

  const person = role => { const id = randomUUID(); sql(`insert into auth.users(id,email,email_confirmed_at) values(${q(id)},${quote(`${id}@example.test`)},now())`);
    sql(`delete from public.user_roles where user_id=${q(id)}; insert into public.user_roles(user_id,role) values(${q(id)},${quote(role)})`); return id; };
  const POSTCODE = '5173';
  const technician = (name, required = true) => {
    const user = person('technician'), expert = randomUUID();
    sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until,active,job_types,photo_required)
        values(${q(expert)},${quote(name)},'Synthetic photo technician',array['repair'],array['${POSTCODE}'],current_date+60,true,array['paint','pdr','wheels'],${required});
      insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)})`);
    sql(publishAvailability(quote, user, OPEN_WEEK));
    return { user, expert };
  };
  const admin = person('admin');
  const add = tech => { const id = randomUUID(); return { id, ...JSON.parse(last(`select public.care_technician_photo_save(${q(tech.user)},${q(id)})`)) }; };
  const state = tech => JSON.parse(last(`select public.care_technician_photo_state(${q(tech.user)})`));
  const decide = (id, decision, note = null, by = admin) => `select public.care_technician_photo_decide(${q(by)},${q(id)},${quote(decision)},${note === null ? 'null' : quote(note)})`;
  const owner = (actor, id) => last(`select coalesce(public.care_technician_photo_owner(${q(actor)},${q(id)})::text,'nobody')`);
  const job = () => { const id = randomUUID(); sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},gen_random_uuid(),repeat('c',64),
      ${quote(JSON.stringify({ name: 'Photo Guest', email: 'photo@example.com', phone: '0400000000', suburb: 'Synthetic', postcode: POSTCODE, vehicle: 'Synthetic Mazda', service: 'repair', description: 'Synthetic bumper scratch', preferred_window: 'flexible', consent: true }))})`); return id; };
  const dispatch = id => last(`select public.care_dispatch_job(${q(id)})`);
  const asked = (id, tech) => sql(`select count(*) from public.care_technician_invitations where journey_id=${q(id)} and expert_id=${q(tech.expert)}`) === '1';

  // No photo, no jobs, by any route. A technician from before the rule is let off.
  const tech = technician('Photo Panel Studio'), earlier = technician('Earlier Studio', false);
  const first = job();
  dispatch(first);
  assert.deepEqual([tech, earlier].map(item => asked(first, item)), [false, true]);
  reject(service(`insert into public.care_technician_invitations(journey_id,expert_id) values(${q(first)},${q(tech.expert)})`), 'PHOTO_REQUIRED');
  assert.deepEqual(state(tech), { latest: null, live: null, required: true });
  assert.equal(state(earlier).required, false);

  // Waiting isn't enough; staff approval is, and jobs already in line then reach them.
  const one = add(tech);
  assert.equal(one.remove, null);
  dispatch(first); assert.equal(asked(first, tech), false);
  assert.deepEqual([tech.user, admin, earlier.user].map(actor => owner(actor, one.id)), [tech.user, tech.user, 'nobody']);
  reject(service(`select public.care_technician_photo_queue(${q(tech.user)})`), 'FORBIDDEN');
  reject(service(decide(one.id, 'approved', null, tech.user)), 'FORBIDDEN');
  reject(service(decide(one.id, 'approved', 'Not allowed with approval')), 'VALIDATION_FAILED');
  reject(service(decide(one.id, 'declined', 'short')), 'VALIDATION_FAILED');
  reject(service(decide(one.id, 'declined')), 'VALIDATION_FAILED');
  assert.deepEqual(JSON.parse(last(decide(one.id, 'declined', 'Please take off the sunglasses.'))), { user_id: tech.user, remove: one.id });
  assert.equal(owner(tech.user, one.id), 'nobody');
  assert.equal(state(tech).latest.note, 'Please take off the sunglasses.');
  const two = add(tech);
  reject(service(decide(one.id, 'approved')), 'PHOTO_CHANGED');
  const queued = JSON.parse(last(`select public.care_technician_photo_queue(${q(admin)})`)).filter(item => item.business_name === 'Photo Panel Studio');
  assert.equal(queued.length, 1); assert.equal(queued[0].id, two.id);
  last(decide(two.id, 'approved')); last(decide(two.id, 'approved'));
  dispatch(first); assert.equal(asked(first, tech), true);

  // A new photo waits while the approved one stays in use, then replaces it.
  const three = add(tech);
  assert.deepEqual(state(tech), { latest: { id: three.id, status: 'pending', note: null }, live: two.id, required: true });
  const second = job(); dispatch(second); assert.equal(asked(second, tech), true);
  assert.equal(JSON.parse(last(decide(three.id, 'approved'))).remove, two.id);
  assert.deepEqual(state(tech), { latest: null, live: three.id, required: true });

  // The ID card: only for a booking that is confirmed and paid.
  const card = () => JSON.parse(last(`select coalesce(public.care_booked_technician_card(${q(first)}),'null'::jsonb)`));
  const quoteId = randomUUID();
  assert.equal(card(), null, 'not while quotes are compared');
  sql(`insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,currency,status,expires_at,starts_at,ends_at)
    values(${q(quoteId)},${q(first)},${q(tech.expert)},'Photo Panel Studio','Synthetic','Synthetic bumper repair',25300,'AUD','issued',now()+interval '1 day',now()+interval '2 days',now()+interval '2 days 2 hours')`);
  sql(`update public.care_journeys set state='quotes_ready' where id=${q(first)}`); assert.equal(card(), null);
  const move = values => sql(`begin; set local session_replication_role=replica; update public.care_journeys set ${values} where id=${q(first)}; commit;`);
  move(`state='booking_requested',expert_id=${q(tech.expert)},selected_quote_id=${q(quoteId)},starts_at=now()+interval '2 days',ends_at=now()+interval '2 days 2 hours'`); assert.equal(card(), null, 'not while it is only requested');
  move("state='scheduled'"); assert.equal(card(), null, 'not before it is paid');
  sql(`insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at) values(${q(first)},${q(quoteId)},25300,'held','cs_test_photo','pi_photo',now())`);
  assert.equal(card().photo, three.id); assert.equal(card().insured, true);
  assert.equal(card().verified, false, 'nobody checked an application for this one');
  sql(`insert into public.care_technician_applications(user_id,status,contact_name,phone,abn,business_name,description,services,postcodes,insurer,insurance_policy_number,insurance_valid_until,decided_at,expert_id)
    values(${q(tech.user)},'approved','Sam Example','0400 000 000','51824753556','Photo Panel Studio','Synthetic application',array['repair'],array['${POSTCODE}'],'Example Insurance','PL-SECRET',current_date+60,now(),${q(tech.expert)})`);
  const full = card();
  assert.deepEqual([full.verified, full.name, full.abn, full.insurer, full.contractor], [true, 'Sam Example', '51824753556', 'Example Insurance', false]);
  const as = kind => sql(`update public.care_technician_applications set applicant_kind='${kind}' where expert_id=${q(full.expert_id)}`);
  as('contractor'); assert.equal(card().contractor, true, 'no business name on a contractor’s card (20270129090000)'); as('business');
  assert.doesNotMatch(JSON.stringify(full), /PL-SECRET|0400/);
  sql(`update public.care_experts set insurance_valid_until=current_date-2 where id=${q(tech.expert)}`);
  assert.deepEqual([card().verified, card().insured], [false, false], 'the mark goes when the insurance runs out');
  move("state='cancelled'"); assert.equal(card(), null);

  for (let n = 0; n < 7; n++) add(tech);
  reject(service(`select public.care_technician_photo_save(${q(tech.user)},gen_random_uuid())`), 'TOO_MANY');
  reject(service(`select public.care_technician_photo_save(${q(admin)},gen_random_uuid())`), 'FORBIDDEN');
}
