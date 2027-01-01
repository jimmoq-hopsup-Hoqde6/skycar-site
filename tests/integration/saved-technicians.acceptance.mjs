import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { OPEN_WEEK, publishAvailability, tomorrowAt } from './availability-fixture.mjs';

// 20261230090000_care_saved_technicians.sql: rate and keep a technician after a real finished job, then ask them first.
export async function verifySavedTechnicians({ sql, quote }) {
  const q = value => value === null ? 'null' : `${quote(value)}::uuid`;
  const text = value => value === null ? 'null' : quote(value);
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const last = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1) ?? '';
  const reject = (statement, code) => assert.throws(() => sql(service(statement)), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  sql('alter table auth.users add column if not exists email text');
  // Earlier tests leave their own requests waiting.
  sql("update public.care_job_dispatches set status='closed'");

  for (const role of ['anon', 'authenticated']) {
    assert.equal(sql(`select has_table_privilege('${role}','public.care_saved_technicians','select,insert,delete')`), 'f');
    for (const fn of ['care_is_booking_customer(uuid,uuid,uuid)', 'care_save_technician(uuid,uuid,uuid,text,boolean)', 'care_forget_technician(uuid,text,uuid)',
      'care_saved_technician_list(uuid,text,text,text)', 'care_expert_can_be_asked(uuid,text,text,uuid,text[])', 'care_ask_first(uuid,uuid,text,uuid)', 'care_ask_everyone(uuid,uuid,uuid)',
      'care_dispatch_job(uuid,text[])', 'care_due_job_dispatches(integer)'])
      assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute')`), 'f', `${role} ${fn}`);
  }

  const [HOME, AWAY] = ['5165', '5166'];
  const technician = (name, postcodes = [HOME]) => {
    const user = randomUUID(), expert = randomUUID();
    sql(`insert into auth.users(id,email) values(${q(user)},${quote(`${name}@example.com`)});
      insert into public.user_roles(user_id,role) values(${q(user)},'technician');
      insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until,active,job_types)
        values(${q(expert)},${quote(name)},'Synthetic saved technician',array['repair'],array[${postcodes.map(quote)}],current_date+60,true,array['paint','pdr','wheels']);
      insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)})`);
    sql(publishAvailability(quote, user, OPEN_WEEK));
    return { user, expert };
  };
  const guest = (postcode = HOME) => {
    const id = randomUUID(), key = randomUUID();
    sql(`insert into public.care_guest_requests(id,idempotency_key,fingerprint,payload) values(${q(id)},${q(key)},repeat('b',64),
      ${quote(JSON.stringify({ name: 'Saved Guest', email: 'saved@example.com', phone: '0400000000', suburb: 'Synthetic', postcode, vehicle: 'Synthetic Mazda', service: 'repair', description: 'Synthetic bumper scratch', preferred_window: 'flexible', consent: true }))})`);
    return { id, key, actor: null };
  };
  const mine = technician('saved-mine'), others = [1, 2, 3].map(n => technician(`saved-other-${n}`));
  const customer = randomUUID(), stranger = randomUUID(), device = 'c'.repeat(64), otherDevice = 'd'.repeat(64);
  for (const user of [customer, stranger]) sql(`insert into auth.users(id,email) values(${q(user)},'${user}@example.com');insert into public.user_roles(user_id,role) values(${q(user)},'customer') on conflict do nothing`);
  const account = () => {
    const id = randomUUID(), vehicle = randomUUID();
    sql(`insert into public.vehicles(id,owner_id,make,model,year) values(${q(vehicle)},${q(customer)},'Kia','Saved',2021);
      insert into public.care_requests(id,customer_id,vehicle_id,service,description,preferred_window,next_update_at,escalation_minutes,service_postcode,service_postcode_source)
        values(${q(id)},${q(customer)},${q(vehicle)},'repair','Synthetic saved scratch','flexible',clock_timestamp()+interval '1 hour',30,${quote(HOME)},'submit')`);
    return { id, key: null, actor: customer };
  };

  // ---- A finished, paid job. The real start, completion, confirmation and review functions run. ----
  const profile = expert => JSON.parse(last(`select public.care_technician_profiles(array[${q(expert)}])`))[expert];
  const facts = expert => { const { rating_average, rating_count, jobs_completed } = profile(expert); return [rating_average, rating_count, jobs_completed]; };
  const finish = (job, tech = mine) => {
    const proposal = randomUUID(), token = randomUUID().replaceAll('-', '');
    sql(`insert into public.care_journeys(id,${job.actor ? 'account' : 'guest'}_request_id,expert_id,state,customer_details,starts_at,ends_at)
        values(${q(job.id)},${q(job.id)},${q(tech.expert)},'scheduled','{"postcode":"${HOME}"}',clock_timestamp()-interval '1 second',clock_timestamp()+interval '1 second');
      insert into public.care_reviewed_quotes(id,journey_id,expert_id,expert_name,expert_description,scope_summary,total_price_cents,status,expires_at,starts_at,ends_at)
        select ${q(proposal)},id,expert_id,'Saved studio','Repairer','Bumper scratch repair',20000,'selected',starts_at,starts_at,ends_at from public.care_journeys where id=${q(job.id)};
      update public.care_journeys set selected_quote_id=${q(proposal)} where id=${q(job.id)};
      insert into public.care_payments(journey_id,quote_id,amount_cents,status,stripe_checkout_session_id,stripe_payment_intent_id,held_at)
        select ${q(job.id)},id,total_price_cents,'held','cs_test_${token}','pi_${token}',now() from public.care_reviewed_quotes where id=${q(proposal)}`);
    const work = (action, payload) => sql(service(`select public.care_technician_work_command(${q(tech.user)},gen_random_uuid(),'${action}',${q(job.id)},${quote(JSON.stringify(payload))}::jsonb)`));
    sql(service(`select public.care_trip_command(${q(tech.user)},gen_random_uuid(),'arrive',${q(job.id)},'{}'::jsonb)`));
    sql(service(`select public.care_arrival_photos(${q(tech.user)},${q(job.id)},${quote(JSON.stringify([{ slot: 1, mime_type: 'image/jpeg', size_bytes: 256, sha256: 'a'.repeat(64) }]))}::jsonb)`));
    work('start', {});
    work('complete', { evidence: [{ slot: 1, mime_type: 'image/jpeg', size_bytes: 256, sha256: 'd'.repeat(64) }] });
    return token;
  };
  const confirm = job => sql(service(`select public.care_customer_completion_review_command(${q(job.actor)},${q(job.key)},gen_random_uuid(),'confirm_completion',${q(job.id)},'{}')`));
  const save = (job, dev, keep = true, actor = job.actor, key = job.key) => `select public.care_save_technician(${q(job.id)},${q(actor)},${q(key)},${text(dev)},${keep})`;
  const list = (actor, dev, kind = null, postcode = null) => JSON.parse(last(`select public.care_saved_technician_list(${q(actor)},${text(dev)},${text(kind)},${text(postcode)})`));

  assert.deepEqual(facts(mine.expert), [null, 0, 0]);
  const first = guest();
  finish(first);
  assert.deepEqual(facts(mine.expert), [null, 0, 1], 'a finished job counts straight away');
  reject(save(first, device), 'INVALID_TRANSITION');
  confirm(first);
  sql(service(`select public.care_write_technician_review(${q(first.id)},null,${q(first.key)},4,'Careful')`));
  assert.deepEqual(facts(mine.expert), [4, 1, 1], 'a rating counts straight away');

  // ---- Keeping: only the customer of that job, on their own list. ----
  reject(save(first, device, true, null, randomUUID()), 'NOT_FOUND');
  reject(save(first, device, true, stranger, null), 'NOT_FOUND');
  reject(save(first, null), 'VALIDATION_FAILED');
  sql(service(save(first, device))); sql(service(save(first, device)));
  const [kept, ...rest] = list(null, device);
  assert.equal(rest.length, 0);
  assert.deepEqual([kept.expert_id, kept.name, kept.can_take, kept.profile.jobs_completed, kept.profile.rating_average], [mine.expert, 'saved-mine', null, 1, 4]);
  assert.deepEqual(Object.keys(kept).sort(), ['can_take', 'expert_id', 'name', 'profile', 'services'], 'nothing private about the technician');
  assert.deepEqual(list(null, otherDevice), []);
  assert.deepEqual(list(customer, null), []);
  assert.deepEqual(list(null, null), [], 'no identity, no list');

  const owned = account();
  finish(owned); confirm(owned);
  reject(save(owned, null, true, stranger), 'NOT_FOUND');
  sql(service(save(owned, device)));
  assert.equal(sql(`select count(*) from public.care_saved_technicians where customer_id=${q(customer)} and device_hash is null`), '1', 'a signed-in customer keeps them on the account');
  assert.equal(list(customer, device).length, 1, 'kept twice, listed once');
  sql(service(save(owned, null, false)));
  assert.deepEqual(list(customer, null), []);
  sql(service(save(owned, null)));

  // A refunded job gives nobody to keep.
  const refunded = guest(), token = finish(refunded); confirm(refunded);
  sql(service(`select public.care_refund_sync('pi_${token}','[{"id":"re_${token}","status":"succeeded","amount":25300,"attempt":null}]'::jsonb)`));
  reject(save(refunded, otherDevice), 'INVALID_TRANSITION');

  // ---- Can they take the next job? ----
  assert.equal(list(null, device, 'repair', HOME)[0].can_take, true);
  assert.equal(list(null, device, 'repair', AWAY)[0].can_take, false);
  assert.equal(list(null, device, 'cleaning', HOME)[0].can_take, false);

  // ---- Asked first. ----
  const dispatch = id => JSON.parse(last(`select public.care_dispatch_job(${q(id)})`));
  const askFirst = (job, dev = device, expert = mine.expert) => last(`select public.care_ask_first(${q(job.id)},${q(job.actor)},${text(dev)},${q(expert)})`) === 't';
  const invited = id => sql(`select coalesce(string_agg(expert_id::text,',' order by expert_id),'') from public.care_technician_invitations where journey_id=${q(id)} and active`).split(',').filter(Boolean);
  const row = id => JSON.parse(sql(`select to_jsonb(d) from public.care_job_dispatches d where request_id=${q(id)}`));
  const due = id => last("select coalesce(string_agg(d::text,','),'') from public.care_due_job_dispatches(50) d").includes(id);
  const everyone = [mine, ...others].map(t => t.expert).sort();
  const timeUp = id => sql(`update public.care_job_dispatches set asked_first_until=clock_timestamp()-interval '1 minute',last_run_at=clock_timestamp()-interval '31 minutes' where request_id=${q(id)}`);
  const command = (tech, action, id, payload = "'{}'") => sql(service(`select public.care_technician_job_command(${q(tech.user)},gen_random_uuid(),${quote(action)},${q(id)},${payload}::jsonb)`));

  const normal = guest();
  assert.deepEqual(dispatch(normal.id), { status: 'sent', asked: 4, added: 4 });
  assert.deepEqual(invited(normal.id), everyone, 'nobody chosen: the normal flow');
  assert.equal(askFirst(normal), false, 'too late once it has been sent out');

  const silent = guest();
  assert.equal(askFirst(silent, otherDevice), false, 'only from the customer’s own list');
  assert.equal(askFirst(silent, device, others[0].expert), false);
  assert.equal(askFirst(silent), true);
  assert.deepEqual(dispatch(silent.id), { status: 'first', asked: 1, added: 1 });
  assert.deepEqual(invited(silent.id), [mine.expert]);
  assert.equal(sql(`select abs(extract(epoch from asked_first_until-public.care_daytime_add(clock_timestamp(),120)))<30 from public.care_job_dispatches where request_id=${q(silent.id)}`), 't', 'two daytime hours to answer (D-030)');
  assert.deepEqual(dispatch(silent.id), { status: 'first', asked: 1, added: 0 }, 'an early run changes nothing');
  assert.equal(due(silent.id), false);
  timeUp(silent.id);
  assert.equal(due(silent.id), true);
  assert.deepEqual(dispatch(silent.id), { status: 'sent', asked: 4, added: 3 }, 'no answer: everyone, and they can still quote');
  assert.deepEqual(invited(silent.id), everyone);

  const declined = account();
  assert.equal(askFirst(declined, null), true, 'from the account list');
  dispatch(declined.id);
  command(mine, 'decline', declined.id);
  assert.equal(row(declined.id).status, 'pending');
  assert.deepEqual(dispatch(declined.id), { status: 'sent', asked: 3, added: 3 });
  assert.deepEqual(invited(declined.id), others.map(t => t.expert).sort());

  const quoted = guest();
  askFirst(quoted); dispatch(quoted.id);
  command(mine, 'quote', quoted.id, `jsonb_build_object('scope_summary','Repair the bumper scratch','total_price_cents',45000,'expires_at',to_jsonb(${tomorrowAt(8)}),'starts_at',to_jsonb(${tomorrowAt(9)}),'ends_at',to_jsonb(${tomorrowAt(12)}))`);
  timeUp(quoted.id);
  assert.deepEqual(dispatch(quoted.id), { status: 'first', asked: 1, added: 0 }, 'answered: it stays with them while their quote is open');
  reject(`select public.care_ask_everyone(${q(quoted.id)},null,${q(randomUUID())})`, 'NOT_FOUND');
  sql(service(`select public.care_ask_everyone(${q(quoted.id)},null,${q(quoted.key)})`));
  assert.deepEqual(dispatch(quoted.id), { status: 'sent', asked: 4, added: 3 }, 'the customer can ask for more quotes at any time');
  assert.equal(sql(`select count(*) from public.care_reviewed_quotes where journey_id=${q(quoted.id)} and status='issued'`), '1', 'and keeps the first one');

  const lapsed = guest();
  askFirst(lapsed); dispatch(lapsed.id);
  command(mine, 'quote', lapsed.id, `jsonb_build_object('scope_summary','Repair the bumper scratch','total_price_cents',45000,'expires_at',to_jsonb(${tomorrowAt(8)}),'starts_at',to_jsonb(${tomorrowAt(9)}),'ends_at',to_jsonb(${tomorrowAt(12)}))`);
  sql(`update public.care_reviewed_quotes set status='withdrawn' where journey_id=${q(lapsed.id)}`);
  timeUp(lapsed.id);
  assert.equal(dispatch(lapsed.id).status, 'sent', 'a withdrawn quote is no answer');

  // Not available for this job: straight to everyone.
  sql(`update public.care_experts set insurance_valid_until=current_date-2 where id=${q(mine.expert)}`);
  const away = guest();
  assert.equal(askFirst(away), true);
  assert.deepEqual(dispatch(away.id), { status: 'sent', asked: 3, added: 3 });
  assert.deepEqual([row(away.id).asked_first_until, row(away.id).asked_first_ended], [null, true]);
  sql(`update public.care_experts set insurance_valid_until=current_date+60 where id=${q(mine.expert)}`);

  // Moving to a postcode they don't cover ends their turn.
  const moved = guest();
  askFirst(moved); dispatch(moved.id);
  const there = technician('saved-away', [AWAY]);
  sql(`update public.care_journeys set customer_details=customer_details||'{"postcode":"${AWAY}"}' where id=${q(moved.id)}`);
  assert.equal(dispatch(moved.id).status, 'short');
  assert.ok(invited(moved.id).includes(there.expert));

  // ---- Removing. ----
  last(`select public.care_forget_technician(null,null,${q(mine.expert)})`);
  last(`select public.care_forget_technician(${q(customer)},${text(device)},${q(mine.expert)})`);
  assert.deepEqual(list(customer, device), []);
}
